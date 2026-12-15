import { currentWorkspace, workspaceSignal, validateWorkspaceList, bindWorkspace,
  rememberTabWorkspace, stopWorkspaceRequests, forgetWorkspaceCache,
  WORKSPACE_REMOVAL_KEY, WORKSPACE_CHECK_EVENT } from './workspace-context.js';
import { listWorkspaces } from './api/workspaces.js';
import { readAccessToken } from './api/client.js';
import { fetchCurrentUser } from './api/user.js';
import { normalizeSessionUser } from './utils/session-identity.js';
import { renderWorkspaceSelector, workspaceLanding } from './workspace-switcher.js';
import { t, I18N_CHANGE_EVENT } from './i18n/index.js';

// A document never adopts another workspace identity. Keep a stale editor visible
// and inert until its owner explicitly accepts a fresh document for the survivor.
export function initializeWorkspaceSync({ refreshIdentity }) {
  let request = null;
  let recovery = null;
  const banner = document.createElement('div');
  banner.className = 'workspace-recovery';
  banner.hidden = true;
  banner.setAttribute('role', 'alert');
  const message = document.createElement('p');
  const proceed = document.createElement('button');
  proceed.type = 'button';
  proceed.className = 'list-primary-action';
  banner.append(message, proceed);
  document.querySelector('.layout-article')?.before(banner);
  const render = () => {
    if (!recovery) return;
    message.textContent = t('workspace.removed_elsewhere', { company: recovery.old.active.agency_name });
    proceed.textContent = t('workspace.continue', { company: recovery.next.agency_name });
  };
  document.addEventListener(I18N_CHANGE_EVENT, render);
  proceed.addEventListener('click', () => {
    if (!recovery || readAccessToken() !== recovery.old.token) return;
    rememberTabWorkspace(recovery.old.owner, recovery.next.id);
    const slug = workspaceLanding(location.hash.slice(1).split('?')[0]);
    history.replaceState(null, '', '#' + slug);
    location.reload();
  });
  async function check() {
    const old = currentWorkspace();
    if (!old || readAccessToken() !== old.token || recovery || workspaceSignal().aborted) return;
    request?.abort();
    const pending = new AbortController();
    request = pending;
    const signal = AbortSignal.any([pending.signal, workspaceSignal(), AbortSignal.timeout(8000)]);
    const current = () => !signal.aborted && currentWorkspace()?.active.id === old.active.id
      && currentWorkspace()?.owner === old.owner && readAccessToken() === old.token;
    try {
      const user = normalizeSessionUser(await fetchCurrentUser({ signal }));
      const payload = await listWorkspaces(signal);
      if (!current() || user.id !== old.owner || user.role === 'supervisor') return;
      const { items, defaultId } = validateWorkspaceList(payload);
      if (!items.some(item => item.agency_id === user.company_id)) return;
      if (!items.some(item => item.id === old.active.id)) {
        forgetWorkspaceCache(old.owner, old.active.id);
        recovery = { old, next: items.find(item => item.id === defaultId) };
        stopWorkspaceRequests();
        document.querySelector('.layout-article').inert = true;
        document.querySelector('#workspace-selector').disabled = true;
        render();
        banner.hidden = false;
        proceed.focus();
        return;
      }
      for (const removed of old.items.filter(row => !items.some(item => item.id === row.id))) {
        forgetWorkspaceCache(old.owner, removed.id);
      }
      bindWorkspace(user, old.token, payload);
      renderWorkspaceSelector(user);
      // Account reference changes need a new verified identity; forms stay in
      // their original document and workspace while that identity is refreshed.
      await refreshIdentity(user);
      document.dispatchEvent(new CustomEvent('workspace:directory-changed'));
    } catch { /* A transient check cannot change the selection or erase a draft. */ }
  }
  document.addEventListener('session:changed', () => {
    if (!recovery || readAccessToken() === recovery.old.token) return;
    request?.abort();
    recovery = null;
    banner.hidden = true;
    document.querySelector('.layout-article').inert = false;
    document.querySelector('#workspace-selector').disabled = false;
  });
  window.addEventListener('focus', () => { void check(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void check(); });
  window.addEventListener('storage', event => {
    if (event.key !== WORKSPACE_REMOVAL_KEY) return;
    let hint;
    try { hint = JSON.parse(event.newValue); } catch { return; }
    if (hint?.owner === currentWorkspace()?.owner) void check();
  });
  document.addEventListener(WORKSPACE_CHECK_EVENT, event => {
    request?.abort();
    if (!event.detail?.localMutation) void check();
  });
}
