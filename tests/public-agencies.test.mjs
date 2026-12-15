import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchPublicAgencyOptions, loadPublicAgencies, clearPublicAgencyCache, PublicAgencyError } from '../src/api/public-agencies.js';
const id = 'a1111111-b111-4111-8111-c11111111111';
const agency = { id, agency_name: 'Trasporti Pubblici', gtfs_agency_id: 'TPL' };
const payload = (items = [agency]) => ({ schema_version: 1, items });
const setup = t => { clearPublicAgencyCache(); t.after(clearPublicAgencyCache); };
const invalid = e => e instanceof PublicAgencyError && e.code === 'public_agencies_invalid_response';

test('public client uses one canonical GET without cookies, token, body or search parameters', async t => {
  setup(t); const previous = globalThis.localStorage;
  globalThis.localStorage = { getItem() { throw new Error('Public metadata must not inspect identity'); } };
  t.after(() => { globalThis.localStorage = previous; });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/v1/agency/agency-options');
    assert.equal(options.method, 'GET'); assert.equal(options.credentials, 'omit');
    assert.deepEqual(options.headers, { accept: 'application/json' });
    assert.equal(options.body, undefined); assert.equal(options.cache, undefined);
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json(payload());
  });
  assert.deepEqual(await fetchPublicAgencyOptions(), [agency]);
});

test('concurrent and later callers share one immutable snapshot independently of login/logout', async t => {
  setup(t); let reads = 0, release;
  t.mock.method(globalThis, 'fetch', async () => { ++reads; await new Promise(resolve => { release = resolve; }); return Response.json(payload()); });
  const a = loadPublicAgencies(), b = loadPublicAgencies(); release();
  const [first, second] = await Promise.all([a, b]);
  assert.equal(first, second); assert.equal(await loadPublicAgencies(), first); assert.equal(reads, 1);
  assert.throws(() => first.push(agency), TypeError); assert.throws(() => { first[0].agency_name = 'Tainted'; }, TypeError);
  assert.equal((await loadPublicAgencies())[0].agency_name, agency.agency_name);
});

test('a missing required agency revalidates the snapshot once for concurrent callers', async t => {
  setup(t);
  let reads = 0;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    reads++;
    if (reads === 1) return Response.json(payload([]));
    assert.equal(options.cache, 'no-cache');
    return Response.json(payload());
  });
  const lookup = () => loadPublicAgencies({ requiredAgencyId: id });
  assert.deepEqual(await lookup(), []);
  const [first, second] = await Promise.all([lookup(), lookup()]);
  assert.deepEqual(first, [agency]);
  assert.equal(second, first);
  assert.equal(await lookup(), first);
  assert.equal(reads, 2);
});

test('extra fields are discarded, UUIDs normalized, and names are retained as literal text', async t => {
  setup(t); const literal = '<svg onload="alert(1)">';
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ...payload([{ ...agency, id: id.toUpperCase(), agency_name: literal, password: 'PRIVATE-CANARY' }]), private: 'PRIVATE-CANARY' }));
  const items = await loadPublicAgencies();
  assert.deepEqual(items, [{ ...agency, agency_name: literal }]);
  assert.ok(!JSON.stringify(items).includes('PRIVATE-CANARY'));
});

for (const [index, data] of [null, {}, [], { schema_version: 2, items: [] }, payload(null), payload([null]),
  payload([{ ...agency, id: 'invalid' }]), payload([{ ...agency, agency_name: null }]), payload([{ ...agency, gtfs_agency_id: 5 }]),
  payload([{ ...agency, agency_name: 'x'.repeat(4097) }]), payload([agency, { ...agency, id: id.toUpperCase() }]), payload(Array(20001).fill(agency))].entries()) {
  test(`invalid catalog variant ${index + 1} never enters cache`, async t => {
    setup(t); let reads = 0;
    t.mock.method(globalThis, 'fetch', async () => Response.json(++reads === 1 ? data : payload()));
    await assert.rejects(loadPublicAgencies(), invalid);
    assert.deepEqual(await loadPublicAgencies(), [agency]); assert.equal(reads, 2);
  });
}

