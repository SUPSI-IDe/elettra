import { translations } from "../src/i18n/translations.js";
import { captchaTestToken, mockTurnstile, turnstileScriptUrl } from "./turnstile-fixture.js";

const email = "user@example.com";
const password = "Synthetic!Passw0rdXy";
const success = { status: 200, json: { access_token: "login-test-jwt", token_type: "bearer" } };
const rejected = (required = false) => ({ status: 401, json: { detail: {
  code: required ? "captcha_required" : "invalid_credentials",
  message: "Incorrect email or password", captcha_required: required,
} } });
const submit = '[data-action="submit-login"]';
const host = '[data-role="login-captcha"]';
const feedback = '[data-role="login-feedback"]';

export function registerLoginCaptchaTests(test, expect) {
  const fixtures = new WeakMap();
  test.beforeEach(async ({ page }) => {
    const fixture = { posts: [], unexpected: [], origins: [], errors: [], scripts: 0, response: rejected() };
    fixtures.set(page, fixture);
    await page.addInitScript(() => localStorage.setItem("elettra.usageNotice.dismissed.v1", "true"));
    await page.route("**/api/v1/**", route => {
      fixture.unexpected.push(route.request().url());
      return route.fulfill({ status: 500, json: { detail: "Missing test mock" } });
    });
    await page.route("**/auth/**", route => {
      fixture.unexpected.push(route.request().url());
      return route.fulfill({ status: 500, json: { detail: "Missing test mock" } });
    });
    await page.route("**/api/v1/version", route => route.fulfill({ json: { version: "test" } }));
    await page.route("**/api/v1/agency/agencies/demo-agency", route => route.fulfill({
      json: { id: "demo-agency", agency_name: "Demo agency", gtfs_agency_id: "DEMO" },
    }));
    await page.route("**/auth/me", async route => {
      if (fixture.waitProfile) await fixture.waitProfile;
      await route.fulfill({ json: { id: "login-user", role: "analyst", email, full_name: "Ada Rossi", company_id: "demo-agency" } });
    });
    await page.route("**/runtime-config.json", route => route.fulfill({ json: {
      TURNSTILE_MODE: "local", TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
    } }));
    await mockTurnstile(page);
    await page.route("**/auth/login", async route => {
      fixture.posts.push(route.request().postDataJSON());
      if (fixture.wait) await fixture.wait;
      if (fixture.abort) return route.abort("failed");
      await route.fulfill(fixture.response);
    });
    page.on("pageerror", error => fixture.errors.push(error.message));
    page.on("request", request => {
      if (request.url() === turnstileScriptUrl) fixture.scripts += 1;
      const url = new URL(request.url());
      if (url.pathname.startsWith("/auth/") || url.pathname.startsWith("/api/")) fixture.origins.push(url.origin);
    });
    fixture.fill = async () => {
      await page.locator("#login-email").fill(email);
      await page.locator("#login-password").fill(password);
    };
    fixture.require = async () => {
      fixture.response = rejected(true);
      await fixture.fill();
      await page.locator(submit).click();
      await expect(page.locator(host)).toBeVisible();
      await expect.poll(() => page.evaluate(() => window.captchaInstances?.length ?? 0)).toBeGreaterThan(0);
      await expect(page.locator(submit)).toBeDisabled();
    };
    fixture.solve = async (token = captchaTestToken) => {
      await page.evaluate(token => window.captchaInstances.at(-1).options.callback(token), token);
      await expect(page.locator(submit)).toBeEnabled();
    };
    await page.goto("./#login");
    await expect(page.locator('.login-form')).toBeVisible();
  });
  test.afterEach(async ({ page }) => {
    const fixture = fixtures.get(page);
    expect(fixture.unexpected).toEqual([]);
    expect(fixture.errors).toEqual([]);
    if (fixture.origins.length) expect([...new Set(fixture.origins)]).toEqual([new URL(page.url()).origin]);
  });

  test("clean login uses no CAPTCHA or provider script and preserves session/remember behavior", async ({ page }) => {
    const fixture = fixtures.get(page);
    fixture.response = success;
    await fixture.fill();
    await page.locator('[name="remember"]').check();
    await page.locator(submit).click();
    await expect(page.locator('.home-page')).toBeVisible();
    expect(fixture.posts).toEqual([{ email, password }]);
    expect(fixture.scripts).toBe(0);
    expect(await page.evaluate(() => ({
      token: localStorage.getItem("access_token"), email: localStorage.getItem("remember_email"),
      name: localStorage.getItem("user_name"), agency: localStorage.getItem("user_agency_id"),
    }))).toEqual({ token: "login-test-jwt", email, name: "Ada Rossi", agency: "demo-agency" });
  });

  for (const [failure, message] of [["network", "login.network_error"], ["missing token", "login.unavailable"]]) {
    test(`login can retry after ${failure} without changing credentials`, async ({ page }) => {
      const fixture = fixtures.get(page);
      fixture.abort = failure === "network";
      fixture.response = { status: 200, json: {} };
      await fixture.fill();
      await page.locator(submit).click();
      await expect(page.locator(feedback)).toHaveAttribute("data-i18n", message);
      await expect(page.locator(feedback)).toHaveText(translations.en[message]);
      await expect(page.locator(submit)).toBeEnabled();
      await expect(page.locator("#login-email")).toHaveValue(email);
      await expect(page.locator("#login-password")).toHaveValue(password);
      expect(await page.evaluate(() => localStorage.getItem("access_token"))).toBeNull();
      fixture.abort = false;
      fixture.response = success;
      await page.locator(submit).click();
      await expect(page.locator(".home-page")).toBeVisible();
      expect(fixture.posts).toHaveLength(2);
    });
  }

  test("only a server hint activates the widget and programmatic submission cannot bypass it", async ({ page }) => {
    const fixture = fixtures.get(page);
    await fixture.fill();
    for (let index = 0; index < 3; index += 1) {
      await page.locator(submit).click();
      await expect.poll(() => fixture.posts.length).toBe(index + 1);
      await expect(page.locator(feedback)).toHaveText(translations.en["login.error"]);
      await expect(page.locator(submit)).toBeEnabled();
      await expect(page.locator(host)).toBeHidden();
    }
    expect(fixture.scripts).toBe(0);
    fixture.response = rejected(true);
    fixture.response.json.detail.code = "invalid_credentials"; // A boolean hint is sufficient on its own.
    await page.locator(submit).click();
    await expect(page.locator(host)).toBeVisible();
    await expect(page.locator(feedback)).toHaveText(translations.en["login.error"]);
    await expect(page.locator("#login-email")).toHaveValue(email);
    await expect(page.locator("#login-password")).toHaveValue(password);
    await page.locator('.login-form').evaluate(form => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(fixture.posts).toHaveLength(4);
    await expect(page.locator(submit)).toBeDisabled();
  });

  test("a server-required CAPTCHA on the first request uses action login and a successful token", async ({ page }) => {
    const fixture = fixtures.get(page);
    fixture.response = { status: 403, json: { detail: { code: "captcha_required", message: "Required" } } };
    await fixture.fill();
    await page.locator(submit).click();
    await expect(page.locator(`${host} iframe`)).toBeVisible();
    expect(await page.evaluate(() => window.captchaInstances[0].options.action)).toBe("login");
    await expect(page.locator(feedback)).toHaveText(translations.en["captcha.login_required"]);
    await fixture.solve();
    await expect(page.locator(feedback)).toBeHidden();
    fixture.response = success;
    await page.locator(submit).click();
    await expect(page.locator('.home-page')).toBeVisible();
    expect(fixture.posts[1]).toEqual({ email, password, captcha_token: captchaTestToken });
    expect(await page.evaluate(token => [...Object.values(localStorage), ...Object.values(sessionStorage)]
      .some(value => value.includes(token)), captchaTestToken)).toBe(false);
    expect(await page.evaluate(() => window.captchaRemovals)).toEqual(["0"]);
  });

  for (const [code, status, key] of [
    ["captcha_required", 401, "login.error"], ["captcha_invalid", 403, "captcha.error"],
    ["captcha_expired_or_duplicate", 403, "captcha.expired"], ["captcha_unavailable", 503, "captcha.unavailable"],
    [null, 429, null], [null, 503, null], ["network", 0, "login.network_error"],
  ]) {
    test(`failed verified request ${code ?? status} requires a fresh token and preserves fields`, async ({ page }) => {
      const fixture = fixtures.get(page);
      await fixture.require();
      await fixture.solve("spent-token");
      fixture.abort = code === "network";
      fixture.response = { status, json: { detail: code
        ? { code, message: "Server message", captcha_required: true } : "Try again later" } };
      await page.locator(submit).click();
      await expect(page.locator(feedback)).toHaveText(key ? translations.en[key] : "Try again later");
      await expect.poll(() => page.evaluate(() => window.captchaInstances.length)).toBe(2);
      await page.evaluate(() => window.captchaInstances[0].options.callback("late-spent-token"));
      await expect(page.locator(submit)).toBeDisabled();
      await expect(page.locator("#login-email")).toHaveValue(email);
      await expect(page.locator("#login-password")).toHaveValue(password);
      fixture.abort = false;
      fixture.response = success;
      await fixture.solve("fresh-token");
      if (status === 401) {
        await expect(page.locator(feedback)).toBeVisible();
        await expect(page.locator(feedback)).toHaveText(translations.en["login.error"]);
      } else if (key?.startsWith("captcha.")) {
        await expect(page.locator(feedback)).toBeHidden();
      }
      await page.locator(submit).click();
      await expect(page.locator('.home-page')).toBeVisible();
      expect(fixture.posts.at(-1).captcha_token).toBe("fresh-token");
    });
  }

  test("expiry blocks submission until retry and late provider callbacks are ignored", async ({ page }) => {
    const fixture = fixtures.get(page);
    await fixture.require();
    await fixture.solve("old-token");
    await page.evaluate(() => window.captchaInstances[0].options['expired-callback']());
    await expect(page.locator(submit)).toBeDisabled();
    await page.getByRole('button', { name: translations.en["captcha.retry"] }).click();
    await expect.poll(() => page.evaluate(() => window.captchaInstances.length)).toBe(2);
    await page.evaluate(() => window.captchaInstances[0].options.callback("late-old-token"));
    await expect(page.locator(submit)).toBeDisabled();
    await fixture.solve("fresh-token");
    expect(fixture.posts).toHaveLength(1);
  });

  test("invalid public configuration blocks a required login until corrected and reloaded", async ({ page }) => {
    const fixture = fixtures.get(page);
    await page.route('**/runtime-config.json', route => route.fulfill({ json: {
      TURNSTILE_MODE: "production", TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
    } }));
    fixture.response = rejected(true);
    await fixture.fill();
    await page.locator(submit).click();
    await expect(page.locator('[data-role="captcha-status"]')).toHaveText(translations.en["captcha.unavailable"]);
    await expect(page.locator(submit)).toBeDisabled();
    expect(fixture.scripts).toBe(0);
    await page.route('**/runtime-config.json', route => route.fulfill({ json: {
      TURNSTILE_MODE: "local", TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
    } }));
    // A valid but rejected pair is cached as runtime configuration for this
    // document. Retrying requires a new fetch only after a transport failure;
    // reload picks up a configuration corrected by the operator.
    await page.reload();
    await expect(page.locator('.login-form')).toBeVisible();
    await fixture.require();
    await fixture.solve();
    fixture.response = success;
    await page.locator(submit).click();
    await expect(page.locator('.home-page')).toBeVisible();
  });

  test("changing accounts clears the challenge while case and whitespace changes preserve it", async ({ page }) => {
    const fixture = fixtures.get(page);
    await fixture.require();
    await fixture.solve("account-token");
    await page.locator('#login-email').fill(" USER@EXAMPLE.COM ");
    await expect(page.locator(host)).toBeVisible();
    await expect(page.locator(submit)).toBeEnabled();
    expect(await page.evaluate(() => window.captchaRemovals)).toEqual([]);
    await page.locator('#login-email').fill("other@example.com");
    await expect(page.locator(host)).toBeHidden();
    await page.evaluate(() => window.captchaInstances[0].options.callback("late-account-token"));
    fixture.response = rejected();
    await page.locator(submit).click();
    await expect(page.locator(feedback)).toHaveText(translations.en["login.error"]);
    expect(fixture.posts.at(-1)).toEqual({ email: "other@example.com", password });
    expect(await page.evaluate(() => window.captchaRemovals)).toEqual(["0"]);
  });

  test("a server false hint clears an expired requirement", async ({ page }) => {
    const fixture = fixtures.get(page);
    await fixture.require();
    await fixture.solve();
    fixture.response = rejected();
    await page.locator(submit).click();
    await expect(page.locator(host)).toBeHidden();
    await expect(page.locator(submit)).toBeEnabled();
    await expect(page.locator(feedback)).toHaveText(translations.en["login.error"]);
  });

  test("language changes preserve fields and feedback while discarding old tokens", async ({ page }) => {
    const fixture = fixtures.get(page);
    await fixture.require();
    await fixture.solve("english-token");
    await page.locator('[name="remember"]').check();
    await page.locator('.language-select').selectOption('it');
    await expect(page.locator(feedback)).toHaveText(translations.it["login.error"]);
    await expect(page.locator('#login-email')).toHaveValue(email);
    await expect(page.locator('#login-password')).toHaveValue(password);
    await expect(page.locator('[name="remember"]')).toBeChecked();
    await expect.poll(() => page.evaluate(() => window.captchaInstances.length)).toBe(2);
    expect(await page.evaluate(() => window.captchaInstances.at(-1).options.language)).toBe('it');
    await expect(page.locator(submit)).toBeDisabled();
    expect(fixture.scripts).toBe(1);
    await fixture.solve('italian-token');
    fixture.response = success;
    await page.locator(submit).click();
    await expect(page.locator('.home-page')).toBeVisible();
    expect(fixture.posts.at(-1).captcha_token).toBe('italian-token');
  });

  test("pending and completed requests reject duplicates even during language changes", async ({ page }) => {
    const fixture = fixtures.get(page);
    await fixture.require();
    await fixture.solve();
    fixture.response = success;
    let release;
    fixture.wait = new Promise(resolve => { release = resolve; });
    await page.locator(submit).click();
    await expect.poll(() => fixture.posts.length).toBe(2);
    await page.locator('.language-select').selectOption('de');
    await page.locator('.login-form').evaluate(form => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(fixture.posts).toHaveLength(2);
    await expect(page.locator('#login-email')).toBeDisabled();
    await page.evaluate(() => window.captchaInstances.at(-1).options['error-callback']());
    await expect(page.locator('[data-role="captcha-retry"]')).toBeDisabled();
    release();
    await expect(page.locator(feedback)).toHaveAttribute('data-tone', 'success');
    await expect(page.locator(submit)).toBeDisabled();
    await page.locator('.login-form').evaluate(form => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(fixture.posts).toHaveLength(2);
    await expect(page.locator('.home-page')).toBeVisible();
  });

  test("leaving a pending login ignores late success and does not persist tokens", async ({ page }) => {
    const fixture = fixtures.get(page);
    await fixture.require();
    await fixture.solve();
    fixture.response = success;
    let release;
    fixture.wait = new Promise(resolve => { release = resolve; });
    await page.locator(submit).click();
    await expect.poll(() => fixture.posts.length).toBe(2);
    await page.locator('[data-action="back-to-landing"]').click();
    await expect(page.locator('.landing-page')).toBeVisible();
    release();
    await page.waitForTimeout(700);
    await expect(page.locator('.landing-page')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBeNull();
    expect(await page.evaluate(() => window.captchaRemovals)).toEqual(["0"]);
  });

  test("leaving after success cancels the delayed redirect", async ({ page }) => {
    const fixture = fixtures.get(page);
    await fixture.fill();
    fixture.response = success;
    await page.locator(submit).click();
    await expect(page.locator(feedback)).toHaveAttribute('data-tone', 'success');
    await page.locator('[data-action="go-to-about"]').evaluate(link => link.click());
    await expect(page.locator('.about-page')).toBeVisible();
    await page.waitForTimeout(700);
    await expect(page.locator('.about-page')).toBeVisible();
  });

  test("late profile responses cannot overwrite state or navigate away from another page", async ({ page }) => {
    const fixture = fixtures.get(page);
    await fixture.fill();
    fixture.response = success;
    let release;
    fixture.waitProfile = new Promise(resolve => { release = resolve; });
    await page.locator(submit).click();
    await expect(page.locator(feedback)).toHaveAttribute('data-tone', 'success');
    await page.locator('[data-action="go-to-about"]').click();
    await expect(page.locator('.about-page')).toBeVisible();
    release();
    await page.waitForTimeout(700);
    await expect(page.locator('.about-page')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('user_name'))).toBeNull();
  });

  test("the conditional widget fits the login column and viewport", async ({ page }, info) => {
    const fixture = fixtures.get(page);
    await fixture.require();
    await expect(page.locator(`${host} iframe`)).toBeVisible();
    expect(await page.locator(host).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('login-captcha.png'), fullPage: true });
  });
}
