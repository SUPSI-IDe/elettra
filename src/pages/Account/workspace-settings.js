import { addWorkspace, listWorkspaces, listWorkspaceRemovalEligibility, removeWorkspace } from '../../api/workspaces.js';
import { loadPublicAgencies } from '../../api/public-agencies.js';
import { readAccessToken } from '../../api/client.js';
import { initializeAgencyPicker } from '../../components/agency-picker.js';
import { bindWorkspace, currentWorkspace, workspaceSignal, validateWorkspaceList, rememberTabWorkspace, stopWorkspaceRequests } from '../../workspace-context.js';
import { renderWorkspaceSelector } from '../../workspace-switcher.js';
import { I18N_CHANGE_EVENT, t } from '../../i18n/index.js';
import { updateFeedback } from '../../ui-helpers.js';
import { bindInfoTooltips } from '../../utils/info-tooltips.js';

function savedDataInfo(company) {
  const tip = document.createElement('span');
  tip.id = 'workspace-removal-data-' + company.id;
  tip.className = 'info-tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  tip.textContent = t('workspace.remove_has_resources');

  const info = document.createElement('button');
  info.type = 'button';
  info.className = 'info-icon settings-company-info';
  info.setAttribute('aria-label', t('workspace.remove_why', { company: company.agency_name }));
  info.setAttribute('aria-expanded', 'false');
  info.setAttribute('aria-describedby', tip.id);
  info.append('i', tip);
  return info;
}

