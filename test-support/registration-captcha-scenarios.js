import { installIdentityAgencyFixture } from "./identity-agency-fixture.js";
import { translations } from "../src/i18n/translations.js";
import { captchaTestToken, mockTurnstile, turnstileScriptUrl } from "./turnstile-fixture.js";

const agency = {
  id: "11111111-1111-4111-8111-111111111111",
  agency_name: "Trasporti Demo", gtfs_agency_id: "DEMO",
};
const password = "Unique!Passw0rdXy";

export function registerRegistrationCaptchaTests(test, expect) {
  installIdentityAgencyFixture(test);
  const fixtures = new WeakMap();

  test.beforeEach(async ({ page }) => {
    const fixture = { posts: [], unexpected: [], apiOrigins: [],
      response: { status: 200, json: { id: "new-user", role: "analyst", company_id: "test-agency" } } };
    fixtures.set(page, fixture);
    await page.addInitScript(() => {
      localStorage.setItem("elettra.usageNotice.dismissed.v1", "true");
    });
    await page.route("**/api/v1/**", route => {
      fixture.unexpected.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
      return route.fulfill({ status: 500, json: { detail: "Missing test mock" } });
    });
    await page.route("**/api/v1/version", route => route.fulfill({ json: { version: "test" } }));
    await page.route("**/api/v1/agency/agency-options", route => route.fulfill({ json: { schema_version: 1, items: [agency] } }));
    await page.route("**/api/v1/agency/agencies/**", route => route.fulfill({
      json: route.request().url().includes("/network-preview")
        ? { agency_id: agency.id, agency_name: agency.agency_name, route_count: 0, lines: [] }
        : [agency],
    }));
    await page.route("**/runtime-config.json", route => route.fulfill({ json: {
      CARTO_API_KEY: "test-key", TURNSTILE_MODE: "local", TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
    } }));
    await mockTurnstile(page);
    await page.route("**/auth/register", async route => {
      fixture.posts.push(route.request().postDataJSON());
      if (fixture.wait) await fixture.wait;
      if (fixture.abort) return route.abort("failed");
      await route.fulfill(fixture.response);
    });
    page.on("request", request => {
      const url = new URL(request.url());
      if (url.pathname.startsWith("/auth") || url.pathname.startsWith("/api/")) {
        fixture.apiOrigins.push(url.origin);
      }
    });
    fixture.fill = async () => {
      await page.locator("#register-first-name").fill("Ada");
      await page.locator("#register-last-name").fill("Rossi");
      await page.locator("#register-email").fill("new@example.com");
      await page.locator("#register-agency").fill("Trasporti");
      await page.locator('[data-role="agency-list"] .autocomplete-item').filter({ hasText: agency.agency_name }).click();
      await page.locator("#register-password").fill(password);
      await page.locator("#register-confirm-password").fill(password);
    };
    fixture.solve = async (token = captchaTestToken) => {
      await expect.poll(() => page.evaluate(() => window.captchaInstances?.length ?? 0)).toBeGreaterThan(0);
      await page.evaluate(token => window.captchaInstances.at(-1).options.callback(token), token);
    };
    await page.goto("./#register");
    await expect(page.locator(".register-form")).toBeVisible();
  });

  test.afterEach(async ({ page }) => {
    const fixture = fixtures.get(page);
    expect(fixture.unexpected).toEqual([]);
    expect([...new Set(fixture.apiOrigins)]).toEqual([new URL(page.url()).origin]);
  });

  test("registration cannot submit without verification, including programmatic submission", async ({ page }) => {
    const fixture = fixtures.get(page);
    await fixture.fill();
    await expect(page.locator('[data-action="submit-register"]')).toBeDisabled();
    await page.locator(".register-form").evaluate(form => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await expect(page.locator('[data-role="register-feedback"]')).toHaveText(translations.en["captcha.required"]);
    expect(fixture.posts).toEqual([]);
  });

  test("successful registration sends the token and redirects to login once", async ({ page }) => {
    const fixture = fixtures.get(page);
    await fixture.fill();
    await fixture.solve();
    await page.locator('[data-action="submit-register"]').click();
    await expect(page.locator('[data-role="register-feedback"]')).toHaveAttribute("data-tone", "success");
    await expect(page.locator('[data-action="submit-register"]')).toBeDisabled();
    expect(fixture.posts).toEqual([{
      full_name: "Ada Rossi", email: "new@example.com", company_id: agency.id, password,
      captcha_token: captchaTestToken,
    }]);
    expect(await page.evaluate(token =>
      Object.values(localStorage).some(value => value.includes(token)) ||
      Object.values(sessionStorage).some(value => value.includes(token)), captchaTestToken)).toBe(false);
    await expect(page.locator(".login-page")).toBeVisible();
    expect(await page.evaluate(() => window.captchaRemovals)).toEqual(["0"]);
  });

  test("expiry disables submission and retry sends a fresh token", async ({ page }) => {
    const fixture = fixtures.get(page);
    await fixture.fill();
    await fixture.solve("old-token");
    await page.evaluate(() => window.captchaInstances[0].options["expired-callback"]());
    await expect(page.locator('[data-action="submit-register"]')).toBeDisabled();
    await page.getByRole("button", { name: translations.en["captcha.retry"] }).click();
    await expect.poll(() => page.evaluate(() => window.captchaInstances.length)).toBe(2);
    await page.evaluate(() => window.captchaInstances[0].options.callback("late-old-token"));
    await expect(page.locator('[data-action="submit-register"]')).toBeDisabled();
    await fixture.solve("fresh-token");
    await page.locator('[data-action="submit-register"]').click();
    await expect.poll(() => fixture.posts.length).toBe(1);
    expect(fixture.posts[0].captcha_token).toBe("fresh-token");
  });

  for (const [code, key, status] of [
    ["captcha_required", "captcha.required", 403], ["captcha_invalid", "captcha.error", 403],
    ["captcha_expired_or_duplicate", "captcha.expired", 403], ["captcha_unavailable", "captcha.unavailable", 503],
  ]) {
    test(`server ${code} is readable, preserves fields and requires a new verification`, async ({ page }) => {
      const fixture = fixtures.get(page);
      fixture.response = { status, json: { detail: { code, message: "Server message" } } };
      await fixture.fill();
      await fixture.solve();
      await page.locator('[data-action="submit-register"]').click();
      await expect(page.locator('[data-role="register-feedback"]')).toHaveText(translations.en[key]);
      await expect.poll(() => page.evaluate(() => window.captchaInstances.length)).toBe(2);
      await expect(page.locator('[data-action="submit-register"]')).toBeDisabled();
      await expect(page.locator("#register-email")).toHaveValue("new@example.com");
      await expect(page.locator("#register-password")).toHaveValue(password);
      await expect(page.locator("#register-confirm-password")).toHaveValue(password);
      await expect(page.locator("#register-agency-id")).toHaveValue(agency.id);
      fixture.response = { status: 200, json: { id: "new-user" } };
      await fixture.solve("new-token");
      await page.locator('[data-action="submit-register"]').click();
      await expect.poll(() => fixture.posts.length).toBe(2);
      expect(fixture.posts[1].captcha_token).toBe("new-token");
    });
  }

  test("CAPTCHA errors follow language changes and invalidate a previous verification", async ({ page }) => {
    const fixture = fixtures.get(page);
    fixture.response = { status: 403, json: { detail: { code: "captcha_invalid", message: "Server message" } } };
    await fixture.fill();
    await fixture.solve();
    await page.locator('[data-action="submit-register"]').click();
    await expect(page.locator('[data-role="register-feedback"]')).toHaveText(translations.en["captcha.error"]);
    for (const language of ["it", "de", "fr", "en"]) {
      await page.locator(".language-select").selectOption(language);
      await expect(page.locator('[data-role="register-feedback"]')).toHaveText(translations[language]["captcha.error"]);
      await expect(page.locator('[data-role="register-captcha"]')).toHaveAttribute("aria-label", translations[language]["captcha.label"]);
      await expect(page.locator('[data-action="submit-register"]')).toBeDisabled();
      await expect(page.locator("#register-email")).toHaveValue("new@example.com");
      await expect(page.locator("#register-password")).toHaveValue(password);
    }
  });

  test("non-CAPTCHA server errors retain a readable message and reset the challenge", async ({ page }) => {
    const fixture = fixtures.get(page);
    fixture.response = { status: 400, json: { detail: "Registration could not be completed" } };
    await fixture.fill();
    await fixture.solve();
    await page.locator('[data-action="submit-register"]').click();
    await expect(page.locator('[data-role="register-feedback"]')).toHaveText("Registration could not be completed");
    await expect.poll(() => page.evaluate(() => window.captchaInstances.length)).toBe(2);
    await expect(page.locator('[data-action="submit-register"]')).toBeDisabled();
  });

  test("changing language while submitting preserves the request and its fields", async ({ page }) => {
    const fixture = fixtures.get(page);
    fixture.response = { status: 403, json: { detail: { code: "captcha_invalid", message: "Server message" } } };
    let release;
    fixture.wait = new Promise(resolve => { release = resolve; });
    await fixture.fill();
    await fixture.solve();
    await page.locator('[data-action="submit-register"]').click();
    await expect.poll(() => fixture.posts.length).toBe(1);
    await page.locator(".language-select").selectOption("it");
    await expect(page.locator("#register-email")).toHaveValue("new@example.com");
    await expect(page.locator("#register-email")).toBeDisabled();
    release();
    await expect(page.locator('[data-role="register-feedback"]')).toHaveText(translations.it["captcha.error"]);
    await expect(page.locator("#register-email")).toBeEnabled();
    expect(fixture.posts).toHaveLength(1);
  });

  test("network failure unlocks fields and permits a fresh attempt", async ({ page }) => {
    const fixture = fixtures.get(page);
    fixture.abort = true;
    await fixture.fill();
    await fixture.solve();
    await page.locator('[data-action="submit-register"]').click();
    await expect(page.locator('[data-role="register-feedback"]')).toHaveText(translations.en["register.error"]);
    await expect(page.locator("#register-email")).toBeEnabled();
    await expect.poll(() => page.evaluate(() => window.captchaInstances.length)).toBe(2);
  });

  test("local validation does not spend a token or issue a request", async ({ page }) => {
    const fixture = fixtures.get(page);
    await fixture.fill();
    await fixture.solve();
    await page.locator("#register-confirm-password").fill("Different!Password7");
    await page.locator('[data-action="submit-register"]').click();
    await expect(page.locator('[data-role="register-feedback"]')).toHaveText(translations.en["register.passwords_mismatch"]);
    expect(fixture.posts).toEqual([]);
    expect(await page.evaluate(() => window.captchaInstances.length)).toBe(1);
    await expect(page.locator('[data-action="submit-register"]')).toBeEnabled();
    await page.locator(".language-select").selectOption("it");
    await expect(page.locator('[data-role="register-feedback"]')).toHaveText(translations.it["register.passwords_mismatch"]);
    await expect(page.locator("#register-confirm-password")).toHaveValue("Different!Password7");
    await expect(page.locator('[data-action="submit-register"]')).toBeDisabled();
  });

  test("a blocked provider keeps registration closed and can recover without losing fields", async ({ page }) => {
    const fixture = fixtures.get(page);
    await page.route(turnstileScriptUrl, route => route.abort("failed"));
    await page.reload();
    await fixture.fill();
    await expect(page.locator('[data-role="captcha-status"]')).toHaveText(translations.en["captcha.unavailable"]);
    await expect(page.locator('[data-action="submit-register"]')).toBeDisabled();
    await mockTurnstile(page);
    await page.getByRole("button", { name: translations.en["captcha.retry"] }).click();
    await fixture.solve();
    await expect(page.locator('[data-action="submit-register"]')).toBeEnabled();
    await expect(page.locator("#register-email")).toHaveValue("new@example.com");
    expect(fixture.posts).toEqual([]);
  });

  test("pending and completed submissions cannot be sent twice", async ({ page }) => {
    const fixture = fixtures.get(page);
    let release;
    fixture.wait = new Promise(resolve => { release = resolve; });
    await fixture.fill();
    await fixture.solve();
    await page.locator('[data-action="submit-register"]').click();
    await expect.poll(() => fixture.posts.length).toBe(1);
    await page.locator(".register-form").evaluate(form => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(fixture.posts).toHaveLength(1);
    await expect(page.locator("#register-email")).toBeDisabled();
    release();
    await expect(page.locator('[data-role="register-feedback"]')).toHaveAttribute("data-tone", "success");
    await page.locator(".register-form").evaluate(form => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(fixture.posts).toHaveLength(1);
  });

  test("leaving registration removes the widget and reopening reuses only the script", async ({ page }) => {
    const fixture = fixtures.get(page);
    await fixture.solve();
    await page.locator('[data-action="go-to-login"]').click();
    await expect(page.locator(".login-page")).toBeVisible();
    expect(await page.evaluate(() => window.captchaRemovals)).toEqual(["0"]);
    await page.locator('[data-action="go-to-register"]').click();
    await expect(page.locator(".register-page")).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.captchaInstances.length)).toBe(2);
    await expect(page.locator('script[data-role="turnstile-script"]')).toHaveCount(1);
    await expect(page.locator('[data-action="submit-register"]')).toBeDisabled();
    expect(fixture.posts).toEqual([]);
  });

  test("leaving during a request ignores its late success and prevents delayed navigation", async ({ page }) => {
    const fixture = fixtures.get(page);
    let release;
    fixture.wait = new Promise(resolve => { release = resolve; });
    await fixture.fill();
    await fixture.solve();
    await page.locator('[data-action="submit-register"]').click();
    await expect.poll(() => fixture.posts.length).toBe(1);
    await page.locator('[data-action="back-to-landing"]').click();
    await expect(page.locator(".landing-page")).toBeVisible();
    release();
    // Wait beyond the success redirect delay to expose late completion bugs.
    await page.waitForTimeout(1700);
    await expect(page.locator(".landing-page")).toBeVisible();
    expect(await page.evaluate(() => window.captchaRemovals)).toEqual(["0"]);
  });

  test("leaving after success cancels the scheduled login redirect", async ({ page }) => {
    const fixture = fixtures.get(page);
    await fixture.fill();
    await fixture.solve();
    await page.locator('[data-action="submit-register"]').click();
    await expect(page.locator('[data-role="register-feedback"]')).toHaveAttribute("data-tone", "success");
    await page.locator('[data-action="back-to-landing"]').evaluate(button => button.click());
    await expect(page.locator(".landing-page")).toBeVisible();
    await page.waitForTimeout(1700);
    await expect(page.locator(".landing-page")).toBeVisible();
  });

  test("the CAPTCHA fits the registration column and stays within the viewport", async ({ page }, info) => {
    const fixture = fixtures.get(page);
    await fixture.fill();
    await expect(page.locator('[data-role="captcha-widget"] iframe')).toBeVisible();
    expect(await page.locator('[data-role="register-captcha"]').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.locator('[data-action="submit-register"]').scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("registration-captcha.png"), fullPage: true });
  });
}
