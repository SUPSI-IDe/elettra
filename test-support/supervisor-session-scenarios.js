import { watchSupervisionNetwork } from './supervision-navigation.js';
import { installIdentityAgencyFixture } from "./identity-agency-fixture.js";
import { translations } from "../src/i18n/translations.js";
import { supervisionResponse } from "./supervision-fixture.js";

export function registerSupervisorSessionTests(test, expect, { globalScope = false } = {}) {
  installIdentityAgencyFixture(test);
  const fixtures = new WeakMap();
  test.beforeEach(async ({ page, context }) => {
    const state = {
      token: "session-test-1", revoked: false, meStatus: 200, putStatus: 200, logoutStatus: 200,
      user: { id: "supervisor-user", role: "supervisor", full_name: "Test supervisor", email: "supervisor@example.invalid", company_id: globalScope ? null : "agency" },
      requests: [], unexpected: [], errors: [], seed: true,
    };
    fixtures.set(page, state);
    await context.addInitScript(() => {
      if (!localStorage.getItem("supervisor-test-seeded")) {
        localStorage.setItem("access_token", "session-test-1");
        localStorage.setItem("supervisor-test-seeded", "true");
      }
      localStorage.setItem("elettra.usageNotice.dismissed.v1", "true");
    });
    page.on("pageerror", error => state.errors.push(error.message));
    watchSupervisionNetwork(page, state.errors);
    await context.route("**/auth/**", async route => {
      const request = route.request(), path = new URL(request.url()).pathname, method = request.method();
      state.requests.push({ path, method, body: request.postData() ? request.postDataJSON() : null, authorization: request.headers().authorization });
      if (path === "/auth/login") {
        state.token = "session-test-" + (Number(state.token.split("-").at(-1)) + 1);
        state.revoked = false;
        return route.fulfill({ json: { access_token: state.token, token_type: "bearer" } });
      }
      if (path === "/auth/logout") {
        if (state.logoutStatus === 200) state.revoked = true;
        return route.fulfill({ status: state.logoutStatus, json: { message: "Session closed" } });
      }
      if (state.revoked || request.headers().authorization !== `Bearer ${state.token}`) {
        return route.fulfill({ status: 401, json: { detail: "Expired session" } });
      }
      if (path === "/auth/me" && method === "GET") {
        const snapshot = { ...state.user };
        if (state.waitProfile) await state.waitProfile;
        return route.fulfill({ status: state.meStatus, json: state.meStatus === 200 ? snapshot : { detail: { code: "unavailable", message: "Unavailable" } } });
      }
      if (path === "/auth/me" && method === "PUT") {
        if (state.putStatus !== 200) return route.fulfill({ status: state.putStatus, json: { detail: "Profile change denied" } });
        const data = request.postDataJSON();
        if (Object.keys(data).some(key => key !== "full_name")) return route.fulfill({ status: 422 });
        Object.assign(state.user, data);
        return route.fulfill({ json: state.user });
      }
      if (path === "/auth/me/password" && method === "PUT") {
        state.revoked = true;
        return route.fulfill({ json: { message: "Password changed" } });
      }
      state.unexpected.push(`${method} ${path}`);
      return route.fulfill({ status: 500, json: { detail: "Unmocked request" } });
    });
    await context.route("**/api/v1/**", route => {
      const path = new URL(route.request().url()).pathname;
      state.requests.push({ path, method: route.request().method() });
      if (path === "/api/v1/version") return route.fulfill({ json: { version: "session-test" } });
      if (path === "/api/v1/agency/agencies/test-agency") return route.fulfill({ json: { id: "test-agency", agency_name: "Test agency" } });
      if (path === "/api/v1/agency/agencies/agency") return route.fulfill({ json: { id: "agency", agency_name: "Test agency", gtfs_agency_id: "TEST" } });
      if (path === "/api/v1/supervision/overview") return route.fulfill({ json: supervisionResponse("overview", new URL(route.request().url()).searchParams) });
      state.unexpected.push(path);
      return route.fulfill({ status: 500, json: { detail: "Unmocked request" } });
    });
    state.openSettings = async () => {
      await page.locator(".user-menu-toggle").click();
      await page.locator('[data-action="account-settings"]').click();
      await expect(page.locator("#settings-name")).toBeEnabled();
    };
    state.logout = async () => {
      await page.locator(".user-menu-toggle").click();
      await page.locator('[data-action="logout"]').click();
      await expect(page.locator(".login-page")).toBeVisible();
    };
    state.login = async () => {
      await page.locator("#login-email").fill(state.user.email);
      await page.locator("#login-password").fill("Synthetic!Passw0rd");
      await page.locator('[data-action="submit-login"]').click();
      await expect(page.locator(".supervision-page")).toBeVisible();
    };
  });
  test.afterEach(async ({ page }) => {
    const state = fixtures.get(page);
    expect(state.unexpected).toEqual([]);
    expect(state.errors).toEqual([]);
  });

  if (globalScope) {
    test("global identity clears former affiliation and settings never look up an account agency", async ({ page, context }) => {
      await context.addInitScript(() => {
        for (const key of ["user_company", "user_agency_name", "user_agency_id", "user_gtfs_agency_id", "cache.currentUser.agencyId"]) localStorage.setItem(key, "FORMER-AGENCY-CANARY");
        localStorage.setItem("cache.buses.owned", '[{"id":"old-private-bus"}]');
      });
      const state = fixtures.get(page);
      state.user.agency_id = "stale-alias-canary";
      await page.goto("./#supervision");
      await expect(page.locator(".supervision-page")).toBeVisible();
      await expect(page.locator('[data-role="user-company"]')).toHaveText(translations.en["session.scope.global"]);
      await state.openSettings();
      await expect(page.locator('[data-role="settings-scope"]')).toBeVisible();
      await expect(page.locator(".settings-companies-table")).toBeHidden();
      await page.setViewportSize({ width: 320, height: 900 });
      for (const lang of ["it", "fr", "de", "en"]) {
        await page.locator(".language-select").selectOption(lang);
        await expect(page.locator('[data-role="user-company"]')).toHaveText(translations[lang]["session.scope.global"]);
        await expect(page.locator('[data-role="settings-scope"]')).toContainText(translations[lang]["session.scope.global_description"]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
      }
      expect(state.requests.filter(r => r.path.startsWith("/api/v1/agency/agencies/"))).toEqual([]);
      const cache = await page.evaluate(() => ({ ...localStorage }));
      for (const key of ["user_company", "user_agency_name", "user_agency_id", "user_gtfs_agency_id", "cache.currentUser.agencyId", "cache.buses.owned"]) expect(cache[key]).toBeUndefined();
      expect(JSON.stringify(cache)).not.toContain("FORMER-AGENCY-CANARY");
    });
    for (const role of ["admin", "analyst", "viewer"]) test(`ordinary ${role} with a null agency stays closed despite a stale alias`, async ({ page }) => {
      const state = fixtures.get(page); state.user.role = role; state.user.agency_id = "agency";
      await page.goto("./#home");
      await expect(page.locator(".session-unavailable-page")).toBeVisible();
      await expect(page.locator(".home-page")).toHaveCount(0);
      expect(state.requests.filter(r => r.path.startsWith("/api/v1/agency/agencies/"))).toEqual([]);
    });
  }

  test("supervisor entry, refresh and operational bookmarks never load operational data", async ({ page }) => {
    const state = fixtures.get(page);
    for (const hash of ["", "home", "buses", "shift-form", "shift-planner", "simulation-results?run_id=foreign", "yearly-analysis-results", "login", "register"]) {
      await page.goto("./#" + hash);
      await expect(page).toHaveURL(/#supervision$/);
      await expect(page.locator(".supervision-page")).toBeVisible();
      await expect(page.locator('[data-workspace="ordinary"]:visible')).toHaveCount(0);
    }
    await page.reload();
    await expect(page.locator(".supervision-page")).toBeVisible();
    expect(state.requests.filter(r => r.path.startsWith("/api/v1/user/") || r.path.startsWith("/api/v1/simulation/"))).toEqual([]);
  });

  test("sidebar, keyboard logo and browser history respect the supervisor workspace", async ({ page }) => {
    await page.goto("./#supervision");
    await expect(page.locator(".supervision-page")).toBeVisible();
    await page.locator(".footer-about-link").click();
    await expect(page).toHaveURL(/#about$/);
    if (await page.locator(".nav-toggle").isVisible()) await page.locator(".nav-toggle").click();
    await page.locator("a.logo").focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#supervision$/);
    await page.goBack();
    await expect(page).toHaveURL(/#about$/);
    await page.goForward();
    await expect(page).toHaveURL(/#supervision$/);
    await page.evaluate(() => { location.hash = "add-simulation"; });
    await expect(page).toHaveURL(/#supervision$/);
    await expect(page.locator(".supervision-page")).toBeVisible();
  });

  for (const role of ["admin", "analyst", "viewer"]) {
    test(`${role} accounts cannot open the supervision workspace, even with a forged stored role`, async ({ page, context }) => {
      fixtures.get(page).user.role = role;
      fixtures.get(page).user.company_id = "agency";
      await context.addInitScript(() => localStorage.setItem("user_role", "supervisor"));
      await page.goto("./#supervision");
      await expect(page).toHaveURL(/#home$/);
      await expect(page.locator(".home-page")).toBeVisible();
      await expect(page.locator('[data-workspace="supervision"]')).toBeHidden();
      expect(await page.evaluate(() => localStorage.getItem("user_role"))).toBeNull();
    });
  }

  for (const role of [null, "unrecognized-role"]) {
    test(`missing or unknown role (${role}) keeps the workspace closed`, async ({ page }) => {
      fixtures.get(page).user.role = role;
      fixtures.get(page).user.company_id = "agency";
      await page.goto("./#buses");
      await expect(page.locator(".session-unavailable-page")).toBeVisible();
      await expect(page.locator("#primary-nav")).toBeHidden();
      expect(await page.evaluate(() => localStorage.getItem("access_token"))).toBe("session-test-1");
    });
  }

  test("a transient identity failure preserves the credential and provides a safe retry", async ({ page }) => {
    const state = fixtures.get(page);
    state.meStatus = 503;
    await page.goto("./#shifts");
    await expect(page.locator(".session-unavailable-page")).toBeVisible();
    await expect(page.locator("#primary-nav")).toBeHidden();
    state.meStatus = 200;
    await page.locator('[data-action="retry-session"]').click();
    await expect(page.locator(".supervision-page")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("access_token"))).toBe("session-test-1");
  });

  test("supervisor login selects the dedicated workspace and authenticates its role with the server", async ({ page, context }) => {
    const state = fixtures.get(page);
    await context.addInitScript(() => localStorage.removeItem("access_token"));
    await page.goto("./#login");
    await state.login();
    await expect(page).toHaveURL(/#supervision$/);
    await expect(page.locator('[data-role="user-name"]')).toHaveText(state.user.full_name);
  });

  test("logout revokes on the server and clears caches; history cannot restore a workspace", async ({ page }) => {
    const state = fixtures.get(page);
    await page.goto("./#supervision");
    await expect(page.locator(".supervision-page")).toBeVisible();
    await page.evaluate(() => {
      localStorage.setItem("cache.buses.owned", '[{"id":"private"}]');
      localStorage.setItem("cache.activeYearlyAnalysis", '{"name":"private"}');
      sessionStorage.setItem("flash.busModels", "private model");
    });
    await state.logout();
    await expect.poll(() => state.requests.filter(r => r.path === "/auth/logout").length).toBe(1);
    expect(state.requests.find(r => r.path === "/auth/logout")).toMatchObject({ method: "POST", authorization: "Bearer session-test-1", body: null });
    expect(state.revoked).toBe(true);
    expect(await page.evaluate(() => [localStorage.getItem("access_token"), localStorage.getItem("cache.buses.owned"), localStorage.getItem("user_role")])).toEqual([null, null, null]);
    expect(await page.evaluate(() => [localStorage.getItem("cache.activeYearlyAnalysis"), sessionStorage.getItem("flash.busModels")])).toEqual([null, null]);
    await page.goBack();
    await expect(page.locator(".login-page")).toBeVisible();
    await page.reload();
    await expect(page.locator(".login-page")).toBeVisible();
  });

  test("an unconfirmed remote logout still clears this browser and explains the result", async ({ page }) => {
    const state = fixtures.get(page);
    state.logoutStatus = 503;
    await page.goto("./#supervision");
    await expect(page.locator(".supervision-page")).toBeVisible();
    await state.logout();
    await expect(page.locator('[data-role="login-feedback"]')).toHaveText(translations.en["session.logout_unconfirmed"]);
    expect(await page.evaluate(() => localStorage.getItem("access_token"))).toBeNull();
  });

  test("name-only profile edits retain the session; affiliation remains read-only", async ({ page }) => {
    const state = fixtures.get(page);
    await page.goto("./#supervision");
    await expect(page.locator(".supervision-page")).toBeVisible();
    await state.openSettings();
    await expect(page.locator(".settings-companies-table tbody tr")).toHaveCount(0);
    await expect(page.locator(".settings-companies-table input, .settings-companies-table button")).toHaveCount(0);
    await page.locator("#settings-name").fill("Updated name");
    await page.locator('[data-form="profile-settings"] button[type="submit"]').click();
    await expect(page.locator('[data-role="profile-feedback"]')).toHaveText(translations.en["settings.profile_success"]);
    await expect(page.locator(".user-name")).toHaveText("Updated name");
    expect(state.requests.find(request => request.method === "PUT" && request.path === "/auth/me").body).toEqual({full_name: "Updated name"});
    expect(await page.evaluate(() => localStorage.getItem("access_token"))).toBe("session-test-1");
    await expect(page.locator(".settings-companies-table tbody tr")).toHaveCount(0);
  });

  test("email change requests keep the current address and credential until confirmation", async ({ page }) => {
    const state = fixtures.get(page);
    await page.goto("./#supervision");
    await expect(page.locator(".supervision-page")).toBeVisible();
    await state.openSettings();
    const old = await page.locator('[data-role="current-email"]').textContent();
    await page.route("**/auth/email-change/request", route => route.fulfill({status:202,json:{status:"accepted"}}));
    await page.locator("#settings-new-email").fill("changed@example.com");
    await page.locator("#settings-email-password").fill("existing-password");
    await page.locator('[data-form="email-change"] button').click();
    await expect(page.locator('[data-role="email-feedback"]')).toHaveText(translations.en["verification.pending_change"].replace("{email}", "changed@example.com"));
    await expect(page.locator('[data-role="current-email"]')).toHaveText(old);
    await expect(page.locator("#settings-email-password")).toHaveValue("");
    expect(await page.evaluate(() => localStorage.getItem("access_token"))).toBe("session-test-1");
  });

  test("password changes return to login and never retain the new password", async ({ page }) => {
    const state = fixtures.get(page);
    await page.goto("./#supervision");
    await expect(page.locator(".supervision-page")).toBeVisible();
    await state.openSettings();
    await page.locator("#settings-current-password").fill("Old!Password123");
    await page.locator("#settings-new-password").fill("New!Password123");
    await page.locator("#settings-confirm-password").fill("New!Password123");
    await page.locator('[data-form="password-settings"] button[type="submit"]').click();
    await expect(page.locator(".login-page")).toBeVisible();
    await expect(page.locator('[data-role="login-feedback"]')).toHaveText(translations.en["session.password_changed"]);
    expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain("New!Password123");
    expect(state.requests.find(r => r.path === "/auth/me/password").body).toEqual({ current_password: "Old!Password123", new_password: "New!Password123" });
  });

  test("profile authorization failures do not masquerade as an expired session", async ({ page }) => {
    const state = fixtures.get(page);
    state.putStatus = 403;
    await page.goto("./#supervision");
    await expect(page.locator(".supervision-page")).toBeVisible();
    await state.openSettings();
    await page.locator("#settings-name").fill("Change denied");
    await page.locator('[data-form="profile-settings"] button[type="submit"]').click();
    await expect(page.locator('[data-role="profile-feedback"]')).toContainText("denied");
    await expect(page.locator(".settings-page")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("access_token"))).toBe("session-test-1");
  });

  test("consecutive expired credentials each return to login and a later valid login recovers", async ({ page }) => {
    const state = fixtures.get(page);
    state.meStatus = 401;
    await page.goto("./#supervision");
    await expect(page.locator(".login-page")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("access_token"))).toBeNull();
    await page.locator("#login-email").fill(state.user.email);
    await page.locator("#login-password").fill("Synthetic!Passw0rd");
    await page.locator('[data-action="submit-login"]').click();
    await expect.poll(() => state.requests.filter(r => r.path === "/auth/me").length).toBe(2);
    await expect(page.locator(".login-page")).toBeVisible();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("access_token"))).toBeNull();
    await expect(page.locator('[data-role="login-feedback"]')).toHaveText(translations.en["session.expired"]);
    state.meStatus = 200;
    await state.login();
  });

  test("a delayed old-session 401 cannot log out a newly authenticated session", async ({ page }) => {
    const state = fixtures.get(page);
    await page.goto("./#supervision");
    await expect(page.locator(".supervision-page")).toBeVisible();
    let release, received;
    const pending = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { received = resolve; });
    await page.route("**/api/v1/delayed-old-session", async route => { received(); await pending; await route.fulfill({ status: 401, json: { detail: "Old session ended" } }); });
    await page.evaluate(() => { window.oldSessionRequest = fetch("/api/v1/delayed-old-session", { headers: { Authorization: "Bearer session-test-1" } }); });
    await started;
    await state.logout();
    await state.login();
    release();
    await page.evaluate(async () => { await window.oldSessionRequest; });
    await expect(page.locator(".supervision-page")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("access_token"))).toBe("session-test-2");
  });

  test("a cross-tab account change discards the old workspace and revalidates the new identity", async ({ page, context }) => {
    const state = fixtures.get(page);
    await page.goto("./#supervision");
    await expect(page.locator(".supervision-page")).toBeVisible();
    const other = await context.newPage();
    // A same-origin document can model a login in another tab without booting
    // a second SPA and coupling this storage-event test to its startup time.
    await other.goto(new URL("./guide/", page.url()).toString());
    expect(await other.evaluate(() => localStorage.getItem("access_token"))).toBe(state.token);
    state.user = { ...state.user, id: "other-user", role: "analyst", company_id: "test-agency", full_name: "Other account" };
    state.token = "session-test-2";
    await other.evaluate(token => localStorage.setItem("access_token", token), state.token);
    await expect(page.locator(".home-page")).toBeVisible();
    await expect(page.locator(".user-name")).toHaveText("Other account");
    await expect(page.locator(".supervision-page")).toHaveCount(0);
    await other.close();
  });

  test("a pending old logout cannot prevent closing a newly authenticated session", async ({ page, context }) => {
    const state = fixtures.get(page);
    await page.goto("./#supervision");
    await expect(page.locator(".supervision-page")).toBeVisible();
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const credentials = [];
    await context.route("**/auth/logout", async route => {
      const credential = route.request().headers().authorization;
      credentials.push(credential);
      if (credential === "Bearer session-test-1") await pending;
      await route.fulfill({ json: { message: "Closed" } });
    });
    try {
      await state.logout();
      await expect.poll(() => credentials.length).toBe(1);
      await state.login();
      await state.logout();
      await expect.poll(() => credentials).toEqual(["Bearer session-test-1", "Bearer session-test-2"]);
      expect(await page.evaluate(() => localStorage.getItem("access_token"))).toBeNull();
    } finally {
      release();
    }
  });

  for (const lang of ["en", "it", "de", "fr"]) {
    test(`supervisor access is translated and responsive in ${lang}`, async ({ page }, testInfo) => {
      await page.goto("./#supervision");
      await expect(page.locator(".supervision-page")).toBeVisible();
      await page.locator(".language-select").selectOption(lang);
      await expect(page.locator(".supervision-page h1")).toHaveText(translations[lang]["supervision.title"]);
      await expect(page.locator(".supervision-eyebrow")).toHaveText(translations[lang]["supervision.read_only"]);
      for (const width of [1440, 820, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        if (width <= 1080) await expect(page.locator("#primary-nav")).not.toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
      }
      const screenshot = testInfo.outputPath(`supervision-entry-${lang}.png`);
      await page.screenshot({ path: screenshot, fullPage: true });
      await testInfo.attach("Supervisor entry", { path: screenshot, contentType: "image/png" });
    });
  }
}
