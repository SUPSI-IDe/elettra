import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSupervisionAgencies, clearSupervisionAgencyCache } from '../src/api/supervision-agencies.js';
const catalog = { schema_version: 1, items: [{ id: 'agency', name: 'Agency name' }] };
const session = t => {
  const original = globalThis.localStorage; let token = 'session-one';
  globalThis.localStorage = { getItem: () => token };
  clearSupervisionAgencyCache();
  t.after(() => { clearSupervisionAgencyCache(); globalThis.localStorage = original; });
  return value => { token = value; };
};

test('one complete lightweight directory is shared by concurrent and later callers', async t => {
  session(t); let reads = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    ++reads; assert.equal(url, '/api/v1/supervision/agency-options');
    assert.equal(options.headers.Authorization, 'Bearer session-one');
    assert.equal(options.method, 'GET'); assert.equal(options.cache, 'no-store');
    return Response.json(catalog);
  });
  const [a, b] = await Promise.all([loadSupervisionAgencies(), loadSupervisionAgencies()]);
  assert.deepEqual(a, catalog.items); assert.equal(a, b);
  assert.equal(await loadSupervisionAgencies(), a); assert.equal(reads, 1);
});

test('failed and malformed catalogs are never cached and raw errors remain private', async t => {
  session(t);
  for (const payload of [null, {}, { schema_version: 2, items: [] }, { schema_version: 1, items: [{}] }]) {
    t.mock.method(globalThis, 'fetch', async () => Response.json(payload));
    await assert.rejects(loadSupervisionAgencies(), /Unsupported supervision response/); t.mock.restoreAll();
  }
  for (const status of [401, 403, 503]) {
    t.mock.method(globalThis, 'fetch', async () => Response.json({ detail: 'PRIVATE-CANARY' }, { status }));
    await assert.rejects(loadSupervisionAgencies(), e => e.status === status && !e.message.includes('PRIVATE-CANARY'));
    t.mock.restoreAll();
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json(catalog));
  assert.deepEqual(await loadSupervisionAgencies(), catalog.items);
});

test('credential changes abort old requests and late results cannot replace the new session catalog', async t => {
  const change = session(t); let release, oldSignal, reads = 0;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    ++reads;
    if (reads === 1) { oldSignal = options.signal; await new Promise(resolve => { release = resolve; }); }
    return Response.json(catalog);
  });
  const old = loadSupervisionAgencies();
  const rejected = assert.rejects(old, e => e.name === 'AbortError');
  change('session-two'); const current = await loadSupervisionAgencies();
  assert.equal(oldSignal.aborted, true); release(); await rejected;
  assert.equal(await loadSupervisionAgencies(), current); assert.equal(reads, 2);
});

test('logout clears the catalog and unauthenticated callers cannot reuse it', async t => {
  const change = session(t); let reads = 0;
  t.mock.method(globalThis, 'fetch', async () => { ++reads; return Response.json(catalog); });
  await loadSupervisionAgencies(); clearSupervisionAgencyCache();
  change(''); await assert.rejects(loadSupervisionAgencies(), e => e.status === 401);
  change('session-one'); await loadSupervisionAgencies(); assert.equal(reads, 2);
});
