import { currentWorkspace, rememberTabWorkspace, stopWorkspaceRequests, workspaceSignal, WORKSPACE_CHECK_EVENT } from './workspace-context.js';
import { readAccessToken } from './api/client.js';
import { saveWorkspacePreference } from './api/workspaces.js';
import { t } from './i18n/index.js';

const parents = {
  'add-bus-model': 'buses', 'add-custom-stop': 'custom-stops', 'shift-form': 'shifts',
  'shift-planner': 'shifts', 'visualize-shift': 'shifts', 'add-simulation': 'simulation-runs',
  'simulation-detail': 'simulation-runs', 'simulation-results': 'simulation-runs',
  'create-yearly-analysis': 'yearly-analysis-runs', 'yearly-analysis-results': 'yearly-analysis-runs',
};

export const workspaceLanding = slug => parents[slug] ||
  (['buses','custom-stops','shifts','simulation-runs','yearly-analysis-runs','analysis-comparison','settings','companies','about'].includes(slug) ? slug : 'home');

export function renderWorkspaceSelector(user) {
  const select = document.querySelector('#workspace-selector');
  if (!select) return;
  const context = currentWorkspace();
  select.hidden = !user || user.role === 'supervisor' || context?.owner !== user.id;
  if (select.hidden) { select.replaceChildren(); return; }
  select.replaceChildren(...context.items.map(row => new Option(row.agency_name, row.id)));
  select.value = context.active.id;
}

export function initializeWorkspaceSelector() {
  const select = document.querySelector('#workspace-selector');
  const article = document.querySelector('.layout-article');
  const feedback = document.querySelector('[data-role="workspace-error"]');
  if (!select || !article) return;
  let editedPage = null;
  const markEdited = event => {
    if (event.target.closest('.settings-workspaces')) return;
    const slug = location.hash.slice(1).split('?')[0];
    if (Object.hasOwn(parents, slug) || event.target.closest('dialog form, .settings-page form')) {
      editedPage = article.firstElementChild;
    }
  };
  article.addEventListener('input', markEdited);
  article.addEventListener('change', markEdited);
  // Editors also allow changes by picking a point on a map or adding a shift activity.
  article.addEventListener('click', event => {
    if (event.target.closest('button, .leaflet-container')) markEdited(event);
  });
  select.addEventListener('change', async () => {
    const context = currentWorkspace();
    const next = context?.items.find(row => row.id === select.value);
    if (!next || next.id === context.active.id || select.disabled) return;
    feedback.hidden = true;
    if (editedPage && editedPage === article.firstElementChild &&
        !window.confirm(t('workspace.discard', { company: next.agency_name }))) {
      select.value = context.active.id;
      return;
    }
    select.disabled = true;
    article.inert = true;
    try {
      await saveWorkspacePreference(next.id, AbortSignal.any([workspaceSignal(), AbortSignal.timeout(8000)]));
      if (currentWorkspace()?.active.id !== context.active.id || readAccessToken() !== context.token) return;
      rememberTabWorkspace(context.owner, next.id);
      stopWorkspaceRequests();
      const slug = workspaceLanding(location.hash.slice(1).split('?')[0]);
      history.replaceState({ workspace: context.owner + '/' + next.id, route: { slug, options: {} } }, '', '#' + slug);
      location.reload();
    } catch {
      if (readAccessToken() !== context.token) return;
      select.value = context.active.id;
      feedback.hidden = false;
      document.dispatchEvent(new CustomEvent(WORKSPACE_CHECK_EVENT));
    } finally {
      if (!workspaceSignal().aborted) { select.disabled = false; article.inert = false; }
    }
  });
}
