import { addWorkspace, listWorkspaces } from '../../api/workspaces.js';
import { loadPublicAgencies } from '../../api/public-agencies.js';
import { readAccessToken } from '../../api/client.js';
import { initializeAgencyPicker } from '../../components/agency-picker.js';
import { bindWorkspace, currentWorkspace, workspaceSignal } from '../../workspace-context.js';
import { renderWorkspaceSelector } from '../../workspace-switcher.js';
import { t } from '../../i18n/index.js';
import { updateFeedback } from '../../ui-helpers.js';

export function renderLinkedCompanies(section, companies, activeId) {
  const table = section.querySelector('.settings-companies-table');
  const rows = companies.map(company => {
    const row = document.createElement('tr');
    const name = document.createElement('div');
    name.className = 'settings-company-name';
    name.textContent = company.agency_name;
    if (activeId && company.id === activeId) {
      const badge = document.createElement('span');
      badge.dataset.i18n = 'workspace.active_label';
      badge.textContent = t('workspace.active_label');
      name.append(badge);
    }
    row.insertCell().append(name);
    return row;
  });
  table.tBodies[0].replaceChildren(...rows);
  table.hidden = false;
}

export function initializeCompanyPage(root, user, token) {
  const section = root.querySelector('.companies-page');
  const context = currentWorkspace();
  if (!section || !user || context?.owner !== user.id || context.token !== token) return;
  const controller = new AbortController();
  renderLinkedCompanies(section, context.items, context.active.id);
  const card = section.querySelector('.settings-workspaces');
  const form = card.querySelector('form');
  const submit = form.querySelector('[type="submit"]');
  const feedback = form.querySelector('[data-role="company-feedback"]');
  const signal = AbortSignal.any([controller.signal, workspaceSignal()]);
  const active = () => !signal.aborted && card.isConnected && readAccessToken() === token && currentWorkspace()?.owner === user.id;
  let selectedId = '';
  let saving = false;

  function updateCompanies(payload) {
    const context = bindWorkspace(user, token, payload);
    renderLinkedCompanies(section, context.items, context.active.id);
    renderWorkspaceSelector(user);
  }

  const picker = initializeAgencyPicker(card, {
    async loadAgencies({ signal }) {
      const [owned, directory] = await Promise.all([
        listWorkspaces(AbortSignal.any([signal, AbortSignal.timeout(8000)])),
        loadPublicAgencies({ signal }),
      ]);
      if (active()) updateCompanies(owned);
      return directory;
    },
    includeAgency: agency => !currentWorkspace().items.some(item => item.agency_id === agency.id),
    emptyKey: 'workspace.all_added',
    onChange(id) {
      selectedId = id;
      submit.disabled = saving || !id;
    },
  });
  signal.addEventListener('abort', () => picker.destroy(), { once: true });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving || !active() || !selectedId) return;
    saving = true;
    submit.disabled = true;
    picker.syncDisabled(true);
    updateFeedback(feedback, '');
    try {
      const added = await addWorkspace(selectedId, AbortSignal.any([signal, AbortSignal.timeout(8000)]));
      if (!active()) return;
      const context = currentWorkspace();
      const rows = [...context.items.filter(item => item.id !== added.id), added]
        .sort((a,b) => a.agency_name.localeCompare(b.agency_name));
      updateCompanies({ workspaces: rows, default_workspace_id: context.active.id });
      picker.reset();
      updateFeedback(feedback, t('workspace.added', { company:added.agency_name }), 'success');
    } catch {
      if (active()) updateFeedback(feedback, t('workspace.add_failed'), 'error');
    } finally {
      saving = false;
      if (active()) {
        picker.syncDisabled(false);
        submit.disabled = !selectedId;
      }
    }
  }, { signal });
  return () => controller.abort();
}
