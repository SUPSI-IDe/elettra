// Opt-in real-Nginx regressions. No application services, DB, browser or network
// pulls: the upstream is an ephemeral, deterministic loopback HTTP fixture.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';

const optionsPath = '/api/v1/agency/agency-options';
const legacyPath = '/api/v1/agency/agencies/';
const previewPath = '/api/v1/agency/agencies/11111111-1111-4111-8111-111111111111/network-preview';
const template = readFileSync(new URL('../docker/nginx.conf.template', import.meta.url), 'utf8');
const docker = args => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function allowedCpus() {
  const list = readFileSync('/proc/self/status', 'utf8').match(/^Cpus_allowed_list:\s*(.+)$/m)[1];
  const cpus = [];
  for (const range of list.split(',')) {
    const [first, last = first] = range.split('-').map(Number);
    for (let cpu = first; cpu <= last && cpus.length < 8; ++cpu) cpus.push(cpu);
    if (cpus.length === 8) break;
  }
  return cpus.join(',');
}

async function startProxy(t) {
  assert.equal(process.platform, 'linux', 'This isolated Docker host-network test requires Linux.');
  const image = process.env.ELETTRA_NGINX_TEST_IMAGE || 'nginx:alpine';
  docker(['image', 'inspect', image]); // Never pull an image as a side effect of a test.
  const state = { records: [], status: 503, cacheControl: 'public, max-age=3600', cookie: false, delay: 0 };
  const upstream = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const row = { path: req.url, method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString() };
    state.records.push(row);
    const path = new URL(req.url, 'http://fixture.invalid').pathname;
    res.setHeader('Content-Type', 'application/json');
    const send = (status, data) => { res.statusCode = status; res.end(JSON.stringify(data)); };
    if (path === optionsPath) {
      if (req.method === 'OPTIONS') {
        if (req.headers.origin === 'https://portal.example.invalid') res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
        res.setHeader('Access-Control-Allow-Methods', 'GET');
        res.setHeader('Cache-Control', 'no-store'); return send(200, { preflight: true });
      }
      if (state.delay) await delay(state.delay);
      res.setHeader('Cache-Control', state.cacheControl);
      if (state.cookie) res.setHeader('Set-Cookie', 'fixture=one; HttpOnly');
      if (state.status === 429) res.setHeader('Retry-After', '37');
      if (req.headers.origin === 'https://portal.example.invalid') {
        res.setHeader('Access-Control-Allow-Origin', req.headers.origin); res.setHeader('Vary', 'Origin');
      }
      return send(state.status, state.status === 200 ? { schema_version: 1, items: [{ id: 'public-id', agency_name: 'Agency', gtfs_agency_id: 'A' }] } : { detail: 'Fixture failure' });
    }
    if (path === optionsPath + '/' || path === legacyPath.slice(0, -1)) {
      res.setHeader('Location', path === optionsPath + '/' ? optionsPath : legacyPath);
      res.setHeader('Cache-Control', 'no-store'); return send(307, { redirect: true });
    }
    if (path === legacyPath) {
      res.setHeader('Cache-Control', 'no-store');
      return send(req.method === 'POST' ? 201 : 200, { path: req.url, method: req.method, body: row.body, nonce: state.records.length });
    }
    if (path === previewPath) {
      res.setHeader('Cache-Control', 'public, max-age=3600'); return send(200, { lines: [], route_count: 0 });
    }
    if (path === '/auth/me' || path.startsWith('/api/v1/supervision/') || path.startsWith(legacyPath)) {
      res.setHeader('Cache-Control', 'private, no-store');
      return send(req.headers.authorization ? 200 : 401, { nonce: state.records.length });
    }
    return send(404, { unexpected_path: path });
  });
  upstream.listen(0, '127.0.0.1'); await once(upstream, 'listening');
  t.after(() => new Promise(resolve => { upstream.close(resolve); upstream.closeAllConnections(); }));
  const upstreamPort = upstream.address().port;
  const reservation = createServer(); reservation.listen(0, '127.0.0.1'); await once(reservation, 'listening');
  const port = reservation.address().port; await new Promise(resolve => reservation.close(resolve));
  const directory = mkdtempSync(join(tmpdir(), 'elettra-public-proxy-'));
  const name = `elettra-public-proxy-tests-${process.pid}-${port}`;
  t.after(() => {
    try { docker(['rm', '-f', name]); } catch { /* Startup failure may precede creation. */ }
    rmSync(directory, { recursive: true, force: true });
  });
  const config = template.replaceAll('${ESC}', '$').replaceAll('${API_BACKEND_URL}', `http://127.0.0.1:${upstreamPort}`)
    .replace('listen 80;', `listen 127.0.0.1:${port};`);
  writeFileSync(join(directory, 'default.conf'), config);
  writeFileSync(join(directory, 'nginx.conf'), `user nginx;
worker_processes 2;
pid /var/run/nginx.pid;
error_log /dev/stderr warn;
events { worker_connections 256; }
http {
    include /etc/nginx/mime.types;
    default_type application/octet-stream;
    access_log off;
    include /etc/nginx/conf.d/default.conf;
}
`);
  docker(['run', '-d', '--pull=never', '--network=host', '--read-only', `--cpuset-cpus=${allowedCpus()}`, '--name', name,
    '--tmpfs', '/var/cache/nginx:rw,nosuid,nodev,size=24m', '--tmpfs', '/var/run:rw,nosuid,nodev,size=1m',
    '--mount', `type=bind,src=${directory}/default.conf,dst=/etc/nginx/conf.d/default.conf,readonly`,
    '--mount', `type=bind,src=${directory}/nginx.conf,dst=/etc/nginx/nginx.conf,readonly`,
    '--entrypoint', 'nginx', image, '-g', 'daemon off;']);
  const get = (path, { ip = '127.0.0.10', method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: '127.0.0.1', port, localAddress: ip, path, method, headers, agent: false }, res => {
      const chunks = []; res.on('data', chunk => chunks.push(chunk)); res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.setTimeout(8000, () => req.destroy(new Error('Temporary proxy request timed out')));
    req.on('error', reject); req.end(body);
  });
  for (let attempt = 0; ; ++attempt) {
    try { assert.equal((await get('/health')).status, 200); break; }
    catch (error) {
      if (attempt === 49) throw new Error(`Temporary nginx failed to start: ${docker(['logs', name])}`, { cause: error });
      await delay(50);
    }
  }
  docker(['exec', name, 'nginx', '-t']); // Nonzero exit fails the syntax gate.
  return { state, get, name };
}

