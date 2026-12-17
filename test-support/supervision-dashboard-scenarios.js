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
      const allowed = { 'agency-options': [], overview: ['from', 'to', 'agency_id'], users: ['q', 'agency_id', 'skip', 'limit'], agencies: ['q', 'user_id', 'skip', 'limit'], sessions: ['from', 'to', 'agency_id', 'user_id', 'status', 'skip', 'limit'], events: ['from', 'to', 'agency_id', 'actor_user_id', 'user_id', 'category', 'action', 'skip', 'limit'] };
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
    await expect(page.locator('[data-monitor="coverage"]')).toHaveText(translations.en['monitor.history_partial']);
    await expect(page.locator('.monitor-coverage details')).toHaveCount(0);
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
    await open(page, 'agencies'); await expect(rows(page)).toHaveCount(20);
    const search = page.locator('[data-monitor="list-filters"]');
    await search.locator('[name="q"]').fill('missing-agency');
    await search.getByRole('button').click();
    await expect.poll(() => state.last('agencies').params.q).toBe('missing-agency');
    await expect(rows(page)).toHaveCount(0);
    await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    await search.locator('[name="q"]').fill('');
    await search.getByRole('button').click();
    await expect(rows(page)).toHaveCount(20);
    await page.locator('[data-role="pagination-page-size"]').selectOption('100'); await expect(rows(page)).toHaveCount(100);
    await page.locator('[data-role="pagination-next"]').click(); await expect(rows(page)).toHaveCount(25);
    await rows(page).filter({ hasText: 'Agency Beta' }).getByRole('button').click(); await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    const inventory = page.getByRole('table', { name: 'Currently saved work · all dates' });
    await expect(inventory.locator('tbody tr')).toHaveCount(9);
    await expect(inventory.getByRole('row').filter({ hasText: 'Prediction' })).toContainText('12');
    expect(state.last('overview').params.agency_id).toBe(AGENCY_B);
    await page.locator('[name="period"]').selectOption('custom');
    await page.locator('[name="from"]').fill('28.11.2026'); await page.locator('[name="to"]').fill('29.11.2026');
    await page.locator('[data-monitor="filters"] button[type="submit"]').click(); await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    expect(state.last('overview').params).toMatchObject({ from: '2026-11-27T23:00:00.000Z', to: '2026-11-29T23:00:00.000Z' });
    await open(page, 'users'); expect(state.last('users').params.from).toBeUndefined(); expect(state.last('users').params.agency_id).toBe(AGENCY_B);
    await expect(page.locator('[data-monitor="period-picker"]')).toBeHidden();
    await open(page, 'events'); expect(state.last('events').params.from).toBe('2026-11-27T23:00:00.000Z');
    await open(page, 'agencies'); expect(state.last('agencies').params.agency_id).toBeUndefined(); expect(state.last('agencies').params.from).toBeUndefined();
    await expect(page.locator('[data-monitor="agency-picker"]')).toBeHidden();
    await expect(page.locator('[data-monitor="user-picker"]')).toBeVisible();
    await open(page, 'events');
    const before = state.requests.length;
    await page.locator('[name="to"]').fill('27.11.2026'); await page.locator('[data-monitor="filters"] button[type="submit"]').click();
    await expect(page.locator('[data-monitor="invalid"]')).toBeVisible(); expect(state.requests.length).toBe(before);
    await page.locator('[data-monitor="reset"]').click(); await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('[data-monitor="agency-search"]')).toHaveValue('');
    await expect(page.locator('[data-monitor="agency-search"]')).toHaveAttribute('placeholder', 'All agencies');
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
  test('agency autocomplete finds later agencies in place and preserves period and user filters', async ({ page }) => {
    const state = fixtures.get(page); await state.start();
    await page.locator('[name="period"]').selectOption('last7'); await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    await open(page, 'users');
    await rows(page).first().getByRole('button', { name: 'Activity', exact: true }).click();
    await expect(panel(page)).toHaveAttribute('aria-busy', 'false'); const from = state.last('events').params.from;
    const input = page.locator('[data-monitor="agency-search"]');
    await expect(input).toHaveAttribute('placeholder', 'All agencies');
    await input.fill('Beta');
    await page.locator(`[data-agency-option="${AGENCY_B}"]`).click();
    await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    expect(state.last('agency-options').params).toEqual({});
    expect(state.last('events').params).toMatchObject({ agency_id: AGENCY_B, actor_user_id: userId(1), from });
    await expect(input).toHaveValue('Agency Beta'); await expect(page).toHaveURL(/view=events/);
    await expect(page.locator('[name="period"]')).toHaveValue('last7');
    await page.locator('[data-monitor="clear-agency"]').click(); await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    expect(state.last('events').params.agency_id).toBeUndefined(); expect(state.last('events').params.actor_user_id).toBe(userId(1));
    await expect(input).toHaveValue('');
  });
  test('agency keyboard selection and abandoned free text never silently broaden the filter', async ({ page }) => {
    const state = fixtures.get(page); await state.start(); const input = page.locator('[data-monitor="agency-search"]');
    await input.fill('Alpha'); await expect(page.locator(`[data-agency-option="${AGENCY_A}"]`)).toBeVisible();
    await input.press('ArrowDown'); await input.press('Enter'); await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    expect(state.last('overview').params.agency_id).toBe(AGENCY_A);
    const reads = state.requests.filter(row => row.section === 'overview').length;
    await input.fill('missing-agency'); await expect(page.locator('[data-monitor="agency-status"]')).toContainText(translations.en['register.no_agencies']);
    await input.press('Escape'); await expect(input).toHaveValue('Agency Alpha');
    expect(state.requests.filter(row => row.section === 'overview')).toHaveLength(reads);
    await input.fill(''); await page.locator('[data-agency-option="all"]').click();
    await expect(panel(page)).toHaveAttribute('aria-busy', 'false'); expect(state.last('overview').params.agency_id).toBeUndefined();
  });
  test('agency directory is cached across sections and new searches filter immediately without requests', async ({ page }) => {
    const state = fixtures.get(page); await state.start();
    const input = page.locator('[data-monitor="agency-search"]');
    await input.fill('Alpha'); await expect(page.locator(`[data-agency-option="${AGENCY_A}"]`)).toBeVisible();
    state.statuses['agency-options'] = 503;
    const immediate = await input.evaluate(node => {
      node.value = 'Beta'; node.dispatchEvent(new Event('input', { bubbles: true }));
      return node.getAttribute('aria-busy') === 'false' && document.querySelector('[data-monitor="agency-dropdown"]').textContent.includes('Agency Beta');
    });
    expect(immediate).toBe(true);
    await input.press('Escape'); await open(page, 'users');
    await input.fill('Beta'); await expect(page.locator(`[data-agency-option="${AGENCY_B}"]`)).toBeVisible();
    await page.locator(`[data-agency-option="${AGENCY_B}"]`).click(); await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    expect(state.last('users').params.agency_id).toBe(AGENCY_B);
    expect(state.requests.filter(row => row.section === 'agency-options')).toHaveLength(1);
    expect(state.requests.filter(row => row.section === 'agencies')).toHaveLength(0);
  });
  test('late agency suggestions cannot replace a newer search', async ({ page }) => {
    const state = fixtures.get(page); await state.start(); let release;
    state.gates['agency-options'] = new Promise(resolve => { release = resolve; });
    const input = page.locator('[data-monitor="agency-search"]'); await input.fill('Alpha');
    await expect.poll(() => state.requests.filter(row => row.section === 'agency-options').length).toBe(1);
    await input.fill('Beta'); release();
    await expect(page.locator(`[data-agency-option="${AGENCY_B}"]`)).toBeVisible();
    await expect(page.locator(`[data-agency-option="${AGENCY_A}"]`)).toHaveCount(0);
    await expect(input).toHaveValue('Beta');
    expect(state.requests.filter(row => row.section === 'overview')).toHaveLength(1);
    expect(state.requests.filter(row => row.section === 'agency-options')).toHaveLength(1);
  });
  test('agency lookup errors retain the applied scope and retry without leaking server text', async ({ page }) => {
    const state = fixtures.get(page); await state.start();
    await open(page, 'agencies');
    await rows(page).filter({ hasText: 'Agency Alpha' }).getByRole('button').click();
    await expect(panel(page)).toHaveAttribute('aria-busy', 'false'); state.statuses['agency-options'] = 503;
    const input = page.locator('[data-monitor="agency-search"]');
    await input.fill('Beta');
    await expect(page.locator('[data-monitor="agency-status"]')).toContainText(translations.en['monitor.agency_search_error']);
    expect(state.last('overview').params.agency_id).toBe(AGENCY_A);
    expect(await page.locator('body').innerText()).not.toContain('PRIVATE-ERROR-CANARY');
    state.statuses['agency-options'] = 200;
    await page.locator('[data-monitor="agency-status"]').getByRole('button', { name: 'Retry' }).click();
    await page.locator(`[data-agency-option="${AGENCY_B}"]`).click(); await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    expect(state.last('overview').params.agency_id).toBe(AGENCY_B);
  });
  test('agency-search denial cancels pending dashboard data and clears the private workspace', async ({ page }) => {
    const state = fixtures.get(page); await state.start(); let release;
    state.gates.overview = new Promise(resolve => { release = resolve; });
    await page.locator('[data-monitor="apply-period"]').click();
    await expect(page.locator('.monitor-loading-popup')).toBeVisible();
    state.statuses['agency-options'] = 403; await page.locator('[data-monitor="agency-search"]').fill('Beta');
    await expect(page.locator('[data-monitor="denied"]')).toBeVisible(); release();
    await expect(page.locator('.monitor-workspace')).toBeEmpty();
    expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBe('dashboard-test');
    expect(await page.locator('body').innerText()).not.toContain('Agency Alpha');
  });
  test('agency suggestions translate All agencies and render names as inert text', async ({ page }) => {
    const state = fixtures.get(page), name = '<svg onload="window.agencyXss=true">';
    state.overrides.agencies = [{ id: AGENCY_A, name, timezone: 'Europe/Rome', current_user_count: 1 }];
    await state.start(); const input = page.locator('[data-monitor="agency-search"]');
    for (const lang of ['en', 'it', 'fr', 'de']) {
      await page.locator('.language-select').selectOption(lang); await input.click();
      await expect(page.locator('[data-agency-option="all"]')).toHaveText(translations[lang]['monitor.all_agencies']);
      await expect(page.locator(`[data-agency-option="${AGENCY_A}"]`)).toHaveText(name);
      await expect(page.locator('[data-monitor="agency-dropdown"] svg, [data-monitor="agency-dropdown"] script')).toHaveCount(0);
      expect(await page.evaluate(() => window.agencyXss)).toBeUndefined();
    }
    await page.locator(`[data-agency-option="${AGENCY_A}"]`).click();
    await expect(input).toHaveValue(name); expect(state.last('overview').params.agency_id).toBe(AGENCY_A);
  });
  test('calendar presets apply immediately with clear local dates and no time fields', async ({ page }) => {
    const state = fixtures.get(page);
    await page.clock.install({ time: new Date('2026-12-01T12:00:00Z') });
    await state.start();
    await expect(page.locator('[name="period"]')).toHaveValue('last30');
    expect(state.last('overview').params.from).toBe('2026-11-01T23:00:00.000Z');
    await expect(page.locator('input[type="datetime-local"]')).toHaveCount(0);
    await expect(page.locator('[data-monitor="custom-period"]')).toBeHidden();
    for (const [preset, from, to] of [
      ['today', '2026-11-30T23:00:00.000Z', null],
      ['yesterday', '2026-11-29T23:00:00.000Z', '2026-11-30T23:00:00.000Z'],
      ['last7', '2026-11-24T23:00:00.000Z', null],
      ['month', '2026-11-30T23:00:00.000Z', null],
      ['year', '2025-12-31T23:00:00.000Z', null],
    ]) {
      await page.locator('[name="period"]').selectOption(preset);
      await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
      expect(state.last('overview').params.from).toBe(from);
      if (to) expect(state.last('overview').params.to).toBe(to);
      else expect(state.last('overview').params.to).toMatch(/^2026-12-01T12:/);
    }
    await expect(page.locator('[data-monitor="apply-period"]')).toHaveText('Refresh');
  });
  test('custom calendar dates include the final day, require Apply and keep invalid ranges off the API', async ({ page }) => {
    const state = fixtures.get(page); await state.start(); const before = state.requests.length;
    await page.locator('[name="period"]').selectOption('custom');
    await expect(page.locator('[name="from"]')).toHaveAttribute('type', 'text');
    await expect(page.locator('[data-monitor="apply-period"]')).toHaveText('Apply period');
    await page.locator('[name="from"]').fill('28.11.2026'); await page.locator('[name="to"]').fill('28.11.2026');
    expect(state.requests.length).toBe(before);
    await page.locator('[data-monitor="apply-period"]').click(); await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    expect(state.last('overview').params).toMatchObject({ from: '2026-11-27T23:00:00.000Z', to: '2026-11-28T23:00:00.000Z' });
    const applied = state.requests.length;
    await page.locator('[name="to"]').fill('27.11.2026'); await page.locator('[data-monitor="apply-period"]').click();
    await expect(page.locator('[data-monitor="invalid"]')).toBeVisible(); expect(state.requests.length).toBe(applied);
    await expect(page.locator('[data-metric="active"] strong')).toHaveText('2');
  });
  test('all dates removes list bounds and bounded views restore an explicit supported period', async ({ page }) => {
    const state = fixtures.get(page); await state.start(); await open(page, 'sessions');
    await page.locator('[name="period"]').selectOption('all'); await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    expect(state.last('sessions').params.from).toBeUndefined(); expect(state.last('sessions').params.to).toBeUndefined();
    await expect(page.locator('[data-monitor="period-summary"]')).toContainText('All dates');
    await open(page, 'overview');
    await expect(page.locator('[name="period"]')).toHaveValue('last30');
    expect(state.last('overview').params.from).toBeTruthy();
    await expect(page.locator('[name="period"] option[value="all"]')).toHaveJSProperty('disabled', true);
    await expect(page.locator('[name="period"] option[value="all"]')).toHaveJSProperty('hidden', true);
    await open(page, 'users'); await expect(page.locator('[data-monitor="period-picker"]')).toBeHidden();
    expect(state.last('users').params.from).toBeUndefined();
  });
  test('European dates stay day-first for manual entry, calendar selection and validation', async ({ page }) => {
    const state = fixtures.get(page); await state.start();
    await page.locator('[name="period"]').selectOption('custom');
    await expect(page.locator('[name="from"]')).toHaveAttribute('placeholder', 'DD.MM.YYYY');
    await page.locator('[name="from"]').fill('28112026');
    await expect(page.locator('[name="from"]')).toHaveValue('28.11.2026');
    await expect(page.locator('[data-monitor="calendar-from"]')).toHaveValue('2026-11-28');
    await page.locator('[data-monitor="calendar-to"]').evaluate(input => { input.value = '2026-11-29'; input.dispatchEvent(new Event('change', { bubbles: true })); });
    await expect(page.locator('[name="to"]')).toHaveValue('29.11.2026');
    await page.locator('[data-monitor="calendar-from"]').evaluate(input => { input.showPicker = () => { window.calendarWasOpened = true; }; });
    await page.locator('[data-date-field="from"]').click();
    expect(await page.evaluate(() => window.calendarWasOpened)).toBe(true);
    await page.locator('[data-monitor="apply-period"]').click(); await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
    expect(state.last('overview').params).toMatchObject({ from: '2026-11-27T23:00:00.000Z', to: '2026-11-29T23:00:00.000Z' });
    await expect(page.locator('[data-monitor="period-summary"]')).toHaveText('Active period: 28.11.2026 – 29.11.2026');
    const before = state.requests.length;
    await page.locator('[name="from"]').fill('31.11.2026'); await page.locator('[data-monitor="apply-period"]').click();
    await expect(page.locator('[data-monitor="invalid"]')).toBeVisible(); expect(state.requests.length).toBe(before);
  });
  test('a late preset response cannot replace a newer period', async ({ page }) => {
    const state = fixtures.get(page);
    await page.clock.install({ time: new Date('2026-12-01T12:00:00Z') });
    await state.start(); let release;
    state.transform = (section, payload) => { if (section === 'overview') payload.login_successes = payload.from === '2026-11-30T23:00:00.000Z' ? 101 : 202; };
    state.gates.overview = new Promise(resolve => { release = resolve; });
    await page.locator('[name="period"]').selectOption('today');
    await expect.poll(() => state.last('overview').params.from).toBe('2026-11-30T23:00:00.000Z');
    state.gates.overview = null;
    await page.locator('[name="period"]').selectOption('yesterday');
    await expect(page.locator('[data-metric="logins"] strong')).toHaveText('202');
    release(); await expect(page.locator('[data-metric="logins"] strong')).toHaveText('202');
    await expect(page.locator('[name="period"]')).toHaveValue('yesterday');
  });
  test('empty retained history remains distinct from proven absence of activity', async ({ page }) => {
    const state = fixtures.get(page); state.overrides.events = [];
    await state.start(); await open(page, 'events');
    await expect(output(page)).toContainText('No matching records in the available data');
    await expect(page.locator('[data-monitor="coverage"]')).toHaveText(translations.en['monitor.history_partial']);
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
    const state = fixtures.get(page); await state.start();
    await page.locator('[name="period"]').selectOption('custom');
    await page.locator('[name="from"]').fill('28.11.2026');
    await open(page, 'users');
    await page.locator('[data-role="pagination-next"]').click(); await expect(rows(page)).toHaveCount(5);
    await page.locator('[data-monitor="list-filters"] [name="q"]').fill('unapplied draft');
    const before = state.requests.length;
    await page.locator('.language-select').selectOption(lang);
    await expect(panel(page).locator('h2')).toHaveText(translations[lang]['monitor.users']);
    expect(await page.locator('.supervision-page').innerText()).not.toContain('monitor.');
    await expect(page.locator('[data-monitor="list-filters"] [name="q"]')).toHaveValue('unapplied draft');
    await expect(page.locator('[name="from"]')).toHaveValue('28.11.2026');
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
  test('technical explanations are absent while partial history keeps a compact label', async ({ page }) => {
    const state=fixtures.get(page);await state.start();
    await expect(page.locator('.monitor-view-help, .monitor-filter-help, .supervision-page .intro')).toHaveCount(0);
    await expect(page.locator('.monitor-metric p')).toHaveCount(0);
    await expect(page.locator('.monitor-coverage > p')).toHaveCount(0);
    await expect(page.locator('.monitor-coverage')).toHaveText(translations.en['monitor.history_partial']);
    await expect(page.locator('.monitor-coverage details')).toHaveCount(0);
    await expect(page.locator('.monitor-metric[title]')).toHaveCount(0);
    for (const lang of ['en', 'it', 'fr', 'de']) {
      await page.locator('.language-select').selectOption(lang);
      await expect(page.locator('.monitor-coverage')).toHaveText(translations[lang]['monitor.history_partial']);
      const text = await page.locator('.supervision-page').innerText();
      expect(text).not.toContain(translations[lang]['monitor.overview_hint']);
      expect(text).not.toContain(translations[lang]['inspect.period_hint']);
      expect(text).not.toContain(translations[lang]['supervision.intro']);
    }
  });
  test('user context appears only on views actually filtered by that user', async ({ page }) => {
    const state = fixtures.get(page); await state.start(); await open(page, 'users');
    await rows(page).first().getByRole('button', { name: 'Sessions', exact: true }).click();
    await expect(page.locator('[data-monitor="user-picker"]')).toBeVisible();
    await expect(page.locator('[data-monitor="user-search"]')).toHaveValue('Alice Alpha');
    await open(page, 'overview'); await expect(page.locator('[data-monitor="user-picker"]')).toBeHidden();
    expect(state.last('overview').params.user_id).toBeUndefined();
    await open(page, 'users'); await expect(page.locator('[data-monitor="user-picker"]')).toBeHidden();
    await open(page, 'events'); await expect(page.locator('[data-monitor="user-picker"]')).toBeVisible();
    expect(state.last('events').params.actor_user_id).toBe(userId(1));
  });
  test('find a user by email directly in activity, combine with agency, and clear independently', async ({ page }) => {
    const state = fixtures.get(page); await state.start(); await open(page, 'events');
    await page.locator('[data-monitor="agency-search"]').fill('Beta');
    await page.locator(`[data-agency-option="${AGENCY_B}"]`).click();
    const search = page.locator('[data-monitor="user-search"]');
    await search.fill('user24@');
    const choice = page.locator(`[data-user-option="${userId(24)}"]`);
    await expect(choice).toContainText('user24@example.invalid');
    await search.press('ArrowDown'); await search.press('Enter');
    await expect.poll(() => state.last('events').params).toMatchObject({actor_user_id: userId(24), agency_id: AGENCY_B});
    state.overrides.workspaces = { [userId(24)]: [AGENCY_A, AGENCY_B] };
    await open(page, 'agencies');
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).first()).toContainText('Agency Alpha');
    await expect(rows(page).last()).toContainText('Agency Beta');
    expect(state.last('agencies').params.user_id).toBe(userId(24));
    await open(page, 'sessions');
    expect(state.last('sessions').params).toMatchObject({user_id: userId(24), agency_id: AGENCY_B});
    await page.locator('[data-monitor="clear-user"]').click();
    await expect.poll(() => state.last('sessions').params.user_id).toBeUndefined();
    expect(state.last('sessions').params.agency_id).toBe(AGENCY_B);
  });
  test('ordinary accounts do not request supervision data', async ({ page }) => {
    const state = fixtures.get(page); state.role = 'analyst'; await page.goto('./#supervision');
    await expect(page.locator('.home-page')).toBeVisible(); expect(state.requests).toEqual([]);
  });
}
