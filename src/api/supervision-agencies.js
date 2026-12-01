import { readAccessToken } from './client.js';
import { fetchSupervisionAgencyOptions } from './supervision.js';

// Agency identities are static. Keep one complete directory in memory for the
// current credential, including across dashboard mounts, never in browser storage.
let entry = null;
export const clearSupervisionAgencyCache = () => {
  entry?.controller.abort();
  entry = null;
};

export const loadSupervisionAgencies = () => {
  const token = readAccessToken();
  if (entry?.token !== token) clearSupervisionAgencyCache();
  if (!token) return Promise.reject(Object.assign(new Error('Missing session.'), { status: 401 }));
  if (entry) return entry.promise;
  const next = { token, controller: new AbortController() };
  entry = next;
  next.promise = fetchSupervisionAgencyOptions({ signal: next.controller.signal }).then(payload => {
    if (entry !== next || readAccessToken() !== token) throw new DOMException('Session changed.', 'AbortError');
    return payload.items;
  }).catch(error => {
    if (entry === next) entry = null;
    throw error;
  });
  return next.promise;
};
