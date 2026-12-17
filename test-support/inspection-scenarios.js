import { clickSupervisionSection, watchSupervisionNetwork } from './supervision-navigation.js';
import { supervisionResponse, userId } from './supervision-fixture.js';
import { savedList, savedDetail, workId } from './inspection-fixture.js';
import { translations } from '../src/i18n/translations.js';
const resourceKinds = ['bus-models', 'buses', 'depots', 'shifts', 'auxiliary-trips', 'gtfs-routes'];
const uuid = '[\\da-f]{8}-[\\da-f]{4}-[\\da-f]{4}-[\\da-f]{4}-[\\da-f]{12}';
const pattern = new RegExp(`^(?:runs/(prediction|optimization)|resources/(${resourceKinds.join('|')})|(analyses|users|events))/(${uuid})$`, 'i');
export function registerInspectionTests(test, expect) {
 test.use({ timezoneId: 'Europe/Rome' });
 const states = new WeakMap(), content = page => page.locator('[data-inspect="content"]'), rows = page => page.locator('[data-monitor="output"] tbody tr');
 const tab = async (page, name) => { await clickSupervisionSection(page, name); await expect(page.locator('[data-monitor="panel"]')).toHaveAttribute('aria-busy', 'false'); };
 const loaded = async page => { await expect(content(page)).toHaveAttribute('aria-busy', 'false'); };
 test.beforeEach(async ({ page, context }) => {
  const state = { role: 'supervisor', token: 'inspection-test', requests: [], unexpected: [], errors: [], status: {}, gates: {}, transform: null };
  states.set(page, state); page.on('pageerror', error => state.errors.push(error.message)); watchSupervisionNetwork(page, state.errors);
  await context.addInitScript(() => {
   if (!localStorage.getItem('inspection-seeded')) { localStorage.setItem('access_token', 'inspection-test'); localStorage.setItem('inspection-seeded', 'true'); localStorage.setItem('elettra_lang', 'en'); }
   localStorage.setItem('elettra.usageNotice.dismissed.v1', 'true');
  });
  await context.route('**/auth/**', route => {
   const path = new URL(route.request().url()).pathname;
   if (path === '/auth/me') return route.fulfill({ json: { id: userId(1), role: state.role, company_id: state.role === 'supervisor' ? null : 'test-agency', full_name: 'Inspection supervisor', email: 'supervisor@example.invalid' } });
   if (path === '/auth/logout') return route.fulfill({ json: { message: 'Closed' } });
   state.unexpected.push(path); return route.fulfill({ status: 500 });
  });
  await context.route('**/api/v1/**', async route => {
   const request = route.request(), url = new URL(request.url());
   if (url.pathname === '/api/v1/version') return route.fulfill({ json: { version: 'inspection-test' } });
   if (url.pathname === '/api/v1/agency/agencies/test-agency') return route.fulfill({ json: { id: 'test-agency', agency_name: 'Test agency' } });
   const path = url.pathname.replace('/api/v1/supervision/', ''), detail = path.match(pattern);
   const isList = ['overview', 'users', 'sessions', 'agencies', 'events', 'runs', 'analyses', ...resourceKinds.map(kind => `resources/${kind}`)].includes(path);
   if (!url.pathname.startsWith('/api/v1/supervision/') || request.method() !== 'GET' || !detail && !isList || detail && [...url.searchParams].length) {
    state.unexpected.push(`${request.method()} ${url.pathname}${url.search}`); return route.fulfill({ status: 500 });
   }
   state.requests.push({ path, params: Object.fromEntries(url.searchParams), authorization: request.headers().authorization, expectedAuthorization: `Bearer ${state.token}`, origin: url.origin });
   const kind = detail ? detail[1] || detail[2] || (detail[3] === 'analyses' ? 'analysis' : detail[3]) : null;
   const data = detail ? savedDetail(kind, detail[4]) : ['runs', 'analyses'].includes(path) || path.startsWith('resources/') ? savedList(path, url.searchParams) : supervisionResponse(path, url.searchParams);
   state.transform?.(path, data); const status = state.status[path] || 200;
   if (state.gates[path]) await state.gates[path];
   await route.fulfill({ status, json: status === 200 ? data : { detail: { message: 'PRIVATE-ERROR-CANARY' } } }).catch(() => {});
  });
  state.start = async () => { await page.goto('./#supervision'); await expect(page.locator('[data-monitor="panel"]')).toHaveAttribute('aria-busy', 'false'); };
  state.detail = async (kind = 'optimization', id = workId(1)) => { await page.goto(`./#supervision-detail?kind=${kind}&id=${id}`); await loaded(page); };
 });
 test.afterEach(async ({ page }) => {
  const state = states.get(page); expect(state.unexpected).toEqual([]); expect(state.errors).toEqual([]);
  expect(state.requests.every(row => row.authorization === row.expectedAuthorization)).toBe(true);
  expect(state.requests.every(row => row.origin === new URL(page.url()).origin)).toBe(true);
 });
 test('all supervisor sections and saved details share the translated loading popup', async ({ page }, testInfo) => {
  const state = states.get(page), popup = page.locator('.monitor-loading-popup');
  await state.start();
  for (const section of ['users', 'sessions', 'events', 'runs', 'analyses', 'resources', 'shifts', 'depots', 'network', 'agencies', 'overview']) {
   const path = {resources: 'resources/bus-models', shifts: 'resources/shifts', depots: 'resources/depots', network: 'resources/auxiliary-trips'}[section] || section;
   let release; state.gates[path] = new Promise(resolve => { release = resolve; });
   await clickSupervisionSection(page, section);
   await expect(popup).toBeVisible(); await expect(popup.locator('h3')).toHaveText(translations.en['common.loading_data']);
   await expect(page.locator('[data-monitor="output"] > p')).toHaveCount(0);
   release(); await expect(page.locator('[data-monitor="panel"]')).toHaveAttribute('aria-busy', 'false');
   await expect(popup).toHaveCount(0);
  }
  let release; const path = `runs/optimization/${workId(1)}`;
  state.gates[path] = new Promise(resolve => { release = resolve; });
  await page.goto(`./#supervision-detail?kind=optimization&id=${workId(1)}`);
  await expect(popup).toBeVisible(); await expect(content(page)).toHaveAttribute('aria-busy', 'true');
  const reads = state.requests.length;
  for (const lang of ['it', 'fr', 'de', 'en']) {
   await page.locator('.language-select').selectOption(lang);
   await expect(popup.locator('h3')).toHaveText(translations[lang]['common.loading_data']);
   await expect(popup.locator('p')).toHaveText(translations[lang]['common.loading_in_progress']);
  }
  expect(state.requests).toHaveLength(reads);
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  const bounds = await popup.boundingBox(); expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
  await page.screenshot({ path: testInfo.outputPath('inspection-loading-mobile.png'), fullPage: true });
  release(); await loaded(page); await expect(content(page)).toContainText('123.456789'); await expect(popup).toHaveCount(0);
 });
 test('detail loading popup handles delayed errors and retries with reduced motion', async ({ page }) => {
  const state = states.get(page), popup = page.locator('.monitor-loading-popup'), path = `runs/optimization/${workId(1)}`;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  let release; state.status[path] = 503;
  state.gates[path] = new Promise(resolve => { release = resolve; });
  await page.goto(`./#supervision-detail?kind=optimization&id=${workId(1)}`);
  await expect(popup).toBeVisible(); await expect(popup).toHaveCount(1);
  await expect(popup.locator('.monitor-loading-popup__spinner')).toHaveCSS('animation-name', 'none');
  await expect(popup.locator('p')).toHaveText(translations.en['common.loading_in_progress']);
  release(); await loaded(page);
  await expect(content(page).getByRole('alert')).toBeVisible(); await expect(popup).toHaveCount(0);
  state.status[path] = 200;
  state.gates[path] = new Promise(resolve => { release = resolve; });
  await content(page).getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(popup).toBeVisible(); await expect(popup).toHaveCount(1);
  await expect(content(page).getByRole('alert')).toHaveCount(0);
  await expect(popup.locator('.monitor-loading-popup__spinner')).toHaveCSS('animation-name', 'none');
  release(); await loaded(page);
  await expect(content(page)).toContainText('123.456789'); await expect(popup).toHaveCount(0);
  expect(state.requests).toHaveLength(2);
 });
 test('preserved agency provenance is translated, filterable and read without modifying saved work', async ({ page }) => {
  const state=states.get(page), provenance={owner_user_id:userId(1),agency_id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',agency_name:'Historical Alpha',operation_id:workId(98),captured_at:'2026-11-28T12:00:00Z',basis:'owner_affiliation_before_global_scope'};
  state.transform=(path,data)=>{
   if(path.startsWith('runs/')) Object.assign(data,{agency_name:'Historical Alpha',agency_context_source:'preserved_before_global_scope',agency_provenance:provenance,integrity_warnings:['provenance_owner_mismatch']});
   if(path==='runs' && state.requests.at(-1).params.agency_context_source==='preserved_before_global_scope') {
    data.items=[{...savedDetail('optimization'),agency_name:'Historical Alpha',agency_context_source:'preserved_before_global_scope',agency_provenance:provenance}];data.total=1;data.count=1;data.has_next=false;
   }
  };
  await state.detail('optimization');
  const before=state.requests.length;
  for(const lang of ['en','it','fr','de']) {
   await page.locator('.language-select').selectOption(lang);
   await expect(content(page)).toContainText(translations[lang]['monitor.preserved_before_global_scope']);
   await expect(content(page).locator('[data-inspection-section="provenance"]')).toContainText(translations[lang]['inspect.provenance_title']);
   await expect(content(page)).toContainText(translations[lang]['monitor.provenance_owner_mismatch']);
   await expect(content(page)).toContainText('Historical Alpha');
  }
  expect(state.requests.length).toBe(before);
  await page.locator('[data-inspect="workspace"]').click();
  await expect(page.locator('[data-monitor="panel"]')).toHaveAttribute('aria-busy','false');
  await tab(page,'runs');
  await page.locator('[name="agency_context_source"]').selectOption('preserved_before_global_scope');
  await page.locator('[data-monitor="list-filters"] button').click();
  await expect(rows(page)).toHaveCount(1);await expect(rows(page)).toContainText('Historical Alpha');
  expect(state.requests.at(-1).params.agency_context_source).toBe('preserved_before_global_scope');
 });
 test('saved lists preserve owner, pagination and drafts while Back reloads fresh records', async ({ page }) => {
  const state = states.get(page); await state.start(); await tab(page, 'users');
  await rows(page).first().getByRole('button', { name: 'Simulations', exact: true }).click(); await expect(rows(page)).toHaveCount(20);
  expect(state.requests.at(-1).params.user_id).toBe(userId(1));
  await page.locator('[data-role="pagination-next"]').click(); await expect(rows(page)).toHaveCount(5);
  const appliedFrom = state.requests.at(-1).params.from;
  await page.locator('[name="period"]').selectOption('custom');
  await page.locator('[name="from"]').fill('01.11.2026');
  await rows(page).first().getByRole('button', { name: 'Details', exact: true }).click(); await loaded(page);
  await expect(page).toHaveURL(new RegExp(`kind=optimization&id=${workId(21)}`)); await expect(content(page)).toContainText('123.456789');
  state.transform = (path, data) => { if (path === 'runs') data.items.forEach(row => { row.name = 'Fresh saved record'; }); };
  await page.goBack(); await expect(rows(page)).toHaveCount(5); await expect(rows(page).first()).toContainText('Fresh saved record');
  await expect(page.locator('[name="from"]')).toHaveValue('01.11.2026'); expect(state.requests.at(-1).params.skip).toBe('20'); expect(state.requests.at(-1).params.from).toBe(appliedFrom);
 });
 test('workspace attribution filters saved lists from page one and uses the selected language', async ({ page }) => {
  const state = states.get(page);
  await state.start();
  for (const section of ['runs', 'analyses', 'resources']) {
   await tab(page, section);
   await page.locator('[data-role="pagination-next"]').click();
   await expect(rows(page)).toHaveCount(5);
   const source = page.locator('[name="agency_context_source"]');
   for (const [lang, label] of Object.entries({ en: 'Workspace', it: 'Spazio di lavoro', fr: 'Espace de travail', de: 'Arbeitsbereich' })) {
    await page.locator('.language-select').selectOption(lang);
    await expect(source.locator('option[value="workspace"]')).toHaveText(label);
   }
   await source.selectOption('workspace');
   await page.locator('[data-monitor="list-filters"] button').click();
   await expect(rows(page)).toHaveCount(1);
   await expect(rows(page)).toContainText('Arbeitsbereich');
   expect(state.requests.at(-1).params).toMatchObject({ agency_context_source: 'workspace', skip: '0' });
   await source.selectOption('');
   await page.locator('[data-monitor="list-filters"] button').click();
   await expect(rows(page)).toHaveCount(20);
   expect(state.requests.at(-1).params.agency_context_source).toBeUndefined();
  }
 });
 test('owner selection follows saved lists and fleet tables show the selected category', async ({ page }) => {
  const state = states.get(page); await state.start();
  await tab(page, 'runs');
  const search = page.locator('[data-monitor="user-search"]');
  await search.fill('user24@');
  await page.locator(`[data-user-option="${userId(24)}"]`).click();
  for (const section of ['runs', 'analyses', 'shifts', 'depots', 'network', 'resources']) {
   await tab(page, section);
   await expect(rows(page)).toHaveCount(0);
   expect(state.requests.at(-1).params.user_id).toBe(userId(24));
  }
  await page.locator('[data-monitor="clear-user"]').click();
  await expect(rows(page)).toHaveCount(20);
  await expect(page.locator('[data-monitor="output"] caption')).toHaveText('Bus models');
  await expect(page.locator('[data-monitor="output"] th')).toHaveCount(4);
  await expect(page.locator('[name="agency_context_source"]')).toHaveAccessibleDescription(translations.en['monitor.agency_source_hint']);
 });
 test('work filters intersect and inapplicable filters do not reach other list kinds', async ({ page }) => {
  const state = states.get(page); await state.start(); await tab(page, 'runs');
  await page.locator('[name="period"]').selectOption('custom');
  await page.locator('[name="from"]').fill('01.11.2026'); await page.locator('[name="to"]').fill('30.11.2026');
  await page.locator('[data-monitor="filters"] button[type="submit"]').click(); await expect(page.locator('[data-monitor="panel"]')).toHaveAttribute('aria-busy', 'false');
  await page.locator('[name="kind"]').selectOption('prediction'); await page.locator('[name="status"]').selectOption('completed');
  await page.locator('[name="agency_context_source"]').selectOption('unknown'); await page.locator('[data-monitor="list-filters"] button').click(); await expect(rows(page)).toHaveCount(4);
  expect(state.requests.at(-1).params).toMatchObject({ kind: 'prediction', status: 'completed', agency_context_source: 'unknown', from: '2026-10-31T23:00:00.000Z', to: '2026-11-30T23:00:00.000Z' });
  await tab(page, 'analyses'); expect(state.requests.at(-1).params.kind).toBeUndefined(); expect(state.requests.at(-1).params.status).toBeUndefined();
  await tab(page, 'resources'); expect(state.requests.at(-1).params.from).toBeUndefined(); expect(state.requests.at(-1).params.to).toBeUndefined();
  await expect(page.locator('[data-monitor="period-picker"]')).toBeHidden();
 });
 test('credential changes discard workspace filters before a later supervisor session', async ({ page }) => {
  const state = states.get(page); await state.start(); await tab(page, 'runs');
  await rows(page).first().getByRole('button', { name: 'Details', exact: true }).click(); await loaded(page);
  state.role = 'analyst'; state.token = 'replacement-test';
  const replace = token => { const old = localStorage.getItem('access_token'); localStorage.setItem('access_token', token); window.dispatchEvent(new StorageEvent('storage', { key: 'access_token', oldValue: old, newValue: token, storageArea: localStorage })); };
  await page.evaluate(replace, state.token); await expect(page.locator('.home-page')).toBeVisible();
  state.role = 'supervisor'; state.token = 'new-supervisor-test'; await page.evaluate(replace, state.token);
  await expect(page.locator('[data-metric="active"]')).toBeVisible(); await expect(page.locator('[data-monitor-tab="overview"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.supervision-detail-page')).toHaveCount(0);
 });
 test('bookmarks refresh and same-page references read exactly once per navigation', async ({ page }) => {
  const state = states.get(page);
  const paths = [];
  const expectRead = async path => {
   paths.push(path);
   await expect.poll(() => state.requests.map(request => request.path)).toEqual(paths);
   await loaded(page);
  };
  await state.detail();
  await expectRead(`runs/optimization/${workId(1)}`);
  await page.reload();
  await expectRead(`runs/optimization/${workId(1)}`);
  await page.locator('.inspection-references li').filter({ hasText: workId(2) }).getByRole('button').click();
  await expect(page).toHaveURL(new RegExp(`kind=prediction&id=${workId(2)}`));
  await expectRead(`runs/prediction/${workId(2)}`);
  await page.goBack();
  await expect(page).toHaveURL(/kind=optimization/);
  await expectRead(`runs/optimization/${workId(1)}`);
  await page.evaluate(id => { location.hash = `supervision-detail?kind=analysis&id=${id}`; }, workId(7));
  await expect(page).toHaveURL(/kind=analysis/);
  await expectRead(`analyses/${workId(7)}`);
 });
 test('saved zero/null values stay distinct and large arrays expand without reads or recalculation', async ({ page }) => {
  const state = states.get(page); await state.detail(); await expect(content(page)).toContainText('Not saved (null)');
  const inputs = page.locator('[data-inspection-section="inputs"]');
  await inputs.getByText('1 saved field', { exact: true }).click();
  await inputs.getByText('1 saved entry', { exact: true }).click();
  await inputs.getByText('2 saved fields', { exact: true }).click();
  await expect(inputs).toContainText('25:15:00');
  await content(page).getByText('45 saved entries', { exact: true }).click();
  const results = page.locator('[data-inspection-section="results"]');
  await expect(results.getByText('2 saved fields', { exact: true })).toHaveCount(20);
  await results.getByRole('button', { name: 'Show next 20', exact: true }).click(); await expect(results.getByText('2 saved fields', { exact: true })).toHaveCount(40);
  await page.locator('.language-select').selectOption('it'); await expect(results.getByText('2 campi salvati', { exact: true })).toHaveCount(40);
  expect(state.requests.length).toBe(1);
 });
 for (const availability of ['unavailable', 'not_computed']) test(`${availability} results stay missing and durations are not fabricated`, async ({ page }) => {
  const state = states.get(page); state.transform = (_, data) => { data.results = null; data.result_available = false; data.availability = availability; };
  await state.detail('analysis'); await expect(content(page)).toContainText(translations.en[`inspect.${availability}`]);
  await expect(page.locator('[data-inspection-section="results"] details')).toHaveCount(0); expect(await content(page).innerText()).not.toContain('3600 s'); expect(state.requests.length).toBe(1);
 });
 test('resource sections under Agencies use dedicated lists and restore the selected category from details', async ({ page }) => {
  const state = states.get(page); await state.start();
  const links = await page.locator('[data-monitor-tab]').evaluateAll(nodes => nodes.map(node => node.dataset.monitorTab));
  expect(links.slice(links.indexOf('agencies') + 1, links.indexOf('runs'))).toEqual(['resources', 'shifts', 'depots', 'network']);
  for (const [view, kinds] of Object.entries({resources: ['bus-models', 'buses'], shifts: ['shifts'], depots: ['depots'], network: ['auxiliary-trips', 'gtfs-routes']})) {
   await tab(page, view);
   const selector = page.locator('[name="resource_kind"]');
   if (kinds.length === 1) await expect(selector).toHaveCount(0);
   else expect(await selector.locator('option').evaluateAll(options => options.map(option => option.value))).toEqual(kinds);
   for (const kind of kinds) {
    if (kind !== kinds[0]) {
     await selector.selectOption(kind); await page.locator('[data-monitor="list-filters"] button').click();
     await expect(page.locator('[data-monitor="panel"]')).toHaveAttribute('aria-busy', 'false');
    }
    expect(state.requests.at(-1).path).toBe(`resources/${kind}`); expect(state.requests.at(-1).params.from).toBeUndefined();
    await rows(page).first().getByRole('button', { name: 'Details', exact: true }).click(); await loaded(page);
    await expect(page).toHaveURL(new RegExp('kind='+kind+'&id='));
    await page.locator('[data-inspect="back"]').click(); await expect(rows(page)).toHaveCount(20);
    await expect(page.locator(`[data-monitor-tab="${view}"]`)).toHaveAttribute('aria-current', 'page');
    if (kinds.length > 1) await expect(selector).toHaveValue(kind);
   }
  }
 });
 test('malicious, missing and unsupported references never become external or ordinary requests', async ({ page }) => {
  const state = states.get(page); state.transform = (_, data) => { data.inputs.name = '<img src=x onerror="window.inspectionXss=true">'; data.references[0].detail_url = 'https://external.invalid/private'; data.references[3].detail_url += '?user_id=foreign'; };
  await state.detail(); await expect(content(page)).toContainText('<img src=x'); await expect(content(page).locator('img,svg,script,a')).toHaveCount(0);
  await expect(page.locator('.inspection-references button')).toHaveCount(0); await expect(content(page)).toContainText('Missing or deleted reference');
  expect(await page.evaluate(() => window.inspectionXss)).toBeUndefined(); expect(state.requests.length).toBe(1);
 });
 test('user and event details retain actor versus owner semantics and saved run references', async ({ page }) => {
  const state = states.get(page); await state.detail('users', userId(1));
  await content(page).getByRole('button', { name: 'Activity as actor', exact: true }).click(); await expect(page.locator('[data-monitor="panel"]')).toHaveAttribute('aria-busy', 'false');
  expect(state.requests.at(-1).params.actor_user_id).toBe(userId(1)); expect(state.requests.at(-1).params.user_id).toBeUndefined();
  await rows(page).first().getByRole('button', { name: 'Details', exact: true }).click(); await loaded(page); await expect(content(page)).toContainText('Recorded event metadata');
  await content(page).getByRole('button', { name: 'Details · Prediction', exact: true }).click(); await loaded(page); await expect(page).toHaveURL(/kind=prediction/);
  await state.detail('users', userId(1)); await content(page).getByRole('button', { name: 'Activity as owner / target', exact: true }).click();
  await expect(page.locator('[data-monitor="panel"]')).toHaveAttribute('aria-busy', 'false'); expect(state.requests.at(-1).params.user_id).toBe(userId(1));
 });
 test('deleted event targets stay in history without offering a broken detail link', async ({ page }) => {
  const state=states.get(page);
  state.transform=(path,data)=>{if(path.startsWith('events/')) {data.action='work.deleted';data.outcome='succeeded';data.resource_name=null;
    data.references=data.references.map(ref=>ref.kind==='optimization'?{...ref,available:false,detail_url:null}:ref);}};
  await state.detail('events',workId(90));
  const refs=page.locator('.inspection-event-references');
  for(const lang of ['en','it','fr','de']) {
    await page.locator('.language-select').selectOption(lang);
    await expect(refs).toContainText(translations[lang]['inspect.resource_unavailable']);
    await expect(refs.locator(`[title="${workId(1)}"] button`)).toHaveCount(0);
  }
  expect(state.requests).toHaveLength(1);
  await expect(refs.locator(`[title="${userId(1)}"] button`)).toBeVisible();
  await refs.locator(`[title="${userId(1)}"] button`).click();
  await expect.poll(() => state.requests.map(request => request.path)).toEqual([
   `events/${workId(90)}`, `users/${userId(1)}`,
  ]);
  await loaded(page);
 });
 test('legacy deletion events and malformed reference URLs cannot offer the deleted target', async ({ page }) => {
  const state=states.get(page);state.transform=(path,data)=>{if(path.startsWith('events/')){data.action='work.deleted';data.outcome='succeeded';delete data.references;}};
  await state.detail('events',workId(90));
  await expect(page.locator('.inspection-event-references .inspection-missing-reference')).toContainText('Resource deleted or unavailable');
  await expect(page.locator(`.inspection-event-references [title="${workId(1)}"] button`)).toHaveCount(0);
  expect(state.requests).toHaveLength(1);
 });
 for (const status of [404, 503, 403, 401]) test(`HTTP ${status} withholds data with the correct session/retry behavior`, async ({ page }) => {
  const state = states.get(page), path = `runs/optimization/${workId(1)}`; state.status[path] = status; await page.goto(`./#supervision-detail?kind=optimization&id=${workId(1)}`);
  if (status === 401) { await expect(page.locator('.login-page')).toBeVisible(); await expect(page.locator('.monitor-loading-popup')).toHaveCount(0); expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBeNull(); return; }
  await loaded(page); await expect(content(page).getByRole('alert')).toBeVisible(); expect(await content(page).innerText()).not.toContain('PRIVATE-ERROR-CANARY');
  await expect(page.locator('.monitor-loading-popup')).toHaveCount(0);
  if (status === 503) { state.status[path] = 200; await content(page).getByRole('button', { name: 'Retry', exact: true }).click(); await expect(content(page)).toContainText('123.456789'); }
  if (status === 403) expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBe('inspection-test');
  if (status === 404) { await expect(content(page).getByRole('button', { name: 'Retry' })).toHaveCount(0); await expect(content(page)).toContainText('Resource deleted or unavailable'); }
 });
 test('invalid links and ordinary accounts do not request inspection details', async ({ page }) => {
  const state = states.get(page); await page.goto('./#supervision-detail?kind=unknown&id=bad'); await loaded(page);
  await expect(content(page)).toContainText('invalid or unsupported'); expect(state.requests.length).toBe(0);
  for (const role of ['analyst', 'viewer', 'admin']) { state.role = role; await page.goto('./#about'); await page.reload(); await expect(page.locator(".user-menu")).toBeVisible(); await expect(page.locator('[data-role="session-role"]')).toHaveCount(0); await page.goto(`./#supervision-detail?kind=optimization&id=${workId(1)}`); await expect(page.locator('.home-page')).toBeVisible(); }
  expect(state.requests.length).toBe(0);
 });
 test('leaving a pending detail cancels it without caches or late private rendering', async ({ page }) => {
  const state = states.get(page); let release; const path = `runs/optimization/${workId(1)}`; state.gates[path] = new Promise(resolve => { release = resolve; });
  await page.goto(`./#supervision-detail?kind=optimization&id=${workId(1)}`); await expect.poll(() => state.requests.length).toBe(1);
  await expect(page.locator('.monitor-loading-popup')).toBeVisible();
  await page.locator('.footer-about-link').click(); await expect(page).toHaveURL(/#about$/); release(); await expect(page.locator('.supervision-detail-page')).toHaveCount(0);
  await expect(page.locator('.monitor-loading-popup')).toHaveCount(0);
  const cached = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage }, history: history.state }));
  expect(cached).not.toContain('Saved scenario'); expect(cached).not.toContain('123.456789');
 });
 test('malformed successful details fail closed with no fallback or zero result', async ({ page }) => {
  const state = states.get(page); state.transform = (_, data) => { data.read_only = false; }; await state.detail();
  await expect(content(page).getByRole('alert')).toBeVisible(); expect(await content(page).innerText()).not.toContain('123.456789'); expect(state.requests.length).toBe(1);
 });
 for (const lang of ['en', 'it', 'fr', 'de']) test(`inspection is translated and responsive in ${lang}`, async ({ page }, testInfo) => {
  const state = states.get(page); await state.detail(); await page.locator('.language-select').selectOption(lang);
  await expect(page.locator('.supervision-detail-page h1')).toHaveText(translations[lang]['inspect.title']); expect(await content(page).innerText()).not.toMatch(/(?:monitor|inspect)\./);
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.screenshot({ path: testInfo.outputPath(`inspection-${lang}-desktop.png`), fullPage: true });
  for (const width of [1440, 820, 390, 320]) { await page.setViewportSize({ width, height: 1000 }); if (width <= 1080) await expect(page.locator('#primary-nav')).not.toBeVisible(); expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false); }
  await page.screenshot({ path: testInfo.outputPath(`inspection-${lang}.png`), fullPage: true }); expect(state.requests.length).toBe(1);
 });
}
