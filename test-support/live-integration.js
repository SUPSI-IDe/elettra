import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

export const RUN_LABEL = 'io.elettra.integration.run';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const reserved = new Set([80, 443, 5432, 8000, 9004, 9005, 9010, 55558]);

export function validateManifest(data, runId) {
  if (!/^[0-9a-f]{32}$/.test(runId ?? '') || data.run_id !== runId) throw new Error('A matching disposable integration run ID is required.');
  const url = new URL(data.base_url);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || +url.port < 1024 || reserved.has(+url.port)
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Only a dedicated ephemeral loopback frontend is accepted.');
  if (data.pg_container !== `elettra-integration-pg-${runId.slice(0, 12)}`) throw new Error('Unexpected integration database container.');
  if (data.recovery) {
    const mail = new URL(data.mailpit_url);
    if (mail.protocol !== 'http:' || mail.hostname !== '127.0.0.1' || !mail.port || +mail.port < 1024
        || reserved.has(+mail.port) || +mail.port === 18025 || mail.port === url.port
        || mail.username || mail.password || mail.pathname !== '/' || mail.search || mail.hash) throw new Error('Only an owned ephemeral Mailpit target is accepted.');
  }
  if (!data.ids || !data.agencies || !data.users) throw new Error('Missing integration fixture.');
  for (const id of [...Object.values(data.ids), ...Object.values(data.agencies)]) if (!uuid.test(id)) throw new Error('Invalid fixture UUID.');
  for (const user of Object.values(data.users)) {
    if (!uuid.test(user.id) || !(uuid.test(user.agency_id) || user.role === 'supervisor' && user.agency_id === null) || !user.email.endsWith('@integration.example.com') || typeof user.password !== 'string') throw new Error('Only synthetic fixture identities are accepted.');
  }
  return data;
}

export function loadManifest(env = process.env) {
  if (!env.ELETTRA_INTEGRATION_MANIFEST) throw new Error('Start the disposable backend integration runner; no deployment fallback is supported.');
  return validateManifest(JSON.parse(fs.readFileSync(env.ELETTRA_INTEGRATION_MANIFEST, 'utf8')), env.ELETTRA_INTEGRATION_RUN_ID);
}

export function assertOwnedDatabase(data) {
  const label = execFileSync('docker', ['inspect', data.pg_container, '--format', `{{index .Config.Labels "${RUN_LABEL}"}}`], { encoding: 'utf8' }).trim();
  if (label !== data.run_id) throw new Error('The database container belongs to another run.');
}

export async function assertOwnedStack(data) {
  assertOwnedDatabase(data);
  if (data.recovery) {
    const address = execFileSync('docker', ['port', data.pg_container, '8025/tcp'], { encoding: 'utf8' }).trim();
    if (`http://${address}` !== data.mailpit_url) throw new Error('Mailpit does not belong to this disposable stack.');
  }
  const response = await fetch(`${data.base_url}/api/v1/__integration__/identity`, { signal: AbortSignal.timeout(5000) });
  const identity = await response.json();
  if (!response.ok || identity.run_id !== data.run_id || identity.disposable !== true || identity.external_services !== 'offline') throw new Error('The HTTP stack is not this disposable test run.');
}

export function sql(data, statement) {
  assertOwnedDatabase(data);
  return execFileSync('docker', ['exec', '-i', data.pg_container, 'psql', '-U', 'admin', '-d', 'elettra_live_tests', '-v', 'ON_ERROR_STOP=1', '-At'],
    { input: statement, encoding: 'utf8' }).trim();
}