test('valid empty directory is cached, while malformed JSON is not', async t => {
  setup(t); let reads = 0;
  t.mock.method(globalThis, 'fetch', async () => ++reads === 1 ? new Response('<html>PRIVATE-CANARY</html>') : Response.json(payload([])));
  await assert.rejects(loadPublicAgencies(), e => invalid(e) && !e.message.includes('PRIVATE-CANARY'));
  assert.deepEqual(await loadPublicAgencies(), []); assert.deepEqual(await loadPublicAgencies(), []); assert.equal(reads, 2);
});

test('declared and streamed oversized responses are cancelled and never cached', async t => {
  setup(t);
  for (const declared of [true, false]) {
    let cancelled = false;
    const body = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(declared ? 1 : 8 * 1024 * 1024 + 1)); }, cancel() { cancelled = true; } });
    t.mock.method(globalThis, 'fetch', async () => new Response(body, { headers: declared ? { 'Content-Length': String(8 * 1024 * 1024 + 1) } : {} }));
    await assert.rejects(loadPublicAgencies(), invalid); assert.equal(cancelled, true); t.mock.restoreAll();
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json(payload()));
  assert.deepEqual(await loadPublicAgencies(), [agency]);
});

test('streamed UTF-8 names survive chunk boundaries, invalid encoding is rejected', async t => {
  setup(t); const expected = { ...agency, agency_name: 'Zürich – società elettrica' };
  const bytes = new TextEncoder().encode(JSON.stringify(payload([expected])));
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({ start(controller) {
    for (const byte of bytes) controller.enqueue(new Uint8Array([byte])); controller.close();
  } })));
  assert.deepEqual(await loadPublicAgencies(), [expected]); clearPublicAgencyCache();
  t.mock.restoreAll(); t.mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array([0xff])));
  await assert.rejects(loadPublicAgencies(), invalid);
});

test('text limits count Unicode characters like the backend and preserve legacy empty text', async t => {
  setup(t);
  const rows = [{ ...agency, agency_name: '🚌'.repeat(4096), gtfs_agency_id: '' },
    { ...agency, id: '00000000-0000-0000-0000-000000000000', agency_name: '' }];
  t.mock.method(globalThis, 'fetch', async () => Response.json(payload(rows)));
  assert.deepEqual(await loadPublicAgencies(), rows); clearPublicAgencyCache();
  t.mock.restoreAll(); t.mock.method(globalThis, 'fetch', async () => Response.json(payload([{ ...agency, agency_name: '🚌'.repeat(4097) }])));
  await assert.rejects(loadPublicAgencies(), invalid);
});

for (const status of [401, 403, 404, 422, 500, 503]) test(`HTTP ${status} preserves status but does not read or retain raw errors`, async t => {
  setup(t); let reads = 0;
  t.mock.method(globalThis, 'fetch', async () => ++reads === 1 ? new Response('PRIVATE-CANARY', { status }) : Response.json(payload()));
  await assert.rejects(loadPublicAgencies(), e => e.status === status && !JSON.stringify(e).includes('PRIVATE-CANARY'));
  assert.deepEqual(await loadPublicAgencies(), [agency]); assert.equal(reads, 2);
});

test('429 Retry-After is respected without automatic retries and refreshes the remaining seconds', async t => {
  setup(t); let now = 100000, reads = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async () => ++reads === 1 ? new Response('PRIVATE-CANARY', { status: 429, headers: { 'Retry-After': '37' } }) : Response.json(payload()));
  await assert.rejects(loadPublicAgencies(), e => e.status === 429 && e.retryAfterSeconds === 37);
  now += 1000;
  await assert.rejects(loadPublicAgencies(), e => e.status === 429 && e.retryAfterSeconds === 36);
  assert.equal(reads, 1); now += 36000;
  assert.deepEqual(await loadPublicAgencies(), [agency]); assert.equal(reads, 2);
});

