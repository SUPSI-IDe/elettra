import { clickSupervisionSection } from '../../test-support/supervision-navigation.js';
import { test, expect } from '@playwright/test';
import { assertOwnedStack, loadManifest, sql } from '../../test-support/live-integration.js';
import { captchaTestToken, mockTurnstile } from '../../test-support/turnstile-fixture.js';

const data = loadManifest(), base = data.base_url, api = '/api/v1/supervision';
const content = page => page.locator('[data-inspect="content"]');
const panel = page => page.locator('[data-monitor="panel"]');
const rows = page => page.locator('[data-monitor="output"] tbody tr');
const states = new WeakMap();
const bearer = token => ({ Authorization: `Bearer ${token}` });
async function login(request, name, extra = {}) {
  const user = data.users[name];
  const response = await request.post(`${base}/auth/login`, { data: { email: user.email, password: user.password, ...extra } });
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()).access_token;
}
async function browserSession(context, token) {
  await context.addInitScript(token => localStorage.setItem('access_token', token), token);
}
async function tab(page, name) {
  await clickSupervisionSection(page, name);
  await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
}
function detailCount() { return +sql(data, "SELECT count(*) FROM audit_events WHERE action='supervision.detail_viewed'"); }
function businessFingerprint() {
  const tables = sql(data, "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('users','audit_events','auth_sessions','auth_attempt_counters') ORDER BY tablename").split('\n');
  if (!tables.every(name => /^[a-z_]+$/.test(name))) throw new Error('Unexpected isolated table name.');
  return sql(data, `SELECT md5(coalesce(string_agg(value, '|' ORDER BY value), '')) FROM (${tables.map(table => `SELECT '${table}:' || row_to_json(t)::text AS value FROM ${table} t`).join(' UNION ALL ')}) snapshot`);
}

test.beforeAll(async () => { await assertOwnedStack(data); });
test.beforeEach(async ({ page, context }) => {
  const state = { failed: [], errors: [], unexpectedApi: [], allowedApi: null, allow503: false };
  states.set(page, state);
  await context.addInitScript(() => {
    localStorage.setItem('elettra_lang', 'en');
    localStorage.setItem('elettra.usageNotice.dismissed.v1', 'true');
  });
  page.on('pageerror', error => state.errors.push(error.message));
  page.on('requestfailed', request => {
    if (request.url().startsWith(base) && request.failure()?.errorText !== 'net::ERR_ABORTED') state.failed.push(request.url() + ' ' + request.failure()?.errorText);
  });
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin !== base) return;
    if (response.status() >= 500 && !(state.allow503 && response.status() === 503)) state.failed.push(`${response.status()} ${url.pathname}`);
  });
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (state.allowedApi && (path.startsWith('/api/') || path.startsWith('/auth/')) && !state.allowedApi(path, request.method())) state.unexpectedApi.push(`${request.method()} ${path}`);
  });
});
test.afterEach(async ({ page }) => {
  const state = states.get(page);
  expect(state.failed).toEqual([]);
  expect(state.errors).toEqual([]);
  expect(state.unexpectedApi).toEqual([]);
});

test('registration requires verified CAPTCHA and persists an attributed account event', async ({ request }, info) => {
  const runtime = await request.get(`${base}/elettra/runtime-config.json`);
  expect(runtime.status()).toBe(200);
  expect((await runtime.json()).TURNSTILE_MODE).toBe('local');
  expect(await runtime.text()).not.toContain('SECRET');
  expect((await request.get(`${base}/api/v1/version`)).status()).toBe(200);
  const email = `registered-${info.project.name}@integration.example.com`;
  const payload = { company_id: data.agencies.beta, full_name: 'Integration registered', email, password: data.users.owner.password };
  expect((await request.post(`${base}/auth/register`, { data: payload })).status()).toBe(422);
  expect((await request.post(`${base}/auth/register`, { data: { ...payload, captcha_token: 'invalid-provider-token' } })).status()).toBe(403);
  expect(sql(data, `SELECT count(*) FROM users WHERE email='${email}'`)).toBe('0');
  const registered = await request.post(`${base}/auth/register`, { data: { ...payload, captcha_token: captchaTestToken } });
  expect(registered.status(), await registered.text()).toBe(200);
  const user = await registered.json();
  expect(user.role).toBe('analyst');
  const events = JSON.parse(sql(data, `SELECT coalesce(json_agg(t), '[]') FROM (SELECT actor_kind,owner_user_id,resource_agency_id,metadata FROM audit_events WHERE action='account.created' AND owner_user_id='${user.id}') t`));
  expect(events).toEqual([expect.objectContaining({ actor_kind: 'anonymous', owner_user_id: user.id, resource_agency_id: data.agencies.beta, metadata: { captcha_verified: true } })]);
  expect(sql(data, 'SELECT row_to_json(t) FROM audit_events t')).not.toContain(captchaTestToken);
});

