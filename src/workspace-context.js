// One verified company per document. Switching creates a new document so delayed
// callbacks, module caches and form state can never acquire the next identity.
const TAB_KEY = 'elettra.workspace.selection';
export const WORKSPACE_REMOVAL_KEY = 'elettra.workspace.removed';
export const WORKSPACE_CHECK_EVENT = 'workspace:check';
const CACHE_PREFIX = 'elettra.workspace.cache.';
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
let context = null;
let required = false;
let lifetime = new AbortController();

export const currentWorkspace = () => context;
export const workspaceRequired = () => required;
export const workspaceSignal = () => lifetime.signal;
export const workspaceCacheKey = key => context ? CACHE_PREFIX + context.owner + '.' + context.active.id + '.' + key : key;

export function requireWorkspace() {
  required = true;
}

export function validateWorkspaceItem(row) {
  if (!UUID.test(row?.id) || !UUID.test(row.agency_id) ||
      typeof row.agency_name !== 'string' || !row.agency_name.trim()) throw new Error('Invalid workspace');
  return Object.freeze({ id: row.id, agency_id: row.agency_id, agency_name: row.agency_name });
}

export function validateWorkspaceList(payload) {
  const rows = payload?.workspaces;
  if (!Array.isArray(rows) || !rows.length) throw new Error('Workspace list unavailable');
  const ids = new Set(), agencies = new Set();
  const items = rows.map(validateWorkspaceItem);
  for (const item of items) {
    if (ids.has(item.id) || agencies.has(item.agency_id)) throw new Error('Duplicate workspace');
    ids.add(item.id);
    agencies.add(item.agency_id);
  }
  if (!ids.has(payload.default_workspace_id)) throw new Error('Invalid workspace preference');
  return { items: Object.freeze(items), defaultId: payload.default_workspace_id };
}

export function rememberTabWorkspace(owner, id) {
  sessionStorage.setItem(TAB_KEY, JSON.stringify({ owner, id }));
}

export function forgetWorkspaceCache(owner, id) {
  const prefix = CACHE_PREFIX + owner + '.' + id + '.';
  const keys = Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i));
  for (const key of keys) {
    if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
  }
}

export function publishWorkspaceRemoval(owner, id) {
  forgetWorkspaceCache(owner, id);
  // Notification is an invalidation hint, never a trusted directory or identity.
  try { localStorage.setItem(WORKSPACE_REMOVAL_KEY, JSON.stringify({ owner, id, nonce: crypto.randomUUID() })); } catch { /* Focus and API checks still revalidate. */ }
  document.dispatchEvent(new CustomEvent(WORKSPACE_CHECK_EVENT, { detail: { localMutation: true } }));
}

export function bindWorkspace(user, token, payload) {
  const { items, defaultId } = validateWorkspaceList(payload);
  if (!items.some(item => item.agency_id === user.company_id)) throw new Error('Initial workspace unavailable');
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(TAB_KEY)); } catch { /* Invalid or absent tab selection. */ }
  let id = saved?.owner === user.id ? saved.id : defaultId;
  if (!context && !items.some(item => item.id === id)) {
    forgetWorkspaceCache(user.id, id);
    id = defaultId;
  }
  const active = items.find(item => item.id === id);
  if (!active) throw new Error('Selected workspace unavailable');
  if (context && (context.owner !== user.id || context.active.id !== id || context.token !== token)) {
    throw new Error('Workspace changed during this session');
  }
  rememberTabWorkspace(user.id, id);
  required = true;
  context = Object.freeze({ owner: user.id, token, items, active });
  return context;
}

export function stopWorkspaceRequests() {
  lifetime.abort();
}

export function clearWorkspace({ forget = false } = {}) {
  stopWorkspaceRequests();
  context = null;
  lifetime = new AbortController();
  if (forget) {
    sessionStorage.removeItem(TAB_KEY);
    const keys = Array.from({ length: sessionStorage.length }, (_, i) => sessionStorage.key(i));
    for (const key of keys) {
      if (key?.startsWith(CACHE_PREFIX)) sessionStorage.removeItem(key);
    }
  }
}

export function isWorkspaceRequest(input, apiRoot, base) {
  const root = new URL(apiRoot || '/', base);
  const url = new URL(input instanceof Request ? input.url : input, base);
  if (url.origin !== root.origin) return false;
  const prefix = root.pathname.replace(/\/$/, '') + '/api/v1/';
  if (!url.pathname.startsWith(prefix)) return false;
  const path = url.pathname.slice(prefix.length);
  return /^(?:user|gtfs|simulation|economic|environmental|yearly-analysis)(?:\/|$)/.test(path) ||
    /^agency\/agencies\/[^/]+\/?$/.test(path);
}

export const workspaceRouteScope = () => context ? context.owner + '/' + context.active.id : '';
