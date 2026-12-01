import test from "node:test";
import assert from "node:assert/strict";
import { recoveryTranslations } from "../src/i18n/password-recovery.js";
import { requestRecovery, confirmRecovery, recoveryContext, RecoveryApiError } from "../src/api/password-recovery.js";
import { resolveRouteSlug } from "../src/utils/route-access.js";

test("request route remains public for all verified and unavailable identities", () => {
  for (const role of [null, "admin", "analyst", "viewer", "supervisor", "unknown"]) {
    for (const authenticated of [true, false]) assert.equal(resolveRouteSlug("forgot-password", authenticated, role, true), "forgot-password");
  }
});

test("recovery copy is complete in all four languages", () => {
  const keys = Object.keys(recoveryTranslations.en).sort();
  for (const lang of ["en", "it", "fr", "de"]) {
    assert.deepEqual(Object.keys(recoveryTranslations[lang]).sort(), keys);
    assert.ok(Object.values(recoveryTranslations[lang]).every(value => typeof value === "string" && value.trim()));
    assert.ok(recoveryTranslations[lang]["recovery.quota"].includes("{seconds}"));
  }
});

test("public recovery client puts secrets only in POST body and retains safe errors only", async t => {
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, options });
    return new Response(JSON.stringify({ detail: { code: "password_reset_validation", reason: "password_policy", input: "private-input-canary" } }), { status: 422, headers: { "Retry-After": "5" } });
  });
  for (const call of [() => recoveryContext({ token: "private-token-canary" }), () => requestRecovery({ email: "user@example.com", captcha_token: "private-captcha-canary", language: "it" }),
    () => confirmRecovery({ token: "private-token-canary", new_password: "private-password-canary", confirm_password: "private-password-canary" })]) {
    await assert.rejects(call, error => error instanceof RecoveryApiError && error.reason === "password_policy" && error.retryAfter === 5 && !JSON.stringify(error).includes("canary") && !String(error).includes("canary"));
  }
  for (const { url, options } of requests) {
    assert.equal(options.method, "POST"); assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.referrerPolicy, "no-referrer"); assert.equal(options.cache, "no-store");
    assert.ok(!url.includes("canary")); assert.ok(options.body.includes("canary"));
  }
});

test("context client accepts only a successful identity payload", async t => {
  for (const payload of [{}, { email: '' }, { email: 'not-an-email' }, { email: 'a@example.com\n' }, { email: 'a'.repeat(255)+'@example.com' }]) {
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(payload), { status: 200 }));
    await assert.rejects(() => recoveryContext({ token: 'private-token-canary' }), RecoveryApiError);
    t.mock.restoreAll();
  }
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ email: 'verified@example.com' }), { status: 200 }));
  assert.deepEqual(await recoveryContext({ token: 'private-token-canary' }), { email: 'verified@example.com' });
});

test("unknown or malformed error codes never retain reflected secrets", () => {
  for (const code of ["private-token-canary", { input: "private-token-canary" }, ["private-token-canary"]]) {
    const error = new RecoveryApiError(400, code, { input: "private-password-canary" });
    assert.equal(error.code, null); assert.equal(error.reason, null);
    assert.ok(!JSON.stringify(error).includes("canary"));
  }
});
