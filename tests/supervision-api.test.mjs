import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchSupervision, supervisionQuery, validateSupervisionWindow, SUPERVISION_ACTIONS } from '../src/api/supervision.js';
import { monitoringTranslations } from '../src/i18n/monitoring.js';
import { supervisionResponse } from '../test-support/supervision-fixture.js';

test('consultation queries keep endpoint-specific scope, literal searches and explicit UTC bounds', () => {
  const params = new URLSearchParams(supervisionQuery('events', { from: '2026-11-01T00:00:00+01:00', to: '2026-11-29T00:00:00Z', actor_user_id: 'actor', agency_id: 'work', category: 'security', action: 'auth.login_failed', skip: 20, limit: 50 }));
  assert.equal(params.get('actor_user_id'), 'actor'); assert.equal(params.get('user_id'), null);
  assert.equal(params.get('from'), '2026-11-01T00:00:00+01:00');
  assert.equal(new URLSearchParams(supervisionQuery('users', { q: '%_ A&B + name', skip: 0, limit: 100 })).get('q'), '%_ A&B + name');
  for (const [section, filters] of [['users', { from: '2026-11-01T00:00:00Z' }], ['agencies', { agency_id: 'agency' }], ['overview', { user_id: 'user' }], ['events', { password: 'private' }], ['../users', {}], ['users', { limit: 200 }], ['users', { skip: -1 }], ['users', { q: 'x'.repeat(101) }], ['users', { q: '\0' }]]) assert.throws(() => supervisionQuery(section, filters));
});
test('date windows reject ambiguous, reversed and unbounded intervals', () => {
  for (const window of [{ from: '2026-11-01T00:00' }, { from: 'bad' }, { from: '2026-11-29T12:00:00Z', to: '2026-11-29T12:00:00Z' }, { from: '2024-01-01T00:00:00Z', to: '2026-01-01T00:00:00Z' }]) assert.throws(() => validateSupervisionWindow(window));
  assert.doesNotThrow(() => validateSupervisionWindow({ from: '2024-01-01T00:00:00Z', to: '2025-01-01T00:00:00Z' }));
});
test('all monitoring messages and registered actions are translated', () => {
  const keys = Object.keys(monitoringTranslations.en).sort();
  for (const lang of ['en', 'it', 'de', 'fr']) {
    assert.deepEqual(Object.keys(monitoringTranslations[lang]).sort(), keys);
    for (const action of SUPERVISION_ACTIONS) assert.ok(monitoringTranslations[lang][`monitor.${action}`]);
    for (const value of Object.values(monitoringTranslations[lang])) assert.ok(value.trim());
  }
});
for (const section of ['overview', 'users', 'agencies', 'sessions', 'events']) test(`${section} uses the current credential, GET, no-store and caller cancellation`, async t => {
  const original = globalThis.localStorage;
  globalThis.localStorage = { getItem: () => 'synthetic-session' };
  t.after(() => { globalThis.localStorage = original; });
  const controller = new AbortController();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, `/api/v1/supervision/${section}`);
    assert.equal(options.method, 'GET'); assert.equal(options.cache, 'no-store'); assert.equal(options.body, undefined);
    assert.equal(options.headers.Authorization, 'Bearer synthetic-session');
    controller.abort(); assert.equal(options.signal.aborted, true);
    return Response.json(supervisionResponse(section));
  });
  const payload = await fetchSupervision(section, {}, { signal: controller.signal });
  assert.equal(payload.meta.schema_version, 1);
});
test('failed and malformed responses never become empty successful snapshots or retain raw errors', async t => {
  const previous = globalThis.localStorage;
  globalThis.localStorage = { getItem: () => 'synthetic-session' };
  t.after(() => { globalThis.localStorage = previous; });
  for (const status of [401, 403, 422, 503]) {
    t.mock.method(globalThis, 'fetch', async () => Response.json({ detail: { message: 'PRIVATE-CANARY', input: 'PRIVATE-CANARY' } }, { status }));
    await assert.rejects(fetchSupervision('overview'), error => error.status === status && !JSON.stringify(error).includes('PRIVATE-CANARY') && !error.message.includes('PRIVATE-CANARY'));
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  await assert.rejects(fetchSupervision('overview'), /Unsupported supervision response/);
});
for (const status of [401, 403, 422, 503]) test(`HTTP ${status} preserves status without exposing raw validation data`, async t => {
  const original = globalThis.localStorage; globalThis.localStorage = { getItem: () => 'test' };
  t.after(() => { globalThis.localStorage = original; });
  t.mock.method(globalThis, 'fetch', async () => Response.json({ detail: [{ input: 'SECRET-CANARY', msg: 'SECRET-CANARY' }] }, { status }));
  await assert.rejects(fetchSupervision('users'), error => error.status === status && !JSON.stringify(error).includes('SECRET') && !error.message.includes('SECRET'));
});
test('invalid version, missing coverage or inconsistent counters are unavailable rather than fabricated zeros', async t => {
  const original = globalThis.localStorage; globalThis.localStorage = { getItem: () => 'test' };
  t.after(() => { globalThis.localStorage = original; });
  for (const change of [data => { delete data.login_successes; }, data => { data.meta.schema_version = 2; }, data => { data.meta.coverage = {}; }, data => { data.prediction_runs.total = 800; }]) {
    const data = supervisionResponse('overview'); change(data);
    t.mock.method(globalThis, 'fetch', async () => Response.json(data));
    await assert.rejects(fetchSupervision('overview'), /Unsupported supervision response/);
    t.mock.restoreAll();
  }
});