test('503 HTTP-date Retry-After is honored, invalid 429 headers have a bounded fallback', async t => {
  setup(t); const now = 100000; t.mock.method(Date, 'now', () => now);
  for (const [status, value, seconds] of [[503, new Date(now + 5000).toUTCString(), 5], [429, 'invalid', 1], [429, '999999999999999999', 3600]]) {
    clearPublicAgencyCache(); t.mock.method(globalThis, 'fetch', async () => new Response('', { status, headers: { 'Retry-After': value } }));
    await assert.rejects(loadPublicAgencies(), e => e.status === status && e.retryAfterSeconds === seconds); t.mock.restoreAll();
    t.mock.method(Date, 'now', () => now);
  }
});

test('one cancelled caller does not cancel the shared request or other callers', async t => {
  setup(t); let release, upstreamSignal;
  t.mock.method(globalThis, 'fetch', async (_url, options) => { upstreamSignal = options.signal; await new Promise(resolve => { release = resolve; }); return Response.json(payload()); });
  const controller = new AbortController();
  const first = loadPublicAgencies({ signal: controller.signal }), second = loadPublicAgencies();
  const rejected = assert.rejects(first, e => e.name === 'AbortError'); controller.abort(); await rejected;
  assert.equal(upstreamSignal.aborted, false); release(); assert.deepEqual(await second, [agency]);
  assert.deepEqual(await loadPublicAgencies(), [agency]);
});

test('pre-cancelled callers do not start a request or receive cached data', async t => {
  setup(t); let reads = 0;
  t.mock.method(globalThis, 'fetch', async () => { ++reads; return Response.json(payload()); });
  const controller = new AbortController(); controller.abort();
  await assert.rejects(loadPublicAgencies({ signal: controller.signal }), e => e.name === 'AbortError'); assert.equal(reads, 0);
  await loadPublicAgencies();
  await assert.rejects(loadPublicAgencies({ signal: controller.signal }), e => e.name === 'AbortError'); assert.equal(reads, 1);
});

test('explicit invalidation aborts old loads and late results cannot replace a new directory', async t => {
  setup(t); let reads = 0, release, oldSignal;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    if (++reads === 1) { oldSignal = options.signal; await new Promise(resolve => { release = resolve; }); return Response.json(payload()); }
    return Response.json(payload([{ ...agency, agency_name: 'Fresh' }]));
  });
  const old = loadPublicAgencies(), rejected = assert.rejects(old, e => e.name === 'AbortError');
  clearPublicAgencyCache(); const current = await loadPublicAgencies();
  assert.equal(oldSignal.aborted, true); release(); await rejected;
  assert.equal((await loadPublicAgencies()), current); assert.equal(current[0].agency_name, 'Fresh'); assert.equal(reads, 2);
});

test('network failures and timeouts are sanitized, not cached, and permit retry', async t => {
  setup(t);
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('PRIVATE-CANARY'); });
  await assert.rejects(loadPublicAgencies(), e => e.code === 'public_agencies_unavailable' && !e.message.includes('PRIVATE-CANARY'));
  t.mock.restoreAll();
  const expired = new AbortController(); expired.abort(new DOMException('PRIVATE-CANARY', 'TimeoutError'));
  t.mock.method(AbortSignal, 'timeout', () => expired.signal);
  t.mock.method(globalThis, 'fetch', async (_url, options) => { throw options.signal.reason; });
  await assert.rejects(loadPublicAgencies(), e => e.code === 'public_agencies_timeout' && !e.message.includes('PRIVATE-CANARY'));
  t.mock.restoreAll(); t.mock.method(globalThis, 'fetch', async () => Response.json(payload()));
  assert.deepEqual(await loadPublicAgencies(), [agency]);
});
