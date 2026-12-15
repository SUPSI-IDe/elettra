import { API_ROOT } from '../config.js';

const PATH = `${API_ROOT}/api/v1/agency/agency-options`;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_ROWS = 20000;
const MAX_TEXT = 4096;
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const invalid = () => new PublicAgencyError('public_agencies_invalid_response');
const aborted = signal => signal.reason ?? new DOMException('Request cancelled.', 'AbortError');
const validText = value => {
  if (typeof value !== 'string') return false;
  let length = 0;
  for (const _ of value) if (++length > MAX_TEXT) return false;
  return true;
};

export class PublicAgencyError extends Error {
  constructor(code, { status, retryAt = 0 } = {}) {
    super('Unable to load public agencies.');
    this.name = 'PublicAgencyError'; this.code = code;
    if (status != null) this.status = status;
    this.retryAt = retryAt;
    this.retryAfterSeconds = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
  }
}

const retryDeadline = (header, status) => {
  const now = Date.now();
  const value = header?.trim() || '';
  let seconds = /^\d+$/.test(value) ? Number(value) : (Date.parse(value) - now) / 1000;
  if (!Number.isFinite(seconds) || seconds <= 0) seconds = status === 429 ? 1 : 0;
  return seconds ? now + Math.ceil(Math.min(seconds, 3600)) * 1000 : 0;
};

const readCatalog = async response => {
  if (Number(response.headers.get('content-length')) > MAX_BYTES) {
    void response.body?.cancel().catch(() => {}); throw invalid();
  }
  if (!response.body) throw invalid();
  const reader = response.body.getReader();
  let bytes = new Uint8Array(4096);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const length = size + value.byteLength;
      if (length > MAX_BYTES) { void reader.cancel().catch(() => {}); throw invalid(); }
      if (length > bytes.length) {
        const larger = new Uint8Array(Math.min(MAX_BYTES, Math.max(length, bytes.length * 2)));
        larger.set(bytes.subarray(0, size)); bytes = larger;
      }
      bytes.set(value, size); size = length;
    }
  } finally { reader.releaseLock(); }
  const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)));
  if (payload?.schema_version !== 1 || !Array.isArray(payload.items) || payload.items.length > MAX_ROWS) throw invalid();
  const ids = new Set();
  const items = payload.items.map(row => {
    if (!row || typeof row.id !== 'string' || !UUID.test(row.id) ||
        !validText(row.agency_name) || !validText(row.gtfs_agency_id)) throw invalid();
    const id = row.id.toLowerCase();
    if (ids.has(id)) throw invalid();
    ids.add(id);
    // Retain only public contract fields, even if a future server adds others.
    return Object.freeze({ id, agency_name: row.agency_name, gtfs_agency_id: row.gtfs_agency_id });
  });
  return Object.freeze(items);
};

export const fetchPublicAgencyOptions = async ({ signal, cache } = {}) => {
  const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000);
  try {
    const response = await fetch(PATH, {
      method: 'GET', headers: { accept: 'application/json' }, credentials: 'omit', cache, signal: requestSignal,
    });
    if (!response.ok) {
      // Do not read/retain raw error bodies, cookies, credentials or validation echoes.
      void response.body?.cancel().catch(() => {});
      throw new PublicAgencyError(response.status === 429 ? 'public_agencies_rate_limited' : 'public_agencies_unavailable', {
        status: response.status,
        retryAt: [429, 503].includes(response.status) ? retryDeadline(response.headers.get('Retry-After'), response.status) : 0,
      });
    }
    let items;
    try { items = await readCatalog(response); }
    catch (error) {
      if (requestSignal.aborted) throw aborted(requestSignal);
      if (error instanceof PublicAgencyError) throw error;
      throw invalid();
    }
    if (requestSignal.aborted) throw aborted(requestSignal);
    return items;
  } catch (error) {
    if (requestSignal.aborted) {
      if (requestSignal.reason?.name === 'TimeoutError') throw new PublicAgencyError('public_agencies_timeout');
      throw aborted(requestSignal);
    }
    if (error instanceof PublicAgencyError) throw error;
    throw new PublicAgencyError('public_agencies_unavailable');
  }
};

// Share one public snapshot unless a confirmation needs an agency missing from it. No browser
// storage or privileged cache is used; failures never become successful lists.
let snapshot = null, pending = null, cooldown = null;
export const clearPublicAgencyCache = () => {
  pending?.controller.abort();
  snapshot = null; pending = null; cooldown = null;
};

const waitForCatalog = (promise, signal) => {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const cancel = () => reject(aborted(signal));
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
};

export const loadPublicAgencies = ({ signal, requiredAgencyId } = {}) => {
  if (signal?.aborted) return Promise.reject(aborted(signal));
  if (snapshot && (!requiredAgencyId || snapshot.some(agency => agency.id === requiredAgencyId))) {
    return waitForCatalog(Promise.resolve(snapshot), signal);
  }
  if (cooldown?.retryAt > Date.now()) {
    return Promise.reject(new PublicAgencyError(cooldown.code, cooldown));
  }
  if (!pending) {
    cooldown = null;
    const entry = { controller: new AbortController() };
    pending = entry;
    entry.promise = fetchPublicAgencyOptions({ signal: entry.controller.signal, cache: snapshot ? 'no-cache' : undefined }).then(items => {
      if (pending !== entry || entry.controller.signal.aborted) throw aborted(entry.controller.signal);
      snapshot = items; return items;
    }).catch(error => {
      if (pending === entry && error instanceof PublicAgencyError && error.retryAt > Date.now()) {
        cooldown = { code: error.code, status: error.status, retryAt: error.retryAt };
      }
      throw error;
    }).finally(() => { if (pending === entry) pending = null; });
  }
  // Cancelling one view must not abort a directory fill shared by other views.
  return waitForCatalog(pending.promise, signal);
};
