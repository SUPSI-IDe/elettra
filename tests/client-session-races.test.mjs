import assert from "node:assert/strict";
import test from "node:test";
import { installAuthRedirectHandler } from "../src/api/client.js";
import { revokeSession } from "../src/api/auth.js";

test("an old credential's delayed 401 never invalidates the new session; 403 remains an authorization error", async t => {
  const originalStorage = globalThis.localStorage;
  let token = "old";
  globalThis.localStorage = { getItem: () => token };
  t.after(() => { globalThis.localStorage = originalStorage; });
  let resolve;
  t.mock.method(globalThis, "fetch", () => new Promise(done => { resolve = done; }));
  let redirects = 0;
  installAuthRedirectHandler(() => { redirects += 1; });
  const oldRequest = fetch("/api/v1/user/shifts/", { headers: { Authorization: "Bearer old" } });
  token = "new";
  resolve(new Response(null, { status: 401 }));
  await oldRequest;
  assert.equal(redirects, 0);
  const forbidden = fetch("/api/v1/user/shifts/", { headers: { Authorization: "Bearer new" } });
  resolve(new Response(null, { status: 403 }));
  await forbidden;
  assert.equal(redirects, 0);
  const expired = fetch("/auth/me", { headers: { Authorization: "Bearer new" } });
  resolve(new Response(null, { status: 401 }));
  await expired;
  assert.equal(redirects, 1);
});

for (const status of [200, 401, 503]) {
  test(`logout uses the captured Bearer credential, no body and handles status ${status}`, async t => {
    const previous = globalThis.localStorage;
    globalThis.localStorage = { getItem: () => "logout-token" };
    t.after(() => { globalThis.localStorage = previous; });
    const controller = new AbortController();
    t.mock.method(globalThis, "fetch", async (url, options) => {
      assert.equal(url, "/auth/logout");
      assert.equal(options.method, "POST");
      assert.equal(options.headers.Authorization, "Bearer logout-token");
      assert.equal(options.body, undefined);
      assert.equal(options.signal, controller.signal);
      return Response.json(status === 200 ? { message: "Closed" } : { detail: { code: "unavailable", message: "Try again" } }, { status });
    });
    if (status === 503) await assert.rejects(revokeSession({ signal: controller.signal }), { status: 503, code: "unavailable" });
    else await revokeSession({ signal: controller.signal });
  });
}