test('real failure counters challenge the UI and successful verification restores login', async ({ request, page }) => {
  const user = data.users.challenge;
  for (let i = 0; i < 3; i++) expect((await request.post(`${base}/auth/login`, { data: { email: user.email, password: 'wrong-password' } })).status()).toBe(401);
  const denied = await request.post(`${base}/auth/login`, { data: { email: user.email, password: user.password } });
  expect(denied.status()).toBe(403);
  expect((await denied.json()).detail.code).toBe('captcha_required');
  expect((await request.post(`${base}/auth/login`, { data: { email: user.email, password: user.password, captcha_token: 'invalid' } })).status()).toBe(403);
  await mockTurnstile(page); // Only the external provider widget is doubled.
  await page.goto('./#login');
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill(user.password);
  await page.locator('[data-action="submit-login"]').click();
  await expect(page.locator('[data-role="login-captcha"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.captchaInstances?.length ?? 0)).toBeGreaterThan(0);
  await page.evaluate(token => window.captchaInstances.at(-1).options.callback(token), captchaTestToken);
  const accepted = page.waitForResponse(response => response.url() === `${base}/auth/login` && response.status() === 200);
  await page.locator('[data-action="submit-login"]').click();
  await accepted;
  await expect(page.locator('.home-page')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBeTruthy();
  expect(sql(data, `SELECT count(*) FROM audit_events WHERE action='auth.login_succeeded' AND owner_user_id='${user.id}' AND metadata->>'captcha_verified'='true'`)).not.toBe('0');
  await login(request, 'challenge'); // SQL failure window was reset by the verified login.
});

test('the supervisor logs in through the compiled UI and filters real users, sessions and agencies', async ({ page }) => {
  const user = data.users.supervisor;
  await page.goto('./#login');
  await page.locator('#login-email').fill(user.email);
  await page.locator('#login-password').fill(user.password);
  await page.locator('[data-action="submit-login"]').click();
  await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('[data-metric="active"] strong')).toBeVisible();
  await tab(page, 'users');
  await page.locator('[data-monitor="list-filters"] [name="q"]').fill(data.users.owner.email);
  await page.locator('[data-monitor="list-filters"] button').click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText(data.users.owner.email);
  await rows(page).getByRole('button', { name: 'Sessions', exact: true }).click();
  await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
  await tab(page, 'agencies');
  await expect(rows(page)).toHaveCount(2);
  await rows(page).filter({ hasText: 'Integration Beta' }).getByRole('button').click();
  await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('[data-monitor="agency-label"]')).toContainText('Integration Beta');
  await tab(page, 'runs');
  await expect(rows(page)).toHaveCount(0);
});

test('all saved work is read-only across API and UI, sanitized and audited once per detail', async ({ request, context, page }) => {
  const token = await login(request, 'supervisor');
  await browserSession(context, token);
  const state = states.get(page);
  state.allowedApi = (path, method) => method === 'GET' && (path === '/auth/me' || path === '/api/v1/version' || path.startsWith(api + '/'));
  const before = businessFingerprint(), count = detailCount();
  const details = [
    ['prediction', data.ids.prediction, `runs/prediction/${data.ids.prediction}`],
    ['optimization', data.ids.optimization, `runs/optimization/${data.ids.optimization}`],
    ['analysis', data.ids.analysis, `analyses/${data.ids.analysis}`],
    ...[['bus-models', 'model'], ['buses', 'bus'], ['depots', 'depot'], ['shifts', 'shift'], ['auxiliary-trips', 'aux'], ['gtfs-routes', 'route']]
      .map(([kind, key]) => [kind, data.ids[key], `resources/${kind}/${data.ids[key]}`]),
    ['users', data.users.owner.id, `users/${data.users.owner.id}`], ['events', data.ids.event, `events/${data.ids.event}`],
  ];
  for (const [, , path] of details) {
    const response = await request.get(`${base}${api}/${path}`, { headers: bearer(token) });
    expect(response.status(), `${path}: ${await response.text()}`).toBe(200);
    expect(response.headers()['cache-control']).toBe('private, no-store');
    expect((await response.json()).read_only).toBe(true);
    expect(await response.text()).not.toContain(data.canary);
    expect(await response.text()).not.toContain('password_hash');
  }
  expect(detailCount()).toBe(count + details.length);
  await page.goto('./#supervision');
  await expect(panel(page)).toHaveAttribute('aria-busy', 'false');
  await tab(page, 'runs');
  await expect(rows(page)).toHaveCount(3);
  await page.locator('[name="kind"]').selectOption('prediction');
  await page.locator('[name="status"]').selectOption('completed');
  await page.locator('[data-monitor="list-filters"] button').click();
  await expect(rows(page)).toHaveCount(1);
  await rows(page).getByRole('button', { name: 'Details', exact: true }).click();
  await expect(content(page)).toHaveAttribute('aria-busy', 'false');
  await expect(content(page)).toContainText(data.users.owner.id);
  const afterLoad = detailCount();
  expect(afterLoad).toBe(count + details.length + 1);
  await page.locator('.language-select').selectOption('it');
  const summaries = content(page).locator('summary');
  if (await summaries.count()) await summaries.first().click();
  expect(detailCount()).toBe(afterLoad);
  expect(await content(page).innerText()).not.toContain(data.canary);
  expect(await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))).not.toContain('Integration saved model');
  expect(businessFingerprint()).toBe(before);
  expect(sql(data, "SELECT has_table_privilege('elettra_live_runtime','public.audit_events','UPDATE')")).toBe('f');
});