const security = response => {
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.equal(response.headers['x-frame-options'], 'SAMEORIGIN');
};

test('public agency policy through real nginx, with an isolated upstream', { timeout: 60_000 }, async t => {
  const { state, get } = await startProxy(t);
  await t.test('queries and unsupported methods are rejected before reaching the upstream or cache', async () => {
    for (const path of [optionsPath + '?q=A', optionsPath + '?q=A&q=B', optionsPath + '?nonce=1', optionsPath + '/?q=x']) {
      const response = await get(path); assert.equal(response.status, 422); security(response);
      assert.equal(response.headers['cache-control'], 'no-store'); assert.ok(JSON.parse(response.body).detail);
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']) {
      const response = await get(optionsPath, { method }); assert.equal(response.status, 405); security(response);
      assert.equal(response.headers.allow, 'GET, OPTIONS'); assert.equal(response.headers['cache-control'], 'no-store');
    }
    assert.equal(state.records.length, 0);
  });
  await t.test('CORS preflights pass through without caching or expanded origins', async () => {
    for (const origin of ['https://portal.example.invalid', 'https://untrusted.example.invalid']) {
      const response = await get(optionsPath, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' } });
      assert.equal(response.status, 200);
      assert.equal(response.headers['access-control-allow-origin'], origin.includes('untrusted') ? undefined : origin);
    }
    assert.equal(state.records.length, 2);
  });
  await t.test('upstream failures are never cached and backend Retry-After is preserved', async () => {
    for (const status of [503, 429, 422, 404, 500]) {
      state.status = status;
      const before = state.records.length;
      for (let i = 0; i < 2; ++i) {
        const response = await get(optionsPath, { ip: `127.0.0.${status % 100 + 20}` });
        assert.equal(response.status, status); assert.equal(response.headers['x-elettra-cache'], 'MISS');
        assert.equal(response.headers['cache-control'], 'no-store'); security(response);
        if (status === 429) assert.equal(response.headers['retry-after'], '37');
      }
      assert.equal(state.records.length, before + 2);
    }
  });
  await t.test('upstream no-store and Set-Cookie still prevent a successful response from entering shared cache', async () => {
    state.status = 200;
    for (const cookie of [false, true]) {
      state.cookie = cookie; state.cacheControl = cookie ? 'public, max-age=3600' : 'no-store';
      const before = state.records.length;
      for (let i = 0; i < 2; ++i) assert.equal((await get(optionsPath, { ip: '127.0.0.21' })).headers['x-elettra-cache'], 'MISS');
      assert.equal(state.records.length, before + 2);
    }
    state.cookie = false; state.cacheControl = 'public, max-age=3600';
  });
  await t.test('simultaneous cold reads share one upstream request and warm anonymous reads are HITs', async () => {
    state.delay = 150; const before = state.records.length;
    const responses = await Promise.all(Array.from({ length: 6 }, () => get(optionsPath, { ip: '127.0.0.22' })));
    assert.equal(state.records.length, before + 1);
    assert.equal(responses.filter(r => r.headers['x-elettra-cache'] === 'MISS').length, 1);
    assert.equal(responses.filter(r => r.headers['x-elettra-cache'] === 'HIT').length, 5);
    for (const response of responses) {
      assert.equal(response.status, 200); assert.equal(response.body, responses[0].body); security(response);
      assert.equal(response.headers['cache-control'], 'public, max-age=3600');
    }
    state.delay = 0;
    const response = await get(optionsPath, { ip: '127.0.0.23' });
    assert.equal(response.headers['x-elettra-cache'], 'HIT'); assert.equal(state.records.length, before + 1);
  });
  await t.test('a warm directory cannot hide invalid queries, methods or slash redirects', async () => {
    const before = state.records.length;
    assert.equal((await get(optionsPath + '?random=2')).status, 422);
    assert.equal((await get(optionsPath, { method: 'POST' })).status, 405);
    assert.equal(state.records.length, before);
    for (let i = 0; i < 2; ++i) {
      const response = await get(optionsPath + '/', { ip: '127.0.0.24' });
      assert.equal(response.status, 307); assert.equal(response.headers.location, optionsPath);
      assert.equal(response.headers['cache-control'], 'no-store');
    }
    assert.equal(state.records.length, before + 2);
  });
  await t.test('credentials, cookies and Origin bypass shared caching, and spoofed forwarding headers are overwritten', async () => {
    for (const headers of [{ Authorization: 'Bearer fixture-only' }, { Cookie: 'fixture=only' },
      { Origin: 'https://portal.example.invalid' }, { Origin: 'https://untrusted.example.invalid' }]) {
      const before = state.records.length;
      const response = await get(optionsPath, { ip: '127.0.0.25', headers: { ...headers, 'X-Real-IP': '8.8.8.8', 'X-Forwarded-For': '1.1.1.1' } });
      assert.equal(response.status, 200); assert.equal(response.headers['x-elettra-cache'], 'BYPASS');
      assert.equal(state.records.length, before + 1);
      assert.equal(state.records.at(-1).headers['x-real-ip'], '127.0.0.25');
      assert.equal(state.records.at(-1).headers['x-forwarded-for'], '127.0.0.25');
      assert.equal(response.headers['access-control-allow-origin'], headers.Origin?.includes('portal.') ? headers.Origin : undefined);
    }
    assert.equal((await get(optionsPath)).headers['access-control-allow-origin'], undefined);
  });
  await t.test('legacy reads preserve query strings, pages and redirects and are never shared-cached', async () => {
    const before = state.records.length;
    for (const path of [legacyPath + '?skip=0&limit=100', legacyPath + '?skip=100&limit=20&search=A%25', legacyPath + '?skip=0&limit=100']) {
      const response = await get(path, { ip: '127.0.0.26' });
      assert.equal(response.status, 200); assert.equal(response.headers['x-elettra-cache'], undefined);
      assert.equal(JSON.parse(response.body).path, path);
    }
    assert.equal(state.records.length, before + 3);
    assert.equal((await get(legacyPath.slice(0, -1), { ip: '127.0.0.26' })).status, 307);
  });
  await t.test('alternating endpoints, slash aliases and forged IP headers cannot evade the shared read budget', async () => {
    const responses = await Promise.all(Array.from({ length: 40 }, (_, n) => get(
      n % 3 === 0 ? optionsPath : (n % 3 === 1 ? legacyPath : legacyPath.slice(0, -1)) + `?skip=${n}`,
      { ip: '127.0.0.27', headers: { 'X-Real-IP': `198.51.100.${n + 1}`, 'X-Forwarded-For': `198.51.100.${n + 1}` } })));
    const blocked = responses.filter(r => r.status === 429);
    assert.ok(blocked.length >= 10, 'A rapid burst must be limited even across aliases and cached reads');
    for (const response of blocked) {
      assert.equal(response.headers['retry-after'], '1'); assert.equal(response.headers['cache-control'], 'no-store');
      assert.ok(JSON.parse(response.body).detail); security(response);
    }
    assert.equal((await get(optionsPath, { ip: '127.0.0.28' })).status, 200);
    // The exhausted public budget must not block writes, authentication, saved
    // private resources or the map. All requests stay within this fake upstream.
    const body = JSON.stringify({ agency_name: 'Fixture only' });
    const write = await get(legacyPath, { ip: '127.0.0.27', method: 'POST', headers: { Authorization: 'Bearer fixture-admin', 'Content-Type': 'application/json' }, body });
    assert.equal(write.status, 201); assert.equal(JSON.parse(write.body).body, body);
    assert.equal(state.records.at(-1).headers.authorization, 'Bearer fixture-admin');
    assert.equal((await get('/auth/me', { ip: '127.0.0.27' })).status, 401);
    const privatePath = '/api/v1/supervision/agency-options';
    const a = await get(privatePath, { ip: '127.0.0.27', headers: { Authorization: 'Bearer fixture-supervisor' } });
    const b = await get(privatePath, { ip: '127.0.0.27', headers: { Authorization: 'Bearer fixture-supervisor' } });
    assert.equal(a.status, 200); assert.notEqual(a.body, b.body); assert.equal(a.headers['x-elettra-cache'], undefined);
    const preview = await get(previewPath, { ip: '127.0.0.27' }); assert.equal(preview.status, 200);
    assert.equal((await get(previewPath, { ip: '127.0.0.27' })).headers['x-elettra-cache'], 'HIT');
  });
});