export function renderLinkedCompanies(section, companies, activeId, { eligibility, unavailable = false, busy = false } = {}) {
  const table = section.querySelector('.settings-companies-table');
  const rows = companies.map(company => {
    const row = document.createElement('tr');
    const name = document.createElement('div');
    name.className = 'settings-company-name';
    const label = document.createElement('span');
    label.className = 'settings-company-label';
    label.textContent = company.agency_name;
    name.append(label);
    if (activeId && company.id === activeId) {
      const badge = document.createElement('span');
      badge.dataset.i18n = 'workspace.active_label';
      badge.textContent = t('workspace.active_label');
      name.append(badge);
    }
    const details = row.insertCell();
    const entry = document.createElement('div');
    entry.className = 'settings-company-entry';
    entry.append(name);
    details.append(entry);
    const status = eligibility?.get(company.id);
    const descriptions = [];
    if (status?.reasons.includes('has_resources')) {
      const info = savedDataInfo(company);
      entry.append(info);
      descriptions.push(info.getAttribute('aria-describedby'));
    }
    const reasonKeys = status?.reasons
      .filter(code => code !== 'has_resources' && code !== 'last_workspace')
      .map(code => 'workspace.remove_' + code)
      ?? [unavailable ? 'workspace.remove_unavailable' : 'workspace.remove_loading'];
    if (reasonKeys.length) {
      const reason = document.createElement('p');
      reason.className = 'settings-company-removal-reason';
      reason.id = 'workspace-removal-reason-' + company.id;
      reason.textContent = reasonKeys.map(key => t(key)).join(' ');
      details.append(reason);
      descriptions.push(reason.id);
    }
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'list-danger-action';
    remove.dataset.removeWorkspace = company.id;
    remove.textContent = t('workspace.remove');
    remove.setAttribute('aria-label', t('workspace.remove_named', { company: company.agency_name }));
    if (descriptions.length) remove.setAttribute('aria-describedby', descriptions.join(' '));
    remove.disabled = busy || !status?.removable;
    entry.append(remove);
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
  const card = section.querySelector('.settings-workspaces');
  const form = card.querySelector('form');
  const submit = form.querySelector('[type="submit"]');
  const feedback = form.querySelector('[data-role="company-feedback"]');
  const signal = AbortSignal.any([controller.signal, workspaceSignal()]);
  const unbindInfo = bindInfoTooltips(section, '.settings-company-info');
  const active = () => !signal.aborted && card.isConnected && readAccessToken() === token && currentWorkspace()?.owner === user.id;
  let selectedId = '';
  let saving = false;
  let mutationRevision = 0;
  let eligibility = null;
  let unavailable = false;
  let eligibilityRequest = null;
  const removalFeedback = section.querySelector('[data-role="company-removal-feedback"]');
  const retryRemoval = section.querySelector('[data-action="retry-removal"]');

  const visibleNotices = new Map();
  function setNotice(node, translate, tone) {
    if (translate) visibleNotices.set(node, translate);
    else visibleNotices.delete(node);
    updateFeedback(node, translate?.(), tone);
  }

  const requestSignal = () => AbortSignal.any([signal, AbortSignal.timeout(8000)]);
  const render = () => {
    const current = currentWorkspace();
    if (!active()) return;
    renderLinkedCompanies(section, current.items, current.active.id, { eligibility, unavailable, busy: saving });
    retryRemoval.hidden = !unavailable;
    retryRemoval.disabled = saving;
  };
  const syncControls = () => {
    picker.syncDisabled(saving);
    submit.disabled = saving || !selectedId;
    retryRemoval.disabled = saving;
    section.querySelector('.settings-companies-table').setAttribute('aria-busy', String(saving));
    section.querySelectorAll('[data-remove-workspace]').forEach(button => {
      button.disabled = saving || !eligibility?.get(button.dataset.removeWorkspace)?.removable;
    });
  };

  async function refreshEligibility() {
    eligibilityRequest?.abort();
    const request = new AbortController();
    eligibilityRequest = request;
    eligibility = null;
    unavailable = false;
    render();
    try {
      const rows = await listWorkspaceRemovalEligibility(AbortSignal.any([request.signal, requestSignal()]));
      if (!active() || request.signal.aborted) return;
      eligibility = rows;
    } catch {
      if (!active() || request.signal.aborted) return;
      unavailable = true;
    }
    render();
  }

  function reloadCompanies(payload) {
    const current = currentWorkspace();
    const { items, defaultId } = validateWorkspaceList(payload);
    const next = items.some(item => item.id === current.active.id)
      ? current.active.id : payload.replacement_workspace_id ?? defaultId;
    rememberTabWorkspace(user.id, next);
    stopWorkspaceRequests();
    location.reload();
  }

  async function reconcileCompanies() {
    const revision = mutationRevision;
    const owned = await listWorkspaces(requestSignal());
    if (!active() || revision !== mutationRevision) return;
    const { items } = validateWorkspaceList(owned);
    const current = currentWorkspace();
    if (!items.some(item => item.id === current.active.id)
        || !items.some(item => item.agency_id === user.company_id)) {
      reloadCompanies(owned);
      return;
    }
    updateCompanies(owned);
    picker.refresh();
    await refreshEligibility();
  }

  function updateCompanies(payload) {
    bindWorkspace(user, token, payload);
    render();
    renderWorkspaceSelector(user);
  }

  const picker = initializeAgencyPicker(card, {
    async loadAgencies({ signal }) {
      const revision = mutationRevision;
      const [owned, directory] = await Promise.all([
        listWorkspaces(AbortSignal.any([signal, AbortSignal.timeout(8000)])),
        loadPublicAgencies({ signal }),
      ]);
      if (active() && revision === mutationRevision) updateCompanies(owned);
      return directory;
    },
    includeAgency: agency => !currentWorkspace().items.some(item => item.agency_id === agency.id),
    emptyKey: 'workspace.all_added',
    onChange(id) {
      selectedId = id;
      submit.disabled = saving || !id;
    },
  });
  signal.addEventListener('abort', () => {
    unbindInfo();
    picker.destroy();
    eligibilityRequest?.abort();
  }, { once: true });
  document.addEventListener(I18N_CHANGE_EVENT, () => {
    render();
    for (const [node, translate] of visibleNotices) node.textContent = translate();
  }, { signal });
  document.addEventListener('workspace:directory-changed', () => {
    if (!saving && active()) void reconcileCompanies().catch(() => {});
  }, { signal });
  retryRemoval.addEventListener('click', async () => {
    if (saving || !active()) return;
    retryRemoval.disabled = true;
    try {
      await reconcileCompanies();
    } catch {
      if (active()) setNotice(removalFeedback, () => t('workspace.remove_failed'), 'error');
    } finally {
      if (active()) retryRemoval.disabled = false;
    }
  }, { signal });
  section.addEventListener('click', async event => {
    const button = event.target.closest('[data-remove-workspace]');
    if (!button || button.disabled || saving || !active()) return;
    const company = currentWorkspace().items.find(item => item.id === button.dataset.removeWorkspace);
    if (!company || !eligibility?.get(company.id)?.removable
        || !window.confirm(t('workspace.remove_confirm', { company: company.agency_name }))) return;
    saving = true;
    mutationRevision++;
    syncControls();
    setNotice(removalFeedback, () => t('workspace.removing', { company: company.agency_name }));
    try {
      const result = await removeWorkspace(company.id, requestSignal());
      if (!active()) return;
      if (!result.workspaces.some(item => item.id === currentWorkspace().active.id)
          || result.account_company_id !== user.company_id) {
        reloadCompanies(result);
        return;
      }
      updateCompanies(result);
      picker.refresh();
      setNotice(removalFeedback);
      await refreshEligibility();
    } catch (error) {
      if (!active()) return;
      const reasons = error.reasons?.filter(code => code !== 'last_workspace');
      const fallback = error.status === 409 ? 'workspace.remove_conflict' : 'workspace.remove_failed';
      setNotice(removalFeedback, () => reasons?.length
        ? reasons.map(code => t('workspace.remove_' + code)).join(' ')
        : t(fallback), 'error');
      try {
        await reconcileCompanies();
        if (active() && !currentWorkspace().items.some(item => item.id === company.id)) {
          setNotice(removalFeedback);
        }
      } catch {
        if (active()) {
          eligibility = null;
          unavailable = true;
          render();
        }
      }
    } finally {
      saving = false;
      if (active()) syncControls();
    }
  }, { signal });
  render();
  void refreshEligibility();
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving || !active() || !selectedId) return;
    saving = true;
    mutationRevision++;
    syncControls();
    setNotice(feedback);
    try {
      const added = await addWorkspace(selectedId, AbortSignal.any([signal, AbortSignal.timeout(8000)]));
      if (!active()) return;
      const context = currentWorkspace();
      const rows = [...context.items.filter(item => item.id !== added.id), added]
        .sort((a,b) => a.agency_name.localeCompare(b.agency_name));
      updateCompanies({ workspaces: rows, default_workspace_id: context.active.id });
      picker.reset();
      void refreshEligibility();
      setNotice(feedback, () => t('workspace.added', { company:added.agency_name }), 'success');
    } catch {
      if (active()) setNotice(feedback, () => t('workspace.add_failed'), 'error');
    } finally {
      saving = false;
      if (active()) {
        syncControls();
      }
    }
  }, { signal });
  return () => controller.abort();
}
