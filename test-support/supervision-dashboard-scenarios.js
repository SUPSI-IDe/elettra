import { supervisionResponse, supervisionUsers, supervisionEvents, AGENCY_A, AGENCY_B, userId } from './supervision-fixture.js';
import { translations } from '../src/i18n/translations.js';
export function registerDashboardTests(test, expect) {
  test.use({ timezoneId: 'Europe/Rome' });
  const fixtures = new WeakMap();
  const panel = page => page.locator('[data-monitor="panel"]');
  const output = page => page.locator('[data-monitor="output"]');
  const rows = page => output(page).locator('tbody tr');
  const open = async (page, tab) => {
    await page.locator(`[data-monitor-tab="${tab}"]`).click();
    await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
  };
  test.beforeEach(async ({ page, context }) => {
    const state = { requests: [], unexpected: [], errors: [], role: 'supervisor', statuses: {}, overrides: {}, gates: {} };
    fixtures.set(page, state);
    context.on('page', tab => tab.on('pageerror', error => state.errors.push(error.message)));
    page.on('pageerror', error => state.errors.push(error.message));
    await context.addInitScript(() => {
      localStorage.setItem('access_token', 'dashboard-test');
      localStorage.setItem('elettra_lang', 'en');
      localStorage.setItem('elettra.usageNotice.dismissed.v1', 'true');
    });
    await context.route('**/auth/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/auth/me') return route.fulfill({ json: { id: userId(1), role: state.role, full_name: 'Dashboard supervisor', email: 'supervisor@example.invalid' } });
      if (path === '/auth/logout') return route.fulfill({ json: { message: 'Closed' } });
      state.unexpected.push(path); return route.fulfill({ status: 500 });
    });
    await context.route('**/api/v1/**', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.pathname === '/api/v1/version') return route.fulfill({ json: { version: 'dashboard-test' } });
      const section = url.pathname.replace('/api/v1/supervision/', '');
      const allowed = { overview: ['from', 'to', 'agency_id'], users: ['q', 'agency_id', 'skip', 'limit'], agencies: ['q', 'skip', 'limit'], sessions: ['from', 'to', 'agency_id', 'user_id', 'status', 'skip', 'limit'], events: ['from', 'to', 'agency_id', 'actor_user_id', 'user_id', 'category', 'action', 'skip', 'limit'] };
      if (request.method() !== 'GET' || !allowed[section] || [...url.searchParams.keys()].some(key => !allowed[section].includes(key))) {
        state.unexpected.push(`${request.method()} ${url.pathname}${url.search}`); return route.fulfill({ status: 500 });
      }
      state.requests.push({ section, params: Object.fromEntries(url.searchParams), authorization: request.headers().authorization });
      const payload = supervisionResponse(section, url.searchParams, state.overrides), status = state.statuses[section] ?? 200;
      state.transform?.(section, payload);
      if (state.gates[section]) await state.gates[section];
      await route.fulfill({ status, json: status === 200 ? payload : { detail: { code: 'supervision_unavailable', message: 'PRIVATE-ERROR-CANARY' } } }).catch(() => {});
    });
    state.start = async () => { await page.goto('./#supervision'); await expect(panel(page)).toHaveAttribute('aria-busy', 'false'); };
    state.last = section => state.requests.filter(row => row.section === section).at(-1);
  });
  test.afterEach(async ({ page }) => {
    const state = fixtures.get(page);
    expect(state.unexpected).toEqual([]); expect(state.errors).toEqual([]);
    expect(state.requests.every(row => row.authorization === 'Bearer dashboard-test')).toBe(true);
  });
  test('overview keeps distinct presence, logical submissions, physical runs and coverage separate', async ({ page }, testInfo) => {
    const state = fixtures.get(page); await state.start();
    for (const [metric, expected] of Object.entries({ active: '2', logins: '8', submissions: '3', security: '≥ 9', predictions: '5', optimizations: '2' })) await expect(page.locator(`[data-metric="${metric}"] strong`)).toHaveText(expected);
    await expect(output(page)).toContainText(translations.en['monitor.unknown_agency']);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      if (width <= 1080) await expect(page.locator('#primary-nav')).not.toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
      await page.screenshot({ path: testInfo.outputPath(`overview-${width}.png`), fullPage: true });
    }
    await expect(page.locator('[data-monitor="coverage"]')).toContainText('An empty list does not prove');
    await expect(page.locator('[data-monitor="coverage"]')).toContainText('lower bound');
    await page.locator('.monitor-coverage summary').click();
    await expect(page.locator('.monitor-coverage')).toContainText('Current saved records only');
    expect(state.requests.map(row => row.section)).toEqual(['overview']);
  });
  test('user directory pages and searches on the server, then filters sessions and actor/owner activity', async ({ page }) => {
    const state = fixtures.get(page); await state.start(); await open(page, 'users');
    await expect(rows(page)).toHaveCount(20);
    await page.locator('[data-role="pagination-next"]').click(); await expect(rows(page)).toHaveCount(5);
    expect(state.last('users').params.skip).toBe('20');
    await page.locator('[data-role="pagination-page-size"]').selectOption('100'); await expect(rows(page)).toHaveCount(25);
    expect(state.last('users').params.skip).toBe('0');
    await page.locator('[data-monitor="list-filters"] [name="q"]').fill('%_');
    await page.locator('[data-monitor="list-filters"] button').click(); await expect(rows(page)).toHaveCount(1);
    expect(state.last('users').params.q).toBe('%_');
    await page.locator('[data-monitor="list-filters"] [name="q"]').fill('Alice'); await page.locator('[data-monitor="list-filters"] button').click();
    await expect(rows(page)).toHaveCount(1);
    await rows(page).getByRole('button', { name: 'Sessions', exact: true }).click();
    await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    expect(state.last('sessions').params.user_id).toBe(userId(1));
    await page.locator('[name="status"]').selectOption('revoked'); await page.locator('[data-monitor="list-filters"] button').click();
    await expect(panel(page)).toHaveAttribute('aria-busy', 'false'); expect(state.last('sessions').params.status).toBe('revoked');
    await open(page, 'events'); expect(state.last('events').params.actor_user_id).toBe(userId(1));
    await page.locator('[name="identity_scope"]').selectOption('owner'); await page.locator('[name="category"]').selectOption('activity');
    await page.locator('[name="action"]').selectOption('simulation.submitted'); await page.locator('[data-monitor="list-filters"] button').click();
    await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    expect(state.last('events').params).toMatchObject({ user_id: userId(1), category: 'activity', action: 'simulation.submitted' });
    expect(state.last('events').params.actor_user_id).toBeUndefined();
    await page.locator('[data-monitor="clear-user"]').click(); await expect(rows(page)).toHaveCount(16);
  });
  test('agency selection reaches later pages and applies UTC periods only to applicable surfaces', async ({ page }) => {
    const state = fixtures.get(page); await state.start();
    await page.locator('[data-monitor="choose-agency"]').click(); await expect(rows(page)).toHaveCount(20);
    await page.locator('[data-role="pagination-page-size"]').selectOption('100'); await expect(rows(page)).toHaveCount(100);
    await page.locator('[data-role="pagination-next"]').click(); await expect(rows(page)).toHaveCount(25);
    await rows(page).filter({ hasText: 'Agency Beta' }).getByRole('button').click(); await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    expect(state.last('overview').params.agency_id).toBe(AGENCY_B);
    await page.locator('[name="from"]').fill('2026-11-28T10:00'); await page.locator('[name="to"]').fill('2026-11-29T10:00');
    await page.locator('[data-monitor="filters"] button[type="submit"]').click(); await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    expect(state.last('overview').params).toMatchObject({ from: '2026-11-28T09:00:00.000Z', to: '2026-11-29T09:00:00.000Z' });
    await open(page, 'users'); expect(state.last('users').params.from).toBeUndefined(); expect(state.last('users').params.agency_id).toBe(AGENCY_B);
    await open(page, 'events'); expect(state.last('events').params.from).toBe('2026-11-28T09:00:00.000Z');
    await open(page, 'agencies'); expect(state.last('agencies').params.agency_id).toBeUndefined(); expect(state.last('agencies').params.from).toBeUndefined();
    const before = state.requests.length;
    await page.locator('[name="to"]').fill('2026-11-27T10:00'); await page.locator('[data-monitor="filters"] button[type="submit"]').click();
    await expect(page.locator('[data-monitor="invalid"]')).toBeVisible(); expect(state.requests.length).toBe(before);
    await page.locator('[data-monitor="reset"]').click(); await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('[data-monitor="agency-label"]')).toHaveText('All agencies');
  });
  test('temporary errors and invalid filters clear old data and offer a translated retry', async ({ page }) => {
    const state = fixtures.get(page); await state.start(); state.statuses.overview = 503;
    await page.locator('[data-monitor="filters"] button[type="submit"]').click();
    await expect(output(page).getByRole('alert')).toBeVisible(); await expect(page.locator('[data-metric]')).toHaveCount(0);
    await page.locator('.language-select').selectOption('it'); await expect(output(page)).toContainText('Non è stato possibile');
    expect(await page.locator('body').innerText()).not.toContain('PRIVATE-ERROR-CANARY');
    state.statuses.overview = 200; await output(page).getByRole('button').click(); await expect(page.locator('[data-metric="active"] strong')).toHaveText('2');
    state.statuses.users = 422; await open(page, 'users'); await expect(output(page)).toContainText('I filtri sono stati rifiutati');
    state.statuses.users = 200; await output(page).getByRole('button').click(); await expect(rows(page)).toHaveCount(20);
  });
  test('empty retained history remains distinct from proven absence of activity', async ({ page }) => {
    const state = fixtures.get(page); state.overrides.events = [];
    await state.start(); await open(page, 'events');
    await expect(output(page)).toContainText('No matching records in the available data');
    await expect(page.locator('[data-monitor="coverage"]')).toContainText('An empty list does not prove');
    await expect(page.locator('[data-role="pagination-next"]')).toBeDisabled();
  });
  test('malformed successful responses are unavailable and never become zero metrics', async ({ page }) => {
    const state = fixtures.get(page);
    state.transform = (section, payload) => { if (section === 'overview') delete payload.prediction_runs; };
    await state.start(); await expect(output(page).getByRole('alert')).toBeVisible();
    await expect(page.locator('[data-metric]')).toHaveCount(0);
    state.transform = null; await output(page).getByRole('button').click();
    await expect(page.locator('[data-metric="predictions"] strong')).toHaveText('5');
  });
  for (const status of [401, 403]) test(`HTTP ${status} removes private consultation data with the correct session behavior`, async ({ page }) => {
    const state = fixtures.get(page); await state.start(); await open(page, 'users'); await expect(rows(page)).toHaveCount(20);
    state.statuses.events = status; await page.locator('[data-monitor-tab="events"]').click();
    if (status === 401) { await expect(page.locator('.login-page')).toBeVisible(); expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBeNull(); }
    else { await expect(page.locator('[data-monitor="denied"]')).toBeVisible(); await expect(page.locator('.monitor-workspace')).toBeEmpty(); expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBe('dashboard-test');
      await page.locator('.language-select').selectOption('fr'); await expect(page.locator('[data-monitor="denied"]')).toContainText(translations.fr['monitor.forbidden']); }
    expect(await page.locator('body').innerText()).not.toContain('Alice Alpha');
  });
  test('a late response cannot replace a newer filter result or a different page', async ({ page }) => {
    const state = fixtures.get(page); await state.start();
    let release; state.gates.users = new Promise(resolve => { release = resolve; });
    await page.locator('[data-monitor-tab="users"]').click(); await expect.poll(() => state.requests.filter(row => row.section === 'users').length).toBe(1);
    state.gates.users = null;
    await page.locator('[data-monitor="list-filters"] [name="q"]').fill('Alice'); await page.locator('[data-monitor="list-filters"] button').click(); await expect(rows(page)).toHaveCount(1);
    release(); await expect(rows(page)).toHaveCount(1);
    let finish; state.gates.events = new Promise(resolve => { finish = resolve; });
    await page.locator('[data-monitor-tab="events"]').click(); await expect.poll(() => state.requests.some(row => row.section === 'events')).toBe(true);
    await page.locator('.footer-about-link').click(); await expect(page).toHaveURL(/#about$/); finish();
    await expect(page.locator('.supervision-page')).toHaveCount(0);
  });
  test('identities and deleted-resource references remain inert text and inspection data is not persisted', async ({ page }) => {
    const state = fixtures.get(page);
    state.overrides.users = [{ ...supervisionUsers()[0], full_name: '<img src=x onerror="window.monitorXss=true">', email: 'private-canary@example.invalid' }];
    state.overrides.events = [{ ...supervisionEvents()[1], resource_type: '<svg onload="window.monitorXss=true">', metadata: { never_render: 'PRIVATE-METADATA-CANARY' } }];
    await state.start(); await open(page, 'users'); await expect(rows(page)).toContainText('<img');
    await open(page, 'events'); await expect(rows(page)).toContainText('<svg');
    await expect(output(page).locator('img,svg,script')).toHaveCount(0);
    expect(await page.evaluate(() => window.monitorXss)).toBeUndefined();
    expect(await page.locator('body').innerText()).not.toContain('PRIVATE-METADATA-CANARY');
    const stored = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
    expect(stored).not.toContain('private-canary'); expect(stored).not.toContain('55555555');
  });
  for (const lang of ['en', 'it', 'fr', 'de']) test(`language ${lang} preserves filters, drafts and pagination and fits narrow screens`, async ({ page }, testInfo) => {
    const state = fixtures.get(page); await state.start(); await open(page, 'users');
    await page.locator('[data-role="pagination-next"]').click(); await expect(rows(page)).toHaveCount(5);
    await page.locator('[name="from"]').fill('2026-11-28T10:00');
    await page.locator('[data-monitor="list-filters"] [name="q"]').fill('unapplied draft');
    const before = state.requests.length;
    await page.locator('.language-select').selectOption(lang);
    await expect(panel(page).locator('h2')).toHaveText(translations[lang]['monitor.users']);
    expect(await page.locator('.supervision-page').innerText()).not.toContain('monitor.');
    await expect(page.locator('[data-monitor="list-filters"] [name="q"]')).toHaveValue('unapplied draft');
    await expect(page.locator('[name="from"]')).toHaveValue('2026-11-28T10:00');
    await expect(rows(page)).toHaveCount(5); expect(state.requests.length).toBe(before);
    await expect(page.locator('[data-role="pagination-next"]')).toHaveText(translations[lang]['pagination.next']);
    for (const width of [1440, 820, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    }
    await page.screenshot({ path: testInfo.outputPath(`monitor-${lang}.png`), fullPage: true });
  });
  test('ordinary accounts do not request supervision data', async ({ page }) => {
    const state = fixtures.get(page); state.role = 'analyst'; await page.goto('./#supervision');
    await expect(page.locator('.home-page')).toBeVisible(); expect(state.requests).toEqual([]);
  });
}
