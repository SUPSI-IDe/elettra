import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectionPath, inspectionHash, inspectionReference, inspectionEventTarget, RESOURCE_KINDS, WORK_KINDS } from '../src/utils/inspection-target.js';
import { SupervisionWorkspace } from '../src/utils/supervision-workspace.js';
import { fetchSupervisionDetail, supervisionQuery } from '../src/api/supervision.js';
import { inspectionTranslations } from '../src/i18n/inspection.js';
import { resolveRouteSlug } from '../src/utils/route-access.js';
import { savedDetail, workId } from '../test-support/inspection-fixture.js';
const id = workId(1);
for (const kind of [...WORK_KINDS, 'users', 'events']) test(`${kind} inspection uses only its dedicated read endpoint`, async t => {
 const previous = globalThis.localStorage; globalThis.localStorage = { getItem: () => 'synthetic' }; t.after(() => { globalThis.localStorage = previous; });
 const abort = new AbortController();
 t.mock.method(globalThis, 'fetch', async (url, options) => {
  assert.equal(url, `/api/v1/supervision/${inspectionPath({ kind, id })}`); assert.equal(options.method, 'GET'); assert.equal(options.cache, 'no-store');
  assert.equal(options.body, undefined); assert.equal(options.headers.Authorization, 'Bearer synthetic');
  abort.abort(); assert.equal(options.signal.aborted, true);
  return Response.json(savedDetail(kind, id));
 });
 const detail = await fetchSupervisionDetail({ kind, id }, { signal: abort.signal }); assert.equal(detail.read_only, true);
});
test('reference navigation requires canonical matching supported supervision URLs', () => {
 const ref = { kind: 'prediction', id, available: true, detail_url: `/api/v1/supervision/runs/prediction/${id}` };
 assert.deepEqual(inspectionReference(ref), { kind: 'prediction', id });
 for (const detail_url of [`https://external.invalid/${id}`, `//external.invalid/${id}`, `/api/v1/user/runs/${id}`, `/api/v1/supervision/runs/prediction/${id}?user_id=other`, `/api/v1/supervision/runs/prediction/${workId(2)}`, `/api/v1/supervision/resources/shifts/${id}`, `/api/v1/supervision/runs/prediction/${id}/extra`, 'javascript:alert(1)']) assert.equal(inspectionReference({ ...ref, detail_url }), null);
 assert.equal(inspectionReference({ ...ref, available: false }), null);
 assert.equal(inspectionReference({ kind: 'weather-series', id, available: true, detail_url: null }), null);
 assert.deepEqual(inspectionReference({ kind: 'gtfs-trips', id, available: true, detail_url: `/api/v1/supervision/resources/auxiliary-trips/${id}` }), { kind: 'auxiliary-trips', id });
 assert.equal(inspectionEventTarget('simulation_operation', id), null);
 assert.deepEqual(inspectionEventTarget('optimization_run', id), { kind: 'optimization', id });
 for (const target of [{ kind: 'users_secret', id }, { kind: 'prediction', id: '../foreign' }, { kind: '../user', id }]) assert.throws(() => inspectionPath(target));
 assert.equal(inspectionHash({ kind: 'analysis', id, user_id: 'foreign', payload: 'private' }), `supervision-detail?kind=analysis&id=${id}`);
});
test('work list filters distinguish dated work from untimed resources and never broaden context', () => {
 const filters = { from: '2026-11-01T00:00:00Z', to: '2026-11-29T00:00:00Z', user_id: id, agency_context_source: 'unknown', skip: 20, limit: 50 };
 assert.equal(new URLSearchParams(supervisionQuery('runs', filters)).get('user_id'), id);
 assert.doesNotThrow(() => supervisionQuery('analyses', filters));
 for (const kind of RESOURCE_KINDS) { assert.throws(() => supervisionQuery(`resources/${kind}`, filters)); assert.doesNotThrow(() => supervisionQuery(`resources/${kind}`, { user_id: id, agency_context_source: 'recorded' })); }
 for (const [section, filters] of [['runs', { actor_user_id: id }], ['analyses', { kind: 'prediction' }], ['resources/unknown', {}], ['runs', { execution_context: id }]]) assert.throws(() => supervisionQuery(section, filters));
});
test('workspace restoration is scoped, cloned and memory-only across credential/role/agency boundaries', () => {
 const bookmark = new SupervisionWorkspace(), state = { tab: 'runs', lists: { runs: { skip: 20, limit: 20, kind: 'prediction' } } };
 bookmark.remember('session-user-agency-role', state); state.lists.runs.skip = 999;
 const restored = bookmark.restore('session-user-agency-role'); assert.equal(restored.lists.runs.skip, 20); restored.lists.runs.skip = 100;
 assert.equal(bookmark.restore('session-user-agency-role').lists.runs.skip, 20);
 assert.equal(bookmark.restore('different-scope'), null); assert.equal(bookmark.restore('session-user-agency-role'), null);
 bookmark.remember('', state); assert.equal(bookmark.restore(''), null);
});
test('inspection access and translations cover every supported role, kind and language', () => {
 assert.equal(resolveRouteSlug('supervision-detail', true, 'supervisor'), 'supervision-detail');
 for (const role of ['admin', 'analyst', 'viewer']) assert.equal(resolveRouteSlug('supervision-detail', true, role), 'home');
 assert.equal(resolveRouteSlug('supervision-detail', false), 'login');
 for (const lang of ['en', 'it', 'fr', 'de']) { assert.deepEqual(Object.keys(inspectionTranslations[lang]).sort(), Object.keys(inspectionTranslations.en).sort()); for (const value of Object.values(inspectionTranslations[lang])) assert.ok(typeof value === 'string' && value.trim()); }
});
for (const mutate of [data => { data.read_only = false; }, data => { data.schema_version = 2; }, data => { data.id = workId(2); }, data => { data.kind = 'analysis'; }, data => { data.results = null; }, data => { delete data.meta; }]) test('malformed details fail closed without an ordinary endpoint fallback', async t => {
 const previous = globalThis.localStorage; globalThis.localStorage = { getItem: () => 'synthetic' }; t.after(() => { globalThis.localStorage = previous; });
 const data = savedDetail('optimization', id); mutate(data); let calls = 0;
 t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json(data); });
 await assert.rejects(fetchSupervisionDetail({ kind: 'optimization', id }), /Unsupported supervision response/); assert.equal(calls, 1);
});
