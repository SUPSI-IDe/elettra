import assert from "node:assert/strict";
import test from "node:test";

import { authenticate, AuthApiError, registerUser } from "../src/api/auth.js";

const account = {
  full_name: "New user", email: "new@example.com", language: "it",
  company_id: "11111111-1111-4111-8111-111111111111",
  captcha_token: "XXXX.DUMMY.TOKEN.XXXX",
};

test("registration sends the token and canonical fields with an abort signal", async t => {
  const controller = new AbortController();
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/auth/register");
    assert.equal(options.method, "POST");
    assert.equal(options.signal, controller.signal);
    assert.deepEqual(JSON.parse(options.body), account);
    assert.equal(options.headers["Content-Type"], "application/json");
    return Response.json({ status: "accepted" }, { status: 202 });
  });
  assert.deepEqual(await registerUser({ ...account, role: "admin", password: "must-not-be-sent" }, { signal: controller.signal }), { status: "accepted" });
});

for (const token of [undefined, null, "", " ", 42]) {
  test(`missing/invalid token ${String(token)} cannot issue a registration request`, async t => {
    t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected request"));
    await assert.rejects(registerUser({ ...account, captcha_token: token }), error =>
      error instanceof AuthApiError && error.code === "captcha_required");
  });
}

test("an overlong token is rejected before fetch", async t => {
  t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected request"));
  await assert.rejects(registerUser({ ...account, captcha_token: "x".repeat(2049) }), {
    name: "AuthApiError", code: "captcha_invalid",
  });
});

for (const [status, code] of [[403, "captcha_required"], [403, "captcha_invalid"],
  [403, "captcha_expired_or_duplicate"], [503, "captcha_unavailable"]]) {
  test(`registration preserves structured ${code} errors`, async t => {
    t.mock.method(globalThis, "fetch", async () => Response.json({
      detail: { code, message: "Readable message" },
    }, { status }));
    await assert.rejects(registerUser(account), error => {
      assert.equal(error.name, "AuthApiError");
      assert.equal(error.code, code);
      assert.equal(error.status, status);
      assert.equal(error.message, "Readable message");
      assert.equal(error.payload, undefined);
      return true;
    });
  });
}

for (const [type, code] of [["missing", "captcha_required"], ["string_type", "captcha_invalid"]]) {
  test(`CAPTCHA schema error ${type} is mapped without storing validation inputs`, async t => {
    t.mock.method(globalThis, "fetch", async () => Response.json({ detail: [{
      type, loc: ["body", "captcha_token"], msg: "Invalid verification", input: "sensitive-token",
    }] }, { status: 422 }));
    await assert.rejects(registerUser(account), error => {
      assert.equal(error.code, code);
      assert.equal(error.status, 422);
      assert.equal(error.message, "Invalid verification");
      assert.ok(!JSON.stringify(error).includes("sensitive-token"));
      return true;
    });
  });
}

for (const [detail, message] of [
  ["Registration could not be completed", "Registration could not be completed"],
  [[{ loc: ["body", "password"], msg: "Password is too weak" }], "Password is too weak"],
  [{ unrecognized: true }, "Registration failed."], [null, "Registration failed."],
]) {
  test(`registration handles legacy/malformed detail ${JSON.stringify(detail)}`, async t => {
    t.mock.method(globalThis, "fetch", async () => Response.json({ detail }, { status: 400 }));
    await assert.rejects(registerUser(account), error => error.message === message && error.code === null);
  });
}

test("an HTML error response produces a readable fallback", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("<html>error</html>", { status: 502 }));
  await assert.rejects(registerUser(account), { message: "Registration failed.", status: 502 });
});

test("network and cancellation errors remain identifiable to the caller", async t => {
  const aborted = new DOMException("Aborted", "AbortError");
  t.mock.method(globalThis, "fetch", async () => { throw aborted; });
  await assert.rejects(registerUser(account), error => error === aborted);
});

test("login keeps its existing request shape and readable error", async t => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/auth/login");
    assert.deepEqual(JSON.parse(options.body), { email: "user@example.com", password: "password" });
    return Response.json({ detail: "Incorrect email or password" }, { status: 401 });
  });
  await assert.rejects(authenticate("user@example.com", "password"), {
    name: "AuthApiError", message: "Incorrect email or password", status: 401, code: null,
  });
});

test("login sends an optional token and forwards cancellation", async t => {
  const controller = new AbortController();
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "/auth/login");
    assert.equal(options.signal, controller.signal);
    assert.deepEqual(JSON.parse(options.body), {
      email: "user@example.com", password: "password", captcha_token: account.captcha_token,
    });
    return Response.json({ access_token: "test-jwt", token_type: "bearer" });
  });
  assert.deepEqual(await authenticate("user@example.com", "password", {
    captcha_token: account.captcha_token, signal: controller.signal,
  }), { access_token: "test-jwt", token_type: "bearer" });
});

for (const required of [true, false, "true", undefined]) {
  test(`login preserves only a boolean CAPTCHA hint: ${String(required)}`, async t => {
    t.mock.method(globalThis, "fetch", async () => Response.json({ detail: {
      code: "invalid_credentials", message: "Incorrect email or password", captcha_required: required,
      input: "sensitive-token",
    } }, { status: 401 }));
    await assert.rejects(authenticate("user@example.com", "password"), error => {
      assert.equal(error.status, 401);
      assert.equal(error.code, "invalid_credentials");
      assert.equal(error.captchaRequired, typeof required === "boolean" ? required : null);
      assert.ok(!JSON.stringify(error).includes("sensitive-token"));
      return true;
    });
  });
}

for (const token of ["", " ", 42, "x".repeat(2049)]) {
  test(`login rejects malformed supplied token (${typeof token}, length ${token?.length})`, async t => {
    t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected request"));
    await assert.rejects(authenticate("user@example.com", "password", { captcha_token: token }), {
      name: "AuthApiError", code: "captcha_invalid",
    });
  });
}

for (const [variant, payload] of [
  ["missing token", {}], ["blank token", { access_token: "  ", token_type: "bearer" }],
  ["non-string token", { access_token: 7, token_type: "bearer" }],
  ["missing type", { access_token: "test-token" }],
  ["unexpected type", { access_token: "test-token", token_type: "Basic" }],
  ["invalid JSON", undefined],
]) {
  test(`login rejects a success response with ${variant}`, async t => {
    t.mock.method(globalThis, "fetch", async () => payload === undefined ? new Response("<html>") : Response.json(payload));
    await assert.rejects(authenticate("user@example.com", "password"), { code: "login_invalid_response" });
  });
}

test("login cancellation remains identifiable", async t => {
  const aborted = new DOMException("Aborted", "AbortError");
  t.mock.method(globalThis, "fetch", async () => { throw aborted; });
  await assert.rejects(authenticate("user@example.com", "password"), error => error === aborted);
});
