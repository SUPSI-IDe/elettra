import { addWorkspace, listWorkspaces } from '../../api/workspaces.js';
import { loadPublicAgencies } from '../../api/public-agencies.js';
import { readAccessToken } from '../../api/client.js';
import { bindWorkspace, currentWorkspace, workspaceSignal } from '../../workspace-context.js';
import { renderWorkspaceSelector } from '../../workspace-switcher.js';
import { t } from '../../i18n/index.js';
import { updateFeedback } from '../../ui-helpers.js';

export function initializeCompanySettings(section, user, token, pageSignal) {
  const card = section.querySelector('.settings-workspaces');
  const list = card.querySelector('[data-role="owned-companies"]');
  const form = card.querySelector('form');
  const select = form.querySelector('select');
  const submit = form.querySelector('[type="submit"]');
  const retry = form.querySelector('[data-action="retry-companies"]');
  const feedback = card.querySelector('[role="status"]');
  const signal = AbortSignal.any([pageSignal, workspaceSignal()]);
  const active = () => !signal.aborted && card.isConnected && readAccessToken() === token && currentWorkspace()?.owner === user.id;
  let directory = [];
  let busy = false;

  function renderOwned() {
    const context = currentWorkspace();
    const rows = context.items.map(item => {
      const li = document.createElement('li');
      li.textContent = item.agency_name;
      if (item.id === context.active.id) {
        const badge = document.createElement('span');
        badge.textContent = t('workspace.active');
        li.append(badge);
      }
      return li;
    });
    list.replaceChildren(...rows);
  }

  function renderOptions() {
    const owned = new Set(currentWorkspace().items.map(item => item.agency_id));
    const available = directory.filter(agency => !owned.has(agency.id));
    select.replaceChildren(new Option(t(available.length ? 'workspace.choose' : 'workspace.all_added'), ''),
      ...available.map(agency => new Option(`${agency.agency_name} (${agency.gtfs_agency_id})`, agency.id)));
    select.disabled = !available.length;
    submit.disabled = true;
  }

  async function load() {
    if (!active() || busy) return;
    busy = true;
    retry.hidden = true;
    select.disabled = submit.disabled = true;
    updateFeedback(feedback, '');
    card.setAttribute('aria-busy', 'true');
    try {
      const [owned, agencies] = await Promise.all([
        listWorkspaces(AbortSignal.any([signal, AbortSignal.timeout(8000)])), loadPublicAgencies({ signal }),
      ]);
      if (!active()) return;
      bindWorkspace(user, token, owned);
      directory = agencies;
      renderOwned();
      renderWorkspaceSelector(user);
      renderOptions();
    } catch {
      if (active()) {
        retry.hidden = false;
        updateFeedback(feedback, t('workspace.list_failed'), 'error');
      }
    } finally {
      busy = false;
      card.removeAttribute('aria-busy');
    }
  }

  select.addEventListener('change', () => { submit.disabled = !select.value || busy; }, { signal });
  retry.addEventListener('click', load, { signal });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !active() || !select.value) return;
    busy = true;
    select.disabled = submit.disabled = true;
    updateFeedback(feedback, '');
    try {
      const added = await addWorkspace(select.value, AbortSignal.any([signal, AbortSignal.timeout(8000)]));
      if (!active()) return;
      const context = currentWorkspace();
      const rows = [...context.items.filter(item => item.id !== added.id), added]
        .sort((a,b) => a.agency_name.localeCompare(b.agency_name));
      bindWorkspace(user, token, { workspaces: rows, default_workspace_id: context.active.id });
      renderOwned();
      renderWorkspaceSelector(user);
      renderOptions();
      updateFeedback(feedback, t('workspace.added', { company:added.agency_name }), 'success');
    } catch {
      if (active()) {
        select.disabled = submit.disabled = false;
        updateFeedback(feedback, t('workspace.add_failed'), 'error');
      }
    } finally { busy = false; }
  }, { signal });
  card.hidden = false;
  renderOwned();
  void load();
}
