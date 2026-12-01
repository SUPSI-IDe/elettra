import { mockTurnstile, captchaTestToken } from "./turnstile-fixture.js";
import { translations } from "../src/i18n/translations.js";

export function registerRecoveryRequestTests(test, expect) {
  const fixtures = new WeakMap();
  test.beforeEach(async ({ page }) => {
    const x = { posts: [], unexpected: [], errors: [], enabled: true, response: { status: 202, json: { status: "accepted" } } };
    fixtures.set(page, x);
    await page.addInitScript(() => { localStorage.setItem("elettra.usageNotice.dismissed.v1", "true"); });
    for (const path of ["**/api/v1/**", "**/auth/**"]) await page.route(path, route => { x.unexpected.push(route.request().url()); return route.fulfill({ status: 500, json: { detail: "Missing test mock" } }); });
    await page.route("**/api/v1/version", route => route.fulfill({ json: { version: "test" } }));
    await page.route("**/runtime-config.json", route => route.fulfill({ json: { TURNSTILE_MODE: "local", TURNSTILE_SITE_KEY: "1x00000000000000000000AA" } }));
    await page.route("**/auth/password-reset/config", route => route.fulfill({ json: { enabled: x.enabled } }));
    await page.route("**/auth/password-reset/request", async route => { x.posts.push({ body: route.request().postDataJSON(), authorization: route.request().headers().authorization }); if (x.wait) await x.wait; await route.fulfill(x.response); });
    await mockTurnstile(page, { autoPass: true });
    page.on("pageerror", e => x.errors.push(e.message));
    x.open = async () => { await page.goto("./#forgot-password"); await expect(page.locator('[data-form="forgot-password"]')).toBeVisible(); await expect(page.locator('[data-form="forgot-password"] [type="submit"]')).toBeEnabled(); };
    x.send = async () => { await page.locator("#recovery-email").fill("user@example.com"); await page.locator('[data-form="forgot-password"] [type="submit"]').click(); };
  });
  test.afterEach(async ({ page }) => { const x = fixtures.get(page); expect(x.unexpected).toEqual([]); expect(x.errors).toEqual([]); });

  test("login link opens public recovery, sends verified CAPTCHA once and shows generic receipt", async ({ page }) => {
    const x = fixtures.get(page); await page.goto("./#login");
    await page.locator('[data-partial="forgot-password"]').click();
    await expect(page.locator('[data-form="forgot-password"] [type="submit"]')).toBeEnabled();
    await x.send(); await expect(page.locator('[data-role="recovery-feedback"]')).toHaveText(translations.en["recovery.accepted"]);
    await expect(page.locator('[data-form="forgot-password"]')).toBeHidden();
    expect(x.posts).toEqual([{ body: { email: "user@example.com", captcha_token: captchaTestToken, language: "en" }, authorization: undefined }]);
    expect(await page.evaluate(() => window.captchaInstances[0].options.action)).toBe("password_reset_request");
  });
  test("disabled service shows retry and administrator guidance without mounting CAPTCHA", async ({ page }) => {
    const x = fixtures.get(page); x.enabled = false; await page.goto("./#forgot-password");
    await expect(page.locator('[data-role="recovery-feedback"]')).toHaveText(translations.en["recovery.unavailable"]);
    await expect(page.locator('[data-form="forgot-password"]')).toBeHidden();
    expect(await page.evaluate(() => window.captchaInstances?.length ?? 0)).toBe(0);
    x.enabled = true; await page.locator('[data-action="retry-recovery"]').click();
    await expect(page.locator('[data-form="forgot-password"] [type="submit"]')).toBeEnabled();
  });
  test("pending request uses the shared popup and prevents duplicate submission", async ({ page }) => {
    const x = fixtures.get(page); let release; x.wait = new Promise(resolve => { release = resolve; });
    await x.open(); await x.send();
    await expect(page.locator('.monitor-loading-popup')).toBeVisible();
    await expect(page.locator('[data-form="forgot-password"] [type="submit"]')).toBeDisabled();
    release(); await expect(page.locator('[data-role="recovery-feedback"]')).toHaveText(translations.en["recovery.accepted"]);
    await expect(page.locator('.monitor-loading-popup')).toHaveCount(0); expect(x.posts).toHaveLength(1);
  });
  for (const lang of ["en", "it", "fr", "de"]) test(`recovery form and receipt use ${lang}`, async ({ page }) => {
    const x = fixtures.get(page); await page.addInitScript(lang => localStorage.setItem("elettra_lang", lang), lang);
    await x.open(); await expect(page.locator('.recovery-page h1')).toHaveText(translations[lang]["recovery.title"]);
    await x.send(); await expect(page.locator('[data-role="recovery-feedback"]')).toHaveText(translations[lang]["recovery.accepted"]);
    expect(x.posts[0].body.language).toBe(lang);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
  test("rate limiting shows a bounded countdown and permits retry afterwards", async ({ page }) => {
    const x = fixtures.get(page); x.response = { status: 429, headers: { "Retry-After": "1" }, json: { detail: "quota" } };
    await x.open(); await x.send(); await expect(page.locator('[data-role="recovery-feedback"]')).toContainText("1");
    await expect(page.locator('[data-form="forgot-password"] [type="submit"]')).toBeEnabled({ timeout: 4000 });
    x.response = { status: 202, json: { status: "accepted" } }; await x.send();
    await expect(page.locator('[data-role="recovery-feedback"]')).toHaveText(translations.en["recovery.accepted"]);
  });
}
