import './supervision-entry.css';
import { agencyContextLabel } from '../../utils/agency-context.js';
import { fetchSupervisionDetail } from '../../api/supervision.js';
import { getSessionUser, handleUnauthorizedSession } from '../../api/session.js';
import { readAccessToken } from '../../api/client.js';
import { triggerPartialLoad } from '../../events.js';
import { I18N_CHANGE_EVENT, t } from '../../i18n/index.js';
import { inspectionPath, inspectionReference, inspectionEventTarget } from '../../utils/inspection-target.js';
import { clearWorkspace, rememberWorkspace, restoreWorkspace } from './workspace-state.js';
import { element, loadingPopup, button, displayTime, vocabulary, renderCoverage, identityName, resourceLabel } from './read-view.js';
import { savedValue } from './saved-value.js';

const tr = name => t(`inspect.${name}`);
export const initializeInspection = (root, options = {}) => {
  const section = root.querySelector('.supervision-detail-page'), output = section?.querySelector('[data-inspect="content"]');
  if (!output || getSessionUser()?.role !== 'supervisor') return () => {};
  const identity = getSessionUser(), token = readAccessToken(), controller = new AbortController(), tree = new Map();
  const target = { kind: options.kind, id: options.id };
  const active = () => !controller.signal.aborted && section.isConnected && token === readAccessToken() &&
    getSessionUser()?.role === 'supervisor' && getSessionUser()?.id === identity.id && getSessionUser()?.company_id === identity.company_id;
  let payload = null, failure = null, request = null, generation = 0;
  const listen = (node, event, action) => node.addEventListener(event, action, { signal: controller.signal });
  const openReference = reference => triggerPartialLoad('supervision-detail', { ...reference, inspectionNavigation: true });
  const describe = pairs => {
    const list = element('dl', null, 'inspection-fields');
    for (const [name, value] of pairs) list.append(element('dt', tr(name)), element('dd', value ?? tr('unknown')));
    return list;
  };
  const dataSection = (name, data) => {
    const node = element('section', null, 'inspection-section'); node.dataset.inspectionSection = name;
    node.append(element('h2', tr(name)), savedValue(data, tree, [name])); return node;
  };
  const selectUserView = (tab, scope = 'actor') => {
    const snapshot = restoreWorkspace() ?? { applied: { from: '', to: '', agency: null, lists: {} }, dates: {} };
    snapshot.applied.tab = tab;
    snapshot.applied.user = { id: payload.id, name: payload.full_name || payload.email };
    for (const list of Object.values(snapshot.applied.lists)) list.skip = 0;
    snapshot.applied.lists.events = { ...snapshot.applied.lists.events, skip: 0, limit: 20, identity_scope: scope, category: '', action: '' };
    snapshot.draft = null; rememberWorkspace(snapshot); triggerPartialLoad('supervision');
  };
  const render = () => {
    if (!active() || !payload) return;
    output.replaceChildren();
    output.append(element('h2', payload.name || payload.full_name || vocabulary(payload.action || target.kind)));
    output.append(element('p', `${tr('id')}: ${payload.id}`, 'inspection-identifier'));
    if (target.kind === 'users') {
      output.append(describe([['user', payload.full_name], ['email', payload.email], ['role', t(`session.role.${payload.role}`)], ['agency', agencyContextLabel(payload.agency_scope, payload.agency_name, t)],
        ['created', displayTime(payload.created_at)], ['last_login', displayTime(payload.last_successful_login_at)], ['last_seen', displayTime(payload.last_seen_at)], ['sessions', payload.valid_session_count]]));
      const controls = element('div', null, 'monitor-row-actions');
      for (const view of ['sessions', 'runs', 'analyses', 'resources']) controls.append(button(vocabulary(view), () => selectUserView(view)));
      controls.append(button(tr('actor_events'), () => selectUserView('events', 'actor')), button(tr('owner_events'), () => selectUserView('events', 'owner')));
      output.append(controls);
    } else if (target.kind === 'events') {
      output.append(describe([['action', vocabulary(payload.action)], ['occurred', displayTime(payload.occurred_at)], ['recorded', displayTime(payload.recorded_at)],
        ['actor', payload.actor_user_id ? `${identityName(payload.actor_full_name, payload.actor_email)} · ${payload.actor_user_id}` : vocabulary(payload.actor_kind === 'system' ? 'system_actor' : 'anonymous')], ['actor_agency', agencyContextLabel(payload.actor_agency_scope, payload.actor_agency_name, t)], ['owner', payload.owner_user_id ? `${identityName(payload.owner_full_name, payload.owner_email)} · ${payload.owner_user_id}` : null], ['agency', payload.resource_agency_name],
        ['resource', `${resourceLabel(payload)}${payload.resource_id ? ` · ${payload.resource_id}` : ''}`], ['outcome', vocabulary(payload.outcome)], ['reason', payload.reason_code], ['operation', payload.operation_id]]));
      const primary = inspectionEventTarget(payload.resource_type, payload.resource_id);
      const candidates = [primary,
        ...[payload.actor_user_id, payload.owner_user_id].map(id => inspectionEventTarget('user', id)),
        ...(Array.isArray(payload.metadata?.runs) ? payload.metadata.runs.filter(row => row && typeof row === 'object').map(row => inspectionEventTarget(row.type, row.id)) : [])].filter(Boolean);
      const verified = Array.isArray(payload.references) ? payload.references : null;
      const entries = verified ?? candidates.map(ref => ({ ...ref, available: !(payload.action === 'work.deleted' && payload.outcome === 'succeeded' && primary?.kind === ref.kind && primary?.id === ref.id) }));
      const seen = new Set(), refs = element('div', null, 'inspection-event-references');
      for (const ref of entries.filter(ref => ref && typeof ref === 'object')) {
        let identity;
        try { identity = inspectionPath(ref); } catch { continue; }
        if (seen.has(identity)) continue; seen.add(identity);
        const resolved = verified ? inspectionReference(ref) : ref.available ? ref : null;
        const label = ref.kind === 'users' && ref.id === payload.actor_user_id ? identityName(payload.actor_full_name, payload.actor_email) :
          ref.kind === 'users' && ref.id === payload.owner_user_id ? identityName(payload.owner_full_name, payload.owner_email) :
          primary?.kind === ref.kind && primary?.id === ref.id ? payload.resource_name || vocabulary(ref.kind) : vocabulary(ref.kind);
        const row = element('div', null, 'monitor-row-actions'); row.title = ref.id;
        if (resolved) row.append(button(`${tr('open')} · ${label}`, () => openReference(resolved)));
        else row.append(element('span', `${label} · ${tr(ref.available ? 'reference_only' : 'resource_unavailable')}`, 'inspection-missing-reference'));
        refs.append(row);
      }
      output.append(refs, dataSection('metadata', payload.metadata));
    } else {
      output.append(describe([['kind', vocabulary(payload.kind)], ['owner', payload.owner_user_id ? `${identityName(payload.owner_full_name, payload.owner_email)} · ${payload.owner_user_id}` : null], ['agency', payload.agency_name], ['context', vocabulary(payload.agency_context_source)],
        ['created', displayTime(payload.created_at)], ['status', vocabulary(payload.status)], ['started', displayTime(payload.started_at)], ['completed', displayTime(payload.completed_at)],
        ['duration', payload.duration_seconds == null ? tr('not_recorded') : `${payload.duration_seconds} s`], ['operation', payload.operation_id]]));
      if (payload.agency_provenance) {
        const p = payload.agency_provenance, section = element('section', null, 'inspection-section');
        section.dataset.inspectionSection = 'provenance';
        section.append(element('h2', tr('provenance_title')), element('p', tr('provenance_hint')),
          describe([['agency', `${p.agency_name} · ${p.agency_id}`], ['provenance_owner', p.owner_user_id],
            ['provenance_captured', displayTime(p.captured_at)], ['provenance_operation', p.operation_id]]));
        output.append(section);
      }
      if (payload.owner_user_id) output.append(button(tr('owner_detail'), () => openReference({ kind: 'users', id: payload.owner_user_id })));
      if (payload.integrity_warnings?.length) {
        const warnings = element('div', null, 'monitor-warning'); warnings.setAttribute('role', 'note');
        warnings.append(element('h3', tr('integrity')));
        for (const warning of payload.integrity_warnings) warnings.append(element('p', vocabulary(warning)));
        output.append(warnings);
      }
      output.append(dataSection('inputs', payload.inputs));
      const results = element('section', null, 'inspection-section'); results.dataset.inspectionSection = 'results';
      results.append(element('h2', tr('results')), element('p', tr(payload.availability), 'inspection-availability'));
      if (payload.availability === 'available') results.append(savedValue(payload.results, tree, ['results']));
      output.append(results);
      if (payload.related_data && Object.keys(payload.related_data).length) output.append(dataSection('related', payload.related_data));
      const references = element('section', null, 'inspection-section'); references.dataset.inspectionSection = 'references'; references.append(element('h2', tr('references')));
      if (!payload.references.length) references.append(element('p', tr('no_references')));
      const list = element('ul', null, 'inspection-references');
      for (const ref of payload.references) {
        const item = element('li'), resolved = inspectionReference(ref);
        item.append(element('span', `${vocabulary(ref.kind)} · ${ref.id}`));
        if (resolved) item.append(button(tr('open'), () => openReference(resolved)));
        else item.append(element('span', tr(ref.available ? 'reference_only' : 'missing_reference')));
        list.append(item);
      }
      references.append(list); output.append(references);
    }
    output.append(renderCoverage(payload.meta));
  };
  const errorView = () => {
    if (!active()) return;
    output.replaceChildren();
    const status = failure?.status;
    const label = status === 404 ? target.kind === 'events' ? 'not_found' : 'resource_unavailable' : status === 403 ? 'forbidden' : failure?.invalid ? 'invalid_target' : 'load_error';
    const message = element('p', tr(label)); message.setAttribute('role', 'alert'); output.append(message);
    if (status === 403) output.append(button(tr('verify'), () => window.location.reload()));
    else if (status !== 404 && !failure?.invalid) output.append(button(tr('retry'), load));
  };
  const load = async () => {
    if (!active()) return;
    payload = null; failure = null; tree.clear(); request?.abort();
    const current = ++generation, abort = new AbortController(); request = abort;
    output.setAttribute('aria-busy', 'true'); output.replaceChildren(loadingPopup());
    try {
      try { inspectionPath(target); } catch { throw { invalid: true }; }
      const result = await fetchSupervisionDetail(target, { signal: abort.signal });
      if (!active() || current !== generation) return;
      payload = result; render();
    } catch (error) {
      if (!active() || current !== generation) return;
      payload = null; tree.clear(); failure = error;
      if (error.status === 401) { handleUnauthorizedSession(); return; }
      if (error.status === 403) clearWorkspace();
      errorView();
    } finally { if (active() && current === generation) output.setAttribute('aria-busy', 'false'); }
  };
  listen(section.querySelector('[data-inspect="back"]'), 'click', () => {
    if (options.inspectionNavigation === true) history.back(); else triggerPartialLoad('supervision');
  });
  listen(section.querySelector('[data-inspect="workspace"]'), 'click', () => triggerPartialLoad('supervision'));
  listen(document, I18N_CHANGE_EVENT, () => { if (active()) { if (payload) render(); else if (failure) errorView(); else output.replaceChildren(loadingPopup()); } });
  void load();
  return () => { controller.abort(); request?.abort(); payload = null; tree.clear(); };
};