test('ordinary roles cannot inspect supervision and the supervisor cannot modify or compute work', async ({ request, context, page }) => {
  for (const role of ['owner', 'viewer', 'admin']) {
    const token = await login(request, role);
    expect((await request.get(`${base}${api}/overview`, { headers: bearer(token) })).status()).toBe(403);
    expect((await request.get(`${base}${api}/runs/prediction/${data.ids.prediction}`, { headers: bearer(token) })).status()).toBe(403);
  }
  const owner = await login(request, 'owner');
  await browserSession(context, owner);
  await context.addInitScript(() => localStorage.setItem('user_role', 'supervisor'));
  await page.goto(`./#supervision-detail?kind=prediction&id=${data.ids.prediction}`);
  await expect(page.locator('.home-page')).toBeVisible();
  await expect(page.locator('.supervision-detail-page')).toHaveCount(0);
  const supervisor = await login(request, 'supervisor'), before = businessFingerprint();
  const checks = [
    ['put', `/api/v1/user/bus-models/${data.ids.model}`, { description: 'Forbidden mutation' }],
    ['delete', `/api/v1/user/bus-models/${data.ids.model}`, undefined],
    ['post', '/api/v1/simulation/prediction-runs/', {}],
    ['post', '/api/v1/simulation/optimization-runs/', {}],
    ['post', '/api/v1/user/depots/', { name: 'Forbidden depot', user_id: data.users.supervisor.id, latitude: 46, longitude: 8 }],
  ];
  for (const [method, path, payload] of checks) {
    const response = await request[method](`${base}${path}`, { headers: bearer(supervisor), ...(payload ? { data: payload } : {}) });
    expect(response.status(), await response.text()).toBe(403);
  }
  expect(businessFingerprint()).toBe(before);
  const other = await login(request, 'other');
  expect([403, 404]).toContain((await request.get(`${base}/api/v1/user/bus-models/${data.ids.model}`, { headers: bearer(other) })).status());
});

