import { expect, test } from "@playwright/test";

const scriptUrl = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const mockScript = `
window.captchaInstances = [];
window.captchaRemovals = [];
window.turnstile = {
  render(container, options) {
    const id = String(window.captchaInstances.length);
    window.captchaInstances.push({ id, container, options });
    if (window.failCaptchaRender) throw new Error("render failed");
    const iframe = document.createElement("iframe");
    iframe.title = "Security verification";
    iframe.style.width = options.size === "compact" ? "150px" : "300px";
    iframe.style.height = "65px";
    container.append(iframe);
    if (window.synchronousCaptchaToken) options.callback(window.synchronousCaptchaToken);
    return id;
  },
  reset() {},
  remove(id) {
    window.captchaRemovals.push(id);
    window.captchaInstances.find(instance => instance.id === id)?.container.replaceChildren();
  }
};`;

test.beforeEach(async ({ page }) => {
  await page.route("**/__turnstile_test__", (route) => route.fulfill({
    contentType: "text/html",
    body: '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="host"></div></body></html>',
  }));
  await page.route("**/runtime-config.json", (route) => route.fulfill({ json: {
    TURNSTILE_MODE: "local", TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
  } }));
  await page.route(scriptUrl, (route) => route.fulfill({ contentType: "application/javascript", body: mockScript }));
  await page.goto("./__turnstile_test__");
  await page.evaluate(async () => {
    window.captchaModule = await import("/elettra/src/utils/turnstile-widget.js");
    window.changes = [];
    window.widget = window.captchaModule.createTurnstileWidget(document.querySelector("#host"), {
      action: "register", onChange: value => window.changes.push(value),
    });
  });
});

test("two concurrent widgets share one script and one public configuration request", async ({ page }) => {
  const scriptRequests = [];
  const configRequests = [];
  page.on("request", (request) => {
    if (request.url() === scriptUrl) scriptRequests.push(request.url());
    if (request.url().endsWith("/runtime-config.json")) configRequests.push(request.url());
  });
  await page.evaluate(async () => {
    const second = document.createElement("div");
    document.body.append(second);
    window.secondWidget = window.captchaModule.createTurnstileWidget(second, { action: "login" });
    await Promise.all([window.widget.mount(), window.widget.mount(), window.secondWidget.mount()]);
  });
  expect(scriptRequests).toHaveLength(1);
  expect(configRequests).toHaveLength(1);
  expect(await page.evaluate(() => window.captchaInstances.map(({ options }) => ({
    sitekey: options.sitekey, action: options.action, responseField: options["response-field"],
  })))).toEqual([
    { sitekey: "1x00000000000000000000AA", action: "register", responseField: false },
    { sitekey: "1x00000000000000000000AA", action: "login", responseField: false },
  ]);
  await expect(page.locator('[data-role="captcha"]')).toHaveCount(2);
  await expect(page.locator('input[name="cf-turnstile-response"]')).toHaveCount(0);
});

test("success and expiry update the token and accessible feedback", async ({ page }) => {
  await page.evaluate(() => window.widget.mount());
  const status = page.locator('[data-role="captcha-status"]');
  await expect(status).toHaveAttribute("aria-live", "polite");
  await page.evaluate(() => window.captchaInstances[0].options.callback("verified-token"));
  await expect(status).toHaveText("Security verification completed.");
  expect(await page.evaluate(() => window.widget.getToken())).toBe("verified-token");
  await page.evaluate(() => window.captchaInstances[0].options["expired-callback"]());
  expect(await page.evaluate(() => window.widget.getToken())).toBeNull();
  await expect(page.locator('[data-role="captcha"]')).toHaveAttribute("data-state", "expired");
  await expect(page.getByRole("button", { name: "Retry verification" })).toBeVisible();
});

for (const callback of ["error-callback", "timeout-callback", "unsupported-callback"]) {
  test(`${callback} invalidates a previously valid token`, async ({ page }) => {
    await page.evaluate(() => window.widget.mount());
    await page.evaluate((callback) => {
      window.captchaInstances[0].options.callback("verified-token");
      window.captchaInstances[0].options[callback]();
    }, callback);
    expect(await page.evaluate(() => window.widget.getToken())).toBeNull();
    await expect(page.getByRole("button", { name: "Retry verification" })).toBeVisible();
    await page.getByRole("button", { name: "Retry verification" }).click();
    await expect.poll(() => page.evaluate(() => window.captchaInstances.length)).toBe(2);
    await page.evaluate(() => window.captchaInstances[0].options.callback("late-old-token"));
    expect(await page.evaluate(() => window.widget.getToken())).toBeNull();
    await page.evaluate(() => window.captchaInstances[1].options.callback("fresh-token"));
    expect(await page.evaluate(() => window.widget.getToken())).toBe("fresh-token");
  });
}

