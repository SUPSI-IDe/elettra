import { clickSupervisionSection, watchSupervisionNetwork } from './supervision-navigation.js';
import { supervisionResponse, supervisionUsers, supervisionEvents, supervisionSessions, AGENCY_A, AGENCY_B, userId } from './supervision-fixture.js';
import { translations } from '../src/i18n/translations.js';
export function registerDashboardTests(test, expect) {
  test.use({ timezoneId: 'Europe/Rome' });
  const fixtures = new WeakMap();
  const panel = page => page.locator('[data-monitor="panel"]');
  const output = page => page.locator('[data-monitor="output"]');
  const rows = page => output(page).locator('tbody tr');
  const open = async (page, tab) => {
    await clickSupervisionSection(page, tab);
    await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
  };
  test.beforeEach(async ({ page, context }) => {
    const state = { requests: [], unexpected: [], errors: [], role: 'supervisor', statuses: {}, overrides: {}, gates: {} };
    fixtures.set(page, state);
    context.on('page', tab => tab.on('pageerror', error => state.errors.push(error.message)));
    page.on('pageerror', error => state.errors.push(error.message)); watchSupervisionNetwork(page, state.errors);
    await context.addInitScript(() => {
      localStorage.setItem('access_token', 'dashboard-test');
      localStorage.setItem('elettra_lang', 'en');
      localStorage.setItem('elettra.usageNotice.dismissed.v1', 'true');
    });
    await context.route('**/auth/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/auth/me') return route.fulfill({ json: { id: userId(1), role: state.role, company_id: state.role === 'supervisor' ? null : 'test-agency', full_name: 'Dashboard supervisor', email: 'supervisor@example.invalid' } });
      if (path === '/auth/logout') return route.fulfill({ json: { message: 'Closed' } });
      state.unexpected.push(path); return route.fulfill({ status: 500 });
    });
    await context.route('**/api/v1/**', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.pathname === '/api/v1/version') return route.fulfill({ json: { version: 'dashboard-test' } });
      if (url.pathname === '/api/v1/agency/agencies/test-agency') return route.fulfill({ json: { id: 'test-agency', agency_name: 'Test agency' } });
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
  test('loading uses the standard translated popup for initial reads, filters and pagination', async ({ page }, testInfo) => {
    const state = fixtures.get(page), popup = page.locator('.monitor-loading-popup');
    let release;
    state.gates.overview = new Promise(resolve => { release = resolve; });
    await page.goto('./#supervision');
    await expect(popup).toBeVisible();
    await expect(popup).toHaveAttribute('role', 'status');
    await expect(panel(page)).toHaveAttribute('aria-busy', 'true');
    for (const lang of ['it', 'fr', 'de', 'en']) {
      await page.locator('.language-select').selectOption(lang);
      await expect(popup.locator('h3')).toHaveText(translations[lang]['common.loading_data']);
      await expect(popup.locator('p')).toHaveText(translations[lang]['common.loading_in_progress']);
      await expect(output(page).locator(':scope > p')).toHaveCount(0);
    }
    expect(state.requests).toHaveLength(1);
    const bounds = await popup.boundingBox(), viewport = page.viewportSize();
    expect(bounds.y).toBeGreaterThanOrEqual(0); expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
    await expect(popup.locator('.monitor-loading-popup__spinner')).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('supervision-loading.png'), fullPage: true });
    release();
    await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    await expect(popup).toHaveCount(0);
    await open(page, 'users');
    state.gates.users = new Promise(resolve => { release = resolve; });
    await page.locator('[data-monitor="list-filters"] button').click();
    await expect(popup).toBeVisible(); await expect(rows(page)).toHaveCount(0);
    release(); await expect(rows(page)).toHaveCount(20); await expect(popup).toHaveCount(0);
    state.gates.users = new Promise(resolve => { release = resolve; });
    await page.locator('[data-role="pagination-next"]').click();
    await expect(popup).toBeVisible(); release();
    await expect(rows(page)).toHaveCount(5); await expect(popup).toHaveCount(0);
  });
  test('dashboard loading popup closes on a delayed error and reappears only for the retry', async ({ page }) => {
    const state = fixtures.get(page), popup = page.locator('.monitor-loading-popup');
    await state.start(); await open(page, 'users');
    let release;
    state.statuses.users = 503;
    state.gates.users = new Promise(resolve => { release = resolve; });
    await page.locator('[data-monitor="list-filters"] button').click();
    await expect(popup).toBeVisible(); await expect(popup).toHaveCount(1);
    await expect(rows(page)).toHaveCount(0);
    await page.keyboard.press('Escape'); await expect(popup).toBeVisible();
    release();
    await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    await expect(output(page).getByRole('alert')).toBeVisible(); await expect(popup).toHaveCount(0);
    state.statuses.users = 200;
    state.gates.users = new Promise(resolve => { release = resolve; });
    await output(page).getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(popup).toBeVisible(); await expect(popup).toHaveCount(1);
    await expect(output(page).getByRole('alert')).toHaveCount(0);
    release();
    await expect(rows(page)).toHaveCount(20); await expect(popup).toHaveCount(0);
    expect(state.requests.filter(row => row.section === 'users')).toHaveLength(3);
  });
  test('global users, immutable login scope and unknown work have distinct translated labels', async ({ page }) => {
    const state=fixtures.get(page), globalUser={...supervisionUsers()[0],agency_id:null,agency_name:null,agency_scope:'global'};
    state.overrides.users=[globalUser];
    state.overrides.sessions=[{...supervisionSessions()[0],agency_id_at_login:null,agency_name_at_login:null,role_at_login:'supervisor',agency_scope_at_login:'global'},
      {...supervisionSessions()[1],role_at_login:null,agency_scope_at_login:'agency'}];
    state.overrides.events=[{...supervisionEvents()[1],actor_role:'supervisor',actor_agency_id:null,actor_agency_name:null,actor_agency_scope:'global'}];
    state.transform=(section,data)=>{ if(section==='overview') data.agency_distribution.push({agency_id:null,agency_name:null,agency_scope:'global',current_users:1,active_users_last_15_minutes:1,login_successes:2,simulation_submissions:0,prediction_runs:0,optimization_runs:0}); };
    await state.start();
    for(const lang of ['en','it','fr','de']) {
      await page.locator('.language-select').selectOption(lang);
      await expect(output(page)).toContainText(translations[lang]['session.scope.global']);
      await expect(output(page)).toContainText(translations[lang]['monitor.unknown_agency']);
    }
    await open(page,'users');await expect(rows(page)).toContainText(translations.de['session.scope.global']);
    await open(page,'sessions');await expect(rows(page).first()).toContainText(translations.de['session.scope.global']);
    await expect(rows(page).nth(1)).toContainText('Agency Beta at login');
    await open(page,'events');await expect(rows(page)).toContainText(translations.de['session.scope.global']);
    await expect(rows(page)).toContainText('Work agency Beta');
    expect(state.requests.every(r=>r.params.agency_id==null)).toBe(true);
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
    state.statuses.events = status; await clickSupervisionSection(page, 'events');
    if (status === 401) { await expect(page.locator('.login-page')).toBeVisible(); expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBeNull(); }
    else { await expect(page.locator('[data-monitor="denied"]')).toBeVisible(); await expect(page.locator('.monitor-workspace')).toBeEmpty(); expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBe('dashboard-test');
      await page.locator('.language-select').selectOption('fr'); await expect(page.locator('[data-monitor="denied"]')).toContainText(translations.fr['monitor.forbidden']); }
    expect(await page.locator('body').innerText()).not.toContain('Alice Alpha');
  });
  test('a late response cannot replace a newer filter result or a different page', async ({ page }) => {
    const state = fixtures.get(page); await state.start();
    let release; state.gates.users = new Promise(resolve => { release = resolve; });
    await clickSupervisionSection(page, 'users'); await expect.poll(() => state.requests.filter(row => row.section === 'users').length).toBe(1);
    await expect(page.locator('.monitor-loading-popup')).toBeVisible();
    state.gates.users = null;
    await page.locator('[data-monitor="list-filters"] [name="q"]').fill('Alice'); await page.locator('[data-monitor="list-filters"] button').click(); await expect(rows(page)).toHaveCount(1);
    release(); await expect(rows(page)).toHaveCount(1);
    await expect(page.locator('.monitor-loading-popup')).toHaveCount(0);
    let finish; state.gates.events = new Promise(resolve => { finish = resolve; });
    await clickSupervisionSection(page, 'events'); await expect.poll(() => state.requests.some(row => row.section === 'events')).toBe(true);
    await page.locator('.footer-about-link').click(); await expect(page).toHaveURL(/#about$/); finish();
    await expect(page.locator('.supervision-page')).toHaveCount(0);
    await expect(page.locator('.monitor-loading-popup')).toHaveCount(0);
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
  test('sidebar sections have one active link, survive refresh and support browser history', async ({ page }) => {
    const state = fixtures.get(page); await state.start();
    await open(page, 'users');
    await expect(page).toHaveURL(/#supervision\?view=users$/);
    await expect(page.locator('#primary-nav [aria-current="page"]')).toHaveCount(1);
    await expect(page.locator('[data-monitor-tab="users"]')).toHaveAttribute('aria-current', 'page');
    if (await page.locator('.nav-toggle').isVisible()) await expect(page.locator('#primary-nav')).not.toBeVisible();
    await page.reload(); await expect(rows(page)).toHaveCount(20);
    await expect(panel(page).locator('h2')).toHaveText('Users');
    await open(page, 'events'); await page.goBack();
    await expect(panel(page).locator('h2')).toHaveText('Users');
    await expect(rows(page)).toHaveCount(20);
    await page.goForward(); await expect(panel(page).locator('h2')).toHaveText('Activity');
    await expect(rows(page)).toHaveCount(20);
  });
  test('readable identities and resources replace UUIDs without losing technical references', async ({ page }, testInfo) => {
    const state = fixtures.get(page); await state.start(); await open(page, 'events');
    const row = rows(page).nth(1);
    await expect(row).toContainText('Alice Alpha'); await expect(row).toContainText('user1@example.invalid');
    await expect(row).toContainText('User 2'); await expect(row).toContainText('Depot overnight charging');
    expect(await row.innerText()).not.toContain(userId(1));
    await expect(row.locator(`[title="${userId(1)}"]`)).toHaveCount(1);
    await page.locator('.layout-article').evaluate(article => {
      const table = article.querySelector('[data-monitor="output"]');
      article.scrollTop += table.getBoundingClientRect().top - article.getBoundingClientRect().top - 16;
    });
    await page.screenshot({ path: testInfo.outputPath('activity-readable.png'), fullPage: true });
    await open(page, 'sessions'); await expect(rows(page).first()).toContainText('Alice Alpha');
    const form = page.locator('[data-monitor="list-filters"]');
    const bounds = await form.boundingBox(), apply = await form.getByRole('button').boundingBox();
    expect(apply.x - bounds.x).toBeLessThan(350);
  });
  test('automatic and deleted identities have honest labels while names remain inert text', async ({ page }) => {
    const state = fixtures.get(page);
    state.overrides.events = [{ ...supervisionEvents()[1], actor_kind: 'system', actor_user_id: null, actor_full_name: null, actor_email: null,
      resource_name: '<img src=x onerror="window.monitorXss=true">' }];
    state.overrides.sessions = [{ ...supervisionSessions()[0], user_full_name: null, user_email: null }];
    await state.start(); await open(page, 'events');
    await expect(rows(page)).toContainText('Automatic process'); await expect(rows(page)).toContainText('User 2');
    await expect(rows(page)).toContainText('<img'); await expect(rows(page).locator('img,script')).toHaveCount(0);
    expect(await page.evaluate(() => window.monitorXss)).toBeUndefined();
    await open(page, 'sessions'); await expect(rows(page)).toContainText('User unavailable');
    expect(await rows(page).innerText()).not.toContain(userId(1));
  });
  test('secondary explanations are collapsed while partial history remains signalled', async ({ page }) => {
    const state=fixtures.get(page);await state.start();
    await expect(page.locator('.monitor-view-help')).not.toHaveAttribute('open');
    await expect(page.locator('.monitor-view-help p')).not.toBeVisible();
    await expect(page.locator('.monitor-metric p')).toHaveCount(0);
    await expect(page.locator('.monitor-coverage > p')).toHaveCount(0);
    await expect(page.locator('.monitor-coverage summary')).toContainText(translations.en['monitor.partial']);
    await page.locator('.monitor-coverage summary').click();
    await expect(page.locator('.monitor-coverage .monitor-warning')).toBeVisible();
  });
  test('ordinary accounts do not request supervision data', async ({ page }) => {
    const state = fixtures.get(page); state.role = 'analyst'; await page.goto('./#supervision');
    await expect(page.locator('.home-page')).toBeVisible(); expect(state.requests).toEqual([]);
  });
}
