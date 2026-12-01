import test from 'node:test';
import assert from 'node:assert/strict';
import { validateManifest, loadManifest } from '../test-support/live-integration.js';
const runId = 'a'.repeat(32), id = '11111111-1111-4111-8111-111111111111';
const valid = () => ({ run_id: runId, base_url: 'http://127.0.0.1:49321', pg_container: `elettra-integration-pg-${runId.slice(0, 12)}`,
  ids: { run: id }, agencies: { alpha: id }, users: { owner: { id, agency_id: id, email: 'owner@integration.example.com', password: 'synthetic' } } });
test('live integration has no implicit deployment target', () => assert.throws(() => loadManifest({}), /no deployment fallback/));
test('accepts the explicitly owned, synthetic disposable fixture', () => assert.equal(validateManifest(valid(), runId).run_id, runId));
test('Mailpit accepts only a separate ephemeral loopback endpoint', () => {
  const data = { ...valid(), recovery: true, mailpit_url: 'http://127.0.0.1:49322' };
  assert.equal(validateManifest(data, runId).mailpit_url, data.mailpit_url);
  for (const mailpit_url of ['http://127.0.0.1:18025', 'http://127.0.0.1:55558', 'http://127.0.0.1:49321', 'https://mail.example.com', 'http://localhost:49322', 'http://u:p@127.0.0.1:49322', 'http://127.0.0.1:49322/path']) {
    assert.throws(() => validateManifest({ ...data, mailpit_url }, runId), /Mailpit/);
  }
});
for (const base_url of ['http://127.0.0.1:55558', 'http://127.0.0.1:9005', 'http://127.0.0.1:9010', 'http://127.0.0.1:5432', 'https://example.com:49321',
  'http://192.168.1.2:49321', 'http://localhost:49321', 'http://user:pass@127.0.0.1:49321', 'http://127.0.0.1:49321/path', 'http://127.0.0.1:49321?db=real']) {
  test(`rejects non-disposable HTTP target ${base_url}`, () => assert.throws(() => validateManifest({ ...valid(), base_url }, runId)));
}
test('rejects mismatched owner ID or container', () => {
  assert.throws(() => validateManifest(valid(), 'b'.repeat(32)), /run ID/);
  assert.throws(() => validateManifest({ ...valid(), pg_container: 'elettra-local-db' }, runId), /container/);
});
test('rejects private identities and SQL-shaped UUIDs before any database access', () => {
  const data = valid(); data.users.owner.email = 'real@example.com'; assert.throws(() => validateManifest(data, runId), /synthetic/);
  const other = valid(); other.ids.run = "';DROP SCHEMA public"; assert.throws(() => validateManifest(other, runId), /UUID/);
});

test('a synthetic global supervisor has an explicit null current affiliation', () => {
  const data=valid();data.users.owner={...data.users.owner,role:'supervisor',agency_id:null};
  assert.equal(validateManifest(data,runId).users.owner.agency_id,null);
});
for(const role of ['admin','analyst','viewer',undefined]) test(`a synthetic ${role} cannot become global from a missing agency`,()=>{
  const data=valid();data.users.owner={...data.users.owner,role,agency_id:null};
  assert.throws(()=>validateManifest(data,runId),/synthetic/);
});