test("reset clears the token and ignores callbacks from the previous instance", async ({ page }) => {
  await page.evaluate(async () => {
    await window.widget.mount();
    window.captchaInstances[0].options.callback("old-token");
    const reset = window.widget.reset();
    if (window.widget.getToken() !== null) throw new Error("Token was not cleared immediately");
    await reset;
    window.captchaInstances[0].options.callback("late-token");
  });
  expect(await page.evaluate(() => window.widget.getToken())).toBeNull();
  expect(await page.evaluate(() => window.captchaRemovals)).toEqual(["0"]);
  expect(await page.evaluate(() => window.captchaInstances.length)).toBe(2);
});

test("destroy removes the widget and ignores subsequent callbacks and language changes", async ({ page }) => {
  await page.evaluate(async () => {
    await window.widget.mount();
    window.captchaInstances[0].options.callback("old-token");
    window.widget.destroy();
    window.widget.destroy();
    window.captchaInstances[0].options.callback("late-token");
    document.dispatchEvent(new CustomEvent("i18n:change"));
    await window.widget.reset();
  });
  await expect(page.locator('[data-role="captcha"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.widget.getToken())).toBeNull();
  expect(await page.evaluate(() => window.widget.getState())).toBe("destroyed");
  expect(await page.evaluate(() => window.captchaRemovals)).toEqual(["0"]);
  expect(await page.evaluate(() => window.captchaInstances.length)).toBe(1);
});

test("destroy during script loading prevents rendering after the script arrives", async ({ page }) => {
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  await page.route(scriptUrl, async (route) => {
    await waiting;
    await route.fulfill({ contentType: "application/javascript", body: mockScript });
  });
  const requested = page.waitForRequest(scriptUrl);
  await page.evaluate(() => { window.pendingMount = window.widget.mount(); });
  await requested;
  await page.evaluate(() => window.widget.destroy());
  release();
  expect(await page.evaluate(() => window.pendingMount)).toBe(false);
  expect(await page.evaluate(() => window.captchaInstances.length)).toBe(0);
});

test("blocked script displays a recoverable failure and can be retried", async ({ page }) => {
  let attempts = 0;
  await page.route(scriptUrl, (route) => ++attempts === 1
    ? route.abort("failed")
    : route.fulfill({ contentType: "application/javascript", body: mockScript }));
  expect(await page.evaluate(() => window.widget.mount())).toBe(false);
  await expect(page.locator('[data-role="captcha-status"]')).toHaveText(
    "Security verification is unavailable. Please try again.",
  );
  await page.getByRole("button", { name: "Retry verification" }).click();
  await expect(page.locator('[data-role="captcha"]')).toHaveAttribute("data-state", "verifying");
  expect(attempts).toBe(2);
  await expect(page.locator('script[data-role="turnstile-script"]')).toHaveCount(1);
});

test("invalid deployed configuration does not load a CAPTCHA script", async ({ page }) => {
  let requests = 0;
  page.on("request", request => { if (request.url() === scriptUrl) ++requests; });
  await page.route("**/runtime-config.json", (route) => route.fulfill({ json: {
    TURNSTILE_MODE: "production", TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
  } }));
  expect(await page.evaluate(() => window.widget.mount())).toBe(false);
  expect(requests).toBe(0);
  await expect(page.locator('[data-role="captcha"]')).toHaveAttribute("data-state", "unavailable");
});

test("language changes rebuild the challenge and translate status and retry controls", async ({ page }) => {
  await page.evaluate(() => window.widget.mount());
  for (const [index, language, label] of [
    [1, "it", "Ripeti la verifica"], [2, "de", "Prüfung wiederholen"],
    [3, "fr", "Réessayer la vérification"], [4, "en", "Retry verification"],
  ]) {
    await page.evaluate(async (language) => {
      window.captchaInstances.at(-1).options.callback("previous-language-token");
      const { setLanguage } = await import("/elettra/src/i18n/index.js");
      setLanguage(language);
    }, language);
    await expect.poll(() => page.evaluate(() => window.captchaInstances.length)).toBe(index + 1);
    expect(await page.evaluate(() => window.widget.getToken())).toBeNull();
    expect(await page.evaluate(() => window.captchaInstances.at(-1).options.language)).toBe(language);
    await page.evaluate(() => window.captchaInstances.at(-1).options["error-callback"]());
    await expect(page.getByRole("button", { name: label })).toBeVisible();
  }
});

test("a narrow container uses the compact widget without horizontal overflow", async ({ page }) => {
  await page.evaluate(async () => {
    document.querySelector("#host").style.width = "260px";
    await window.widget.mount();
  });
  expect(await page.evaluate(() => window.captchaInstances[0].options.size)).toBe("compact");
  expect(await page.locator("#host").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("render failure clears the slot and ignores late callbacks before a successful retry", async ({ page }) => {
  await page.evaluate(() => { window.failCaptchaRender = true; });
  expect(await page.evaluate(() => window.widget.mount())).toBe(false);
  await page.evaluate(() => {
    window.captchaInstances[0].options.callback("late-token");
    window.failCaptchaRender = false;
  });
  expect(await page.evaluate(() => window.widget.getToken())).toBeNull();
  await page.getByRole("button", { name: "Retry verification" }).click();
  await expect.poll(() => page.evaluate(() => window.captchaInstances.length)).toBe(2);
});

test("synchronous success during render remains verified", async ({ page }) => {
  await page.evaluate(() => { window.synchronousCaptchaToken = "immediate-token"; });
  expect(await page.evaluate(() => window.widget.mount())).toBe(true);
  expect(await page.evaluate(() => window.widget.getState())).toBe("verified");
  expect(await page.evaluate(() => window.widget.getToken())).toBe("immediate-token");
});

test("synchronous configuration failures can be retried", async ({ page }) => {
  await page.evaluate(async () => {
    window.widget.destroy();
    let attempts = 0;
    window.widget = window.captchaModule.createTurnstileWidget(document.querySelector("#host"), {
      action: "login",
      configLoader() {
        if (++attempts === 1) throw new Error("configuration unavailable");
        return { mode: "local", siteKey: "1x00000000000000000000AA" };
      },
    });
  });
  expect(await page.evaluate(() => window.widget.mount())).toBe(false);
  expect(await page.evaluate(() => window.widget.mount())).toBe(true);
  expect(await page.evaluate(() => window.captchaInstances.length)).toBe(1);
});

for (const token of ["", " ", 42, "x".repeat(2049)]) {
  test(`invalid callback token (${typeof token}, length ${String(token).length}) cannot verify`, async ({ page }) => {
    await page.evaluate(() => window.widget.mount());
    await page.evaluate(token => window.captchaInstances[0].options.callback(token), token);
    expect(await page.evaluate(() => window.widget.getToken())).toBeNull();
    await expect(page.locator('[data-role="captcha"]')).toHaveAttribute("data-state", "error");
  });
}

test("destroying from an onChange handler prevents subsequent render", async ({ page }) => {
  await page.evaluate(async () => {
    window.widget.destroy();
    window.widget = window.captchaModule.createTurnstileWidget(document.querySelector("#host"), {
      action: "login", onChange({ state }) {
        if (state === "verifying") window.widget.destroy();
      },
    });
    await window.widget.mount();
  });
  expect(await page.evaluate(() => window.captchaInstances.length)).toBe(0);
  await expect(page.locator('[data-role="captcha"]')).toHaveCount(0);
});

test("destroying from a synchronous success callback releases the returned widget ID", async ({ page }) => {
  await page.evaluate(async () => {
    window.widget.destroy();
    window.synchronousCaptchaToken = "immediate-token";
    window.widget = window.captchaModule.createTurnstileWidget(document.querySelector("#host"), {
      action: "register", onChange({ state }) {
        if (state === "verified") window.widget.destroy();
      },
    });
    await window.widget.mount();
  });
  expect(await page.evaluate(() => window.captchaRemovals)).toEqual(["0"]);
  expect(await page.evaluate(() => window.widget.getToken())).toBeNull();
  await expect(page.locator('[data-role="captcha"]')).toHaveCount(0);
});