test('real owner CRUD produces committed events with actor, agency and session attribution', async ({ request }) => {
  const token = await login(request, 'owner'), headers = bearer(token);
  const created = await request.post(`${base}/api/v1/user/bus-models/`, { headers, data: {
    user_id: data.users.owner.id, name: 'Integration created model', specs: { bus_length_m: 12, empty_weight_kg: 11000,
      battery_pack_size_kwh: 100, battery_pack_weight_kg: 650, min_battery_packs: 1, max_battery_packs: 4, max_passengers: 80 },
  } });
  expect(created.status(), await created.text()).toBe(200);
  const id = (await created.json()).id;
  expect((await request.put(`${base}/api/v1/user/bus-models/${id}`, { headers, data: { description: 'Private description absent from audit' } })).status()).toBe(200);
  expect((await request.delete(`${base}/api/v1/user/bus-models/${id}`, { headers })).status()).toBe(200);
  const events = JSON.parse(sql(data, `SELECT json_agg(t ORDER BY recorded_at) FROM (SELECT action,actor_user_id,owner_user_id,resource_agency_id,session_id,metadata,recorded_at FROM audit_events WHERE resource_id='${id}' AND action LIKE 'work.%') t`));
  expect(events.map(event => event.action)).toEqual(['work.created', 'work.updated', 'work.deleted']);
  for (const event of events) {
    expect(event).toMatchObject({ actor_user_id: data.users.owner.id, owner_user_id: data.users.owner.id, resource_agency_id: data.agencies.alpha });
    expect(event.session_id).toBeTruthy();
  }
  expect(JSON.stringify(events)).not.toContain('Private description');
  const supervisor = await login(request, 'supervisor');
  const response = await request.get(`${base}${api}/events`, { headers: bearer(supervisor), params: { user_id: data.users.owner.id, action: 'work.deleted' } });
  expect(response.status()).toBe(200);
  expect((await response.json()).items.some(event => event.resource_id === id)).toBe(true);
});

test('audit storage failure withholds private UI data and Retry succeeds after recovery', async ({ request, context, page }) => {
  const token = await login(request, 'supervisor');
  await browserSession(context, token);
  const before = detailCount(), fingerprint = businessFingerprint();
  states.get(page).allow503 = true;
  sql(data, 'REVOKE INSERT ON public.audit_events FROM elettra_audit_writer');
  try {
    await page.goto(`./#supervision-detail?kind=prediction&id=${data.ids.prediction}`);
    await expect(content(page).getByRole('alert')).toBeVisible();
    expect(await content(page).innerText()).not.toContain(data.users.owner.id);
    expect(detailCount()).toBe(before);
  } finally {
    sql(data, 'GRANT INSERT ON public.audit_events TO elettra_audit_writer');
  }
  await content(page).getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(content(page)).toContainText(data.users.owner.id);
  expect(detailCount()).toBe(before + 1);
  expect(businessFingerprint()).toBe(fingerprint);
});

