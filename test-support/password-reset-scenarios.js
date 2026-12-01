import { translations } from "../src/i18n/translations.js";

const proof = "a".repeat(43), newerProof = "b".repeat(43), password = "Changed-Secure_6Nz2!";

export function registerPasswordResetTests(test, expect) {
  const fixtures = new WeakMap();
  test.beforeEach(async ({ page }) => {
    const x = { posts: [], contexts: [], meReads: 0, unexpected: [], errors: [], urls: [], meStatus: 200, role: "analyst", response: { status: 200, json: { status: "completed" } }, contextResponse: { status: 200, json: { email: "recovered@example.com" } } };
    fixtures.set(page, x);
    await page.addInitScript(() => localStorage.setItem("elettra.usageNotice.dismissed.v1", "true"));
    for (const path of ["**/api/v1/**", "**/auth/**"]) await page.route(path, route => { x.unexpected.push(route.request().url()); return route.fulfill({ status: 500, json: { detail: "Missing test mock" } }); });
    await page.route("**/api/v1/version", route => route.fulfill({ json: { version: "test" } }));
    await page.route("**/api/v1/agency/agencies/agency-a", route => route.fulfill({ json: { id: "agency-a", agency_name: "Other agency" } }));
    await page.route("**/auth/me", async route => { x.meReads += 1; if (x.meWait) await x.meWait; return route.fulfill({ status: x.meStatus, json: x.meStatus === 200 ? { id: "other-user", role: x.role, email: "other@example.com", full_name: "Other user", company_id: x.role === "supervisor" ? null : "agency-a" } : { detail: "Unavailable" } }); });
    await page.route("**/auth/password-reset/confirm", async route => { x.posts.push({ body: route.request().postDataJSON(), authorization: route.request().headers().authorization }); if (x.wait) await x.wait; return route.fulfill(x.response); });
    await page.route("**/auth/password-reset/context", async route => { x.contexts.push({ body: route.request().postDataJSON(), authorization: route.request().headers().authorization }); if (x.contextWait) await x.contextWait; return route.fulfill(x.contextResponse); });
    page.on("pageerror", error => x.errors.push(error.message));
    page.on("request", request => x.urls.push(request.url()));
    x.open = async (token = proof) => { await page.goto(`./#reset-password?token=${token}`); await expect(page.locator('[data-form="reset-password"]')).toBeVisible(); await expect(page).toHaveURL(/#reset-password$/); };
    x.fill = async () => { await page.locator("#reset-password").fill(password); await page.locator("#reset-confirmation").fill(password); };
    x.send = async () => { await x.fill(); await page.locator('[data-form="reset-password"] [type="submit"]').click(); };
    x.storage = () => page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage }, history: history.state, name: window.name }));
  });
  test.afterEach(async ({ page }) => {
    const x = fixtures.get(page); expect(x.unexpected).toEqual([]); expect(x.errors).toEqual([]);
    expect(x.urls.every(url => !url.includes(proof) && !url.includes(newerProof) && !url.includes(password))).toBe(true);
    const state = await x.storage(); expect(state).not.toContain(proof); expect(state).not.toContain(newerProof); expect(state).not.toContain(password);
  });

  test("fragment is scrubbed before any fetch; recovery secrets use POST bodies only", async ({ page }) => {
    const x = fixtures.get(page);
    await page.addInitScript(() => { const original = window.fetch; window.firstFetchHash = null; window.fetch = (...args) => { window.firstFetchHash ??= location.hash; return original(...args); }; });
    await x.open(); expect(await page.evaluate(() => window.firstFetchHash)).toBe("#reset-password");
    expect(x.posts).toEqual([]); await x.send();
    await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.en["recovery.completed"]);
    expect(x.posts).toEqual([{ body: { token: proof, new_password: password, confirm_password: password, language: "en" }, authorization: undefined }]);
    await expect(page.locator('[data-form="reset-password"]')).toBeHidden();
  });
  test("verified recovery identity identifies the saved credential and survives password visibility toggles", async ({ page }) => {
    const x = fixtures.get(page);
    await page.addInitScript(() => localStorage.setItem("access_token", "different-account"));
    await x.open();
    const username = page.locator('#reset-username');
    await expect(username).toHaveValue('recovered@example.com');
    await expect(username).toHaveAttribute('autocomplete', 'username');
    await expect(username).toHaveAttribute('readonly', '');
    await expect(page.locator('#reset-password')).toHaveAttribute('autocomplete', 'new-password');
    await expect(page.locator('#reset-confirmation')).toHaveAttribute('autocomplete', 'new-password');
    await page.locator('[data-action="show-reset-password"]').click();
    await expect(username).toHaveAttribute('type', 'email');
    expect(x.contexts).toEqual([{ body: { token: proof }, authorization: undefined }]);
    expect(await x.storage()).not.toContain('recovered@example.com');
  });
  test("successful AJAX submission removes the populated form without resetting credentials first", async ({ page }) => {
    const x = fixtures.get(page); await x.open();
    await page.evaluate(() => {
      const form = document.querySelector('[data-form="reset-password"]');
      window.resetCount = 0;
      form.addEventListener('reset', () => { window.resetCount += 1; });
      new MutationObserver(records => {
        if (records.some(record => [...record.removedNodes].includes(form))) {
          window.removedCredentialForm = { username: form.elements.username.value, password: form.elements.new_password.value };
        }
      }).observe(form.parentNode, { childList: true });
    });
    await x.send();
    await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.en['recovery.completed']);
    await expect(page.locator('[data-form="reset-password"]')).toHaveCount(0);
    expect(await page.evaluate(() => window.resetCount)).toBe(0);
    expect(await page.evaluate(() => window.removedCredentialForm)).toEqual({ username: 'recovered@example.com', password });
  });
  test("language changes after success preserve the completion screen without recreating a reset form", async ({ page }) => {
    const x = fixtures.get(page); await x.open(); await x.send();
    await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.en['recovery.completed']);
    await page.locator('.language-select').selectOption('it');
    await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.it['recovery.completed']);
    await expect(page.locator('[data-form="reset-password"]')).toHaveCount(0);
    expect(x.contexts).toHaveLength(1); expect(x.posts).toHaveLength(1);
  });
  test("pending and failed confirmation retain enabled credential fields and the verified identity", async ({ page }) => {
    const x = fixtures.get(page); let release; x.wait = new Promise(resolve => { release = resolve; });
    x.response = { status: 503, json: { detail: { code: 'password_reset_unavailable' } } };
    await x.open(); await x.send();
    await expect(page.locator('.monitor-loading-popup')).toBeVisible();
    await expect(page.locator('#reset-password')).toBeEnabled();
    await expect(page.locator('#reset-password')).toHaveJSProperty('readOnly', true);
    await expect(page.locator('#reset-username')).toBeEnabled();
    release();
    await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.en['recovery.unavailable']);
    await expect(page.locator('#reset-password')).toHaveValue(password);
    await expect(page.locator('#reset-password')).toHaveJSProperty('readOnly', false);
    await expect(page.locator('#reset-username')).toHaveValue('recovered@example.com');
    await expect(page.locator('[data-form="reset-password"]')).toBeVisible();
  });
  for (const status of [400, 429, 503]) test(`identity lookup HTTP ${status} cannot expose an unverified account or submit a reset`, async ({ page }) => {
    const x = fixtures.get(page);
    x.contextResponse = { status, headers: { 'Retry-After': '1' }, json: { detail: { code: status === 400 ? 'password_reset_invalid' : 'password_reset_unavailable' } } };
    await page.goto(`./#reset-password?token=${proof}`);
    await expect(page.locator('[data-role="reset-feedback"]')).toBeVisible();
    await expect(page.locator('[data-form="reset-password"]')).toBeHidden();
    expect(x.posts).toEqual([]);
    if (status === 400) {
      await expect(page.locator('[data-action="retry-reset-context"]')).toBeHidden();
      await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.en['recovery.invalid']);
    } else {
      x.contextResponse = { status: 200, json: { email: 'verified@example.com' } };
      await expect(page.locator('[data-action="retry-reset-context"]')).toBeEnabled();
      await page.locator('[data-action="retry-reset-context"]').click();
      await expect(page.locator('#reset-username')).toHaveValue('verified@example.com');
    }
  });
  test("leaving during identity lookup cannot overwrite another recovery link", async ({ page }) => {
    const x = fixtures.get(page); let release; x.contextWait = new Promise(resolve => { release = resolve; });
    await page.goto(`./#reset-password?token=${proof}`);
    await expect.poll(() => x.contexts.length).toBe(1);
    await page.locator('[data-role="reset-return"]').click();
    await expect(page.locator('#login-email')).toBeVisible();
    release(); x.contextWait = null;
    await x.open(newerProof);
    expect(x.contexts.at(-1).body).toEqual({ token: newerProof });
    await expect(page.locator('#reset-username')).toHaveValue('recovered@example.com');
  });
  test("reload, Back and malformed links require reopening the email or a new link", async ({ page }) => {
    const x = fixtures.get(page); await x.open(); await page.reload();
    await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.en["recovery.invalid"]);
    await expect(page.locator('[data-form="reset-password"]')).toBeHidden();
    await page.goto("./#reset-password?token=private-invalid-canary");
    await expect(page).toHaveURL(/#reset-password$/);
    await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.en["recovery.invalid"]); expect(x.posts).toEqual([]);
  });
  test("mismatch, UTF-8 boundaries and server policy errors preserve a usable proof", async ({ page }) => {
    const x = fixtures.get(page); await x.open(); await x.fill();
    await page.locator("#reset-confirmation").fill("Different-Secure_8Qz!");
    await page.locator('[data-form="reset-password"] [type="submit"]').click();
    await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.en["recovery.mismatch"]); expect(x.posts).toEqual([]);
    for (const name of ["#reset-password", "#reset-confirmation"]) await page.locator(name).fill("Äz9Q".repeat(15));
    await page.locator('[data-form="reset-password"] [type="submit"]').click();
    await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.en["recovery.too_long"]); expect(x.posts).toEqual([]);
    x.response = { status: 422, json: { detail: { code: "password_reset_validation", reason: "password_policy", message: "private-error-canary" } } };
    await x.send(); await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.en["recovery.password_policy"]);
    x.response = { status: 200, json: { status: "completed" } }; await x.send();
    await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.en["recovery.completed"]);
  });
  for (const status of [400, 429, 503]) test(`reset HTTP ${status} has localized safe feedback`, async ({ page }) => {
    const x = fixtures.get(page); x.response = { status, headers: { "Retry-After": "1" }, json: { detail: { code: status === 400 ? "password_reset_invalid" : "password_reset_unavailable", message: "private-error-canary" } } };
    await x.open(); await x.send();
    await expect(page.locator('[data-role="reset-feedback"]')).not.toContainText("private-error-canary");
    await expect(page.locator('[data-role="reset-feedback"]')).toBeVisible();
    if (status === 400) await expect(page.locator('[data-form="reset-password"]')).toBeHidden();
    else await expect(page.locator('[data-form="reset-password"]')).toBeVisible();
  });
  for (const status of [200, 401, 503]) test(`initial session HTTP ${status} cannot block the public reset route`, async ({ page }) => {
    const x = fixtures.get(page); x.meStatus = status;
    await page.addInitScript(() => localStorage.setItem("access_token", "existing-credential"));
    await x.open(); await x.send();
    await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.en["recovery.completed"]);
    expect(await page.evaluate(() => localStorage.getItem("access_token"))).toBe(status === 401 ? null : "existing-credential");
  });
  test("a stalled profile cannot delay recovery or discard edited password fields", async ({ page }) => {
    const x = fixtures.get(page); let release; x.meWait = new Promise(resolve => { release = resolve; });
    await page.addInitScript(() => localStorage.setItem('access_token', 'existing-credential'));
    await page.goto(`./#reset-password?token=${proof}`, { waitUntil: 'commit' });
    // Wait for application startup, not the deliberately stalled profile/load.
    await expect(page).toHaveURL(/#reset-password$/, { timeout: 15000 });
    await expect(page.locator('[data-form="reset-password"]')).toBeVisible();
    await expect.poll(() => x.meReads).toBeGreaterThan(0);
    await x.fill(); release();
    await expect(page.locator('#reset-password')).toHaveValue(password); expect(x.posts).toEqual([]);
  });
  test("successful confirmation after a quota retry survives later timer ticks", async ({ page }) => {
    const x = fixtures.get(page);
    await page.clock.install({ time: new Date('2026-12-01T12:00:00Z') });
    await x.open(); await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    x.response = { status: 429, headers: { 'Retry-After': '1' }, json: { detail: { code: 'password_reset_unavailable' } } };
    await x.send(); await expect(page.locator('[data-role="reset-feedback"]')).toContainText('1');
    await page.clock.setSystemTime(await page.evaluate(() => Date.now() + 1100));
    await page.locator('.language-select').selectOption('it');
    x.response = { status: 200, json: { status: 'completed' } };
    await x.send();
    await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.it['recovery.completed']);
    await page.clock.runFor(1100);
    await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.it['recovery.completed']);
  });
  test("supervisor's unrelated account survives recovery and revoked own session is cleared", async ({ page }) => {
    const x = fixtures.get(page); x.role = "supervisor";
    await page.addInitScript(() => localStorage.setItem("access_token", "existing-credential"));
    await x.open(); await x.send();
    await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.en["recovery.completed"]);
    expect(await page.evaluate(() => localStorage.getItem("access_token"))).toBe("existing-credential");
    await x.open(); x.meStatus = 401; await x.send();
    await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.en["recovery.completed"]);
    expect(await page.evaluate(() => localStorage.getItem("access_token"))).toBeNull();
  });
  test("a newer login wins a pending revalidation and never loses its credential", async ({ page }) => {
    const x = fixtures.get(page); await page.addInitScript(() => localStorage.setItem("access_token", "old-credential"));
    await x.open(); let release; x.meWait = new Promise(resolve => { release = resolve; }); x.meStatus = 401;
    await x.send(); await expect.poll(() => x.posts.length).toBe(1);
    await page.evaluate(() => localStorage.setItem("access_token", "newer-credential")); release();
    await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.en["recovery.completed"]);
    expect(await page.evaluate(() => localStorage.getItem("access_token"))).toBe("newer-credential");
  });
  test("newly opened email replaces the proof and language changes preserve the form", async ({ page }) => {
    const x = fixtures.get(page); await x.open(); await x.fill();
    await page.locator('.language-select').selectOption("it"); await expect(page.locator("#reset-password")).toHaveValue(password);
    await page.evaluate(() => window.addEventListener('popstate', () => { window.laterObserverHash = location.hash; }, { capture: true }));
    await page.evaluate(token => { location.hash = `reset-password?token=${token}`; }, newerProof);
    await expect(page).toHaveURL(/#reset-password$/); await expect(page.locator("#reset-password")).toHaveValue("");
    expect(await page.evaluate(() => window.laterObserverHash)).toBe('#reset-password');
    await x.send(); await expect(page.locator('[data-role="reset-feedback"]')).toHaveText(translations.it["recovery.completed"]);
    expect(x.posts[0].body.token).toBe(newerProof); expect(x.posts[0].body.language).toBe("it");
  });
  test("pending confirmation uses shared popup and leaving does not permit a late redirect", async ({ page }) => {
    const x = fixtures.get(page); let release; x.wait = new Promise(resolve => { release = resolve; });
    await x.open(); await x.send(); await expect(page.locator('.monitor-loading-popup')).toBeVisible();
    await page.locator('[data-form="reset-password"]').evaluate(form => form.requestSubmit()); expect(x.posts).toHaveLength(1);
    await page.locator('[data-role="reset-return"]').click(); await expect(page).toHaveURL(/#login$/); release();
    await expect(page.locator('.login-form')).toBeVisible(); await expect(page.locator('.monitor-loading-popup')).toHaveCount(0);
  });
}
