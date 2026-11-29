import assert from "node:assert/strict";
import test from "node:test";
import { SessionIdentity } from "../src/utils/session-identity.js";
import { resolveRouteSlug } from "../src/utils/route-access.js";
import { sessionTranslations } from "../src/i18n/session.js";
import { translations } from "../src/i18n/translations.js";

for (const role of ["admin", "analyst", "viewer", "supervisor"]) {
  test(`verified ${role} identity is bound to its credential and exposes only canonical identity fields`, () => {
    const identity = new SessionIdentity();
    const check = identity.begin("credential");
    assert.equal(identity.get("credential"), null);
    identity.accept(check, { id: "user", role, full_name: "Name", email: "user@example.invalid", company_id: "agency", password_hash: "private" }, "credential");
    assert.equal(identity.get("credential").role, role);
    assert.ok(Object.isFrozen(identity.get("credential")));
    assert.equal(identity.get("different-credential"), null);
    assert.equal(identity.get("credential").password_hash, undefined);
    identity.clear();
    assert.equal(identity.get("credential"), null);
  });
}

test("a response from before logout or another account check cannot restore old permissions", () => {
  const identity = new SessionIdentity();
  const old = identity.begin("same-test-token");
  identity.clear();
  const current = identity.begin("same-test-token");
  assert.equal(identity.accept(old, { id: "old", role: "supervisor" }, "same-test-token"), null);
  identity.accept(current, { id: "new", role: "viewer", company_id: "agency" }, "same-test-token");
  assert.equal(identity.get("same-test-token").id, "new");
});

for (const user of [{}, { id: "user" }, { id: "user", role: "future-role" }, { id: "", role: "supervisor" }]) {
  test(`unverified/malformed identity cannot choose a workspace: ${JSON.stringify(user)}`, () => {
    const identity = new SessionIdentity();
    const check = identity.begin("credential");
    assert.throws(() => identity.accept(check, user, "credential"), /identity is unavailable/);
    assert.equal(identity.get("credential"), null);
  });
}

test("supervisors cannot open any operational bookmark or authentication screen", () => {
  for (const slug of ["", "home", "buses", "shift-form", "shift-planner", "simulation-results", "create-yearly-analysis", "login", "register", "future-page"]) {
    assert.equal(resolveRouteSlug(slug, true, "supervisor"), "supervision");
  }
  for (const slug of ["about", "settings", "supervision"]) assert.equal(resolveRouteSlug(slug, true, "supervisor"), slug);
});

test("ordinary roles never inherit supervision and unknown roles remain closed", () => {
  for (const role of ["admin", "analyst", "viewer"]) {
    assert.equal(resolveRouteSlug("supervision", true, role), "home");
    assert.equal(resolveRouteSlug("buses", true, role), "buses");
  }
  assert.equal(resolveRouteSlug("buses", true, null), "session-unavailable");
  assert.equal(resolveRouteSlug("supervision", false, null, true), "session-unavailable");
  assert.equal(resolveRouteSlug("supervision", false), "login");
});

test("all session/supervisor messages are present in every supported language", () => {
  const keys = Object.keys(sessionTranslations.en).sort();
  for (const lang of ["en", "de", "fr", "it"]) {
    assert.deepEqual(Object.keys(sessionTranslations[lang]).sort(), keys);
    for (const key of keys) {
      assert.ok(sessionTranslations[lang][key].trim());
      assert.equal(translations[lang][key], sessionTranslations[lang][key]);
    }
  }
});

for (const role of ['admin', 'analyst', 'viewer']) {
  for (const agency of [null, undefined, '', ' ', 42]) test(`${role} cannot use missing/invalid agency ${String(agency)} or a stale alias`, () => {
    const identity = new SessionIdentity(), check = identity.begin('token');
    assert.throws(() => identity.accept(check, { id:'user', role, company_id:agency, agency_id:'stale-agency' }, 'token'));
    assert.equal(identity.get('token'), null);
  });
}
test('a global supervisor keeps canonical null and never restores an older agency alias', () => {
  const identity = new SessionIdentity(), check = identity.begin('token');
  const user = identity.accept(check, { id:'user', role:'supervisor', company_id:null, agency_id:'stale' }, 'token');
  assert.equal(user.company_id, null);
  assert.equal(user.agency_scope, 'global');
});
test('a supervisor with an absent agency field is unavailable rather than implicitly global', () => {
  const identity = new SessionIdentity(), check = identity.begin('token');
  assert.throws(() => identity.accept(check, { id:'user', role:'supervisor' }, 'token'));
});