test('missing saved resources stay unavailable and never trigger business or calculation requests', async ({ request, context, page }) => {
  const token = await login(request, 'supervisor');
  await browserSession(context, token);
  states.get(page).allowedApi = (path, method) => method === 'GET' && (path === '/auth/me' || path === '/api/v1/version' || path.startsWith(api + '/'));
  const before = businessFingerprint();
  await page.goto(`./#supervision-detail?kind=analysis&id=${data.ids.deleted}`);
  await expect(content(page).getByRole('alert')).toBeVisible();
  await expect(content(page).getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
  await page.goto(`./#supervision-detail?kind=prediction&id=${data.ids.pending}`);
  await expect(content(page)).toHaveAttribute('aria-busy', 'false');
  await expect(content(page).getByRole('alert')).toHaveCount(0);
  expect(businessFingerprint()).toBe(before);
});

test('logout rejects token replay and password changes revoke both real device sessions', async ({ request, context, page }) => {
  const first = await login(request, 'sessions'), second = await login(request, 'sessions');
  expect((await request.post(`${base}/auth/logout`, { headers: bearer(first) })).status()).toBe(200);
  expect((await request.get(`${base}/auth/me`, { headers: bearer(first) })).status()).toBe(401);
  expect((await request.get(`${base}/auth/me`, { headers: bearer(second) })).status()).toBe(200);
  const third = await login(request, 'sessions');
  await browserSession(context, third);
  await page.goto('./#settings');
  await expect(page.locator('[data-role="session-role"]')).toContainText('Analyst');
  const changed = 'Changed-Secure_6Nz2!';
  const response = await request.put(`${base}/auth/me/password`, { headers: bearer(second), data: { current_password: data.users.sessions.password, new_password: changed } });
  expect(response.status(), await response.text()).toBe(200);
  try {
    for (const token of [second, third]) expect((await request.get(`${base}/auth/me`, { headers: bearer(token) })).status()).toBe(401);
    await page.reload();
    await expect(page.locator('.login-page')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('access_token'))).toBeNull();
  } finally {
    const updated = await login(request, 'sessions', { password: changed });
    expect((await request.put(`${base}/auth/me/password`, { headers: bearer(updated), data: { current_password: changed, new_password: data.users.sessions.password } })).status()).toBe(200);
  }
});


test('global supervisor profile and preserved historical analysis use no account-agency lookup and conserve stored data', async ({ request, context, page }) => {
  const token=await login(request,'supervisor'), auth=bearer(token), state=states.get(page);
  state.allowedApi=(path,method)=>(method==='GET' && (path==='/auth/me' || path==='/api/v1/version' || path.startsWith(api+'/'))) || (method==='PUT' && path==='/auth/me');
  const original=await (await request.get(`${base}/auth/me`,{headers:auth})).json();
  expect(original.company_id).toBeNull();expect(original.role).toBe('supervisor');
  const before=businessFingerprint();
  const userHash=()=>sql(data,`SELECT md5((to_jsonb(t)-'full_name')::text) FROM users t WHERE id='${original.id}'`);
  const otherUsers=()=>sql(data,`SELECT md5(coalesce(string_agg(row_to_json(t)::text,'|' ORDER BY id),'')) FROM users t WHERE id<>'${original.id}'`);
  const originalHash=userHash(), others=otherUsers();
  await browserSession(context,token);
  await page.goto('./#supervision');await expect(panel(page)).toHaveAttribute('aria-busy','false');
  await expect(page.locator('[data-role="user-company"]')).toHaveText('Global supervision');
  await page.locator('.user-menu-toggle').click();await page.locator('[data-action="account-settings"]').click();
  await expect(page.locator('#settings-name')).toBeEnabled();
  await expect(page.locator('#settings-agency')).toBeHidden();await expect(page.locator('[data-role="settings-scope"]')).toBeVisible();
  try {
    await page.locator('#settings-name').fill('Global monitored supervisor');
    await page.locator('[data-form="profile-settings"] button[type="submit"]').click();
    await expect(page.locator('.user-name')).toHaveText('Global monitored supervisor');
    await page.goto(`./#supervision-detail?kind=analysis&id=${data.ids.supervisor_analysis}`);
    await expect(content(page)).toHaveAttribute('aria-busy','false');
    await expect(content(page)).toContainText('Integration Alpha');
    await expect(content(page).locator('[data-inspection-section="provenance"]')).toBeVisible();
    for(const lang of ['it','fr','de','en']) {
      await page.locator('.language-select').selectOption(lang);
      await expect(content(page).locator('[data-inspection-section="provenance"]')).toContainText('Integration Alpha');
    }
    const saved=await request.get(`${base}${api}/analyses/${data.ids.supervisor_analysis}`,{headers:auth});
    const body=await saved.json();expect(body.agency_context_source).toBe('preserved_before_global_scope');
    expect(body.results).toEqual({results:{energy:42}});
    expect(userHash()).toBe(originalHash);expect(otherUsers()).toBe(others);expect(businessFingerprint()).toBe(before);
  } finally {
    expect((await request.put(`${base}/auth/me`,{headers:auth,data:{full_name:original.full_name,email:original.email}})).status()).toBe(200);
  }
});
