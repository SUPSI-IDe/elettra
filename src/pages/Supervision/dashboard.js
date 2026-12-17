import { agencyContextLabel } from "../../utils/agency-context.js";
import { fetchSupervision, SUPERVISION_ACTIONS, validateSupervisionWindow } from "../../api/supervision.js";
import { getSessionUser, handleUnauthorizedSession } from "../../api/session.js";
import { readAccessToken } from "../../api/client.js";
import { I18N_CHANGE_EVENT, t } from "../../i18n/index.js";
import { installPaginationControl } from "../../dom/pagination.js";
import { WORK_KINDS } from "../../utils/inspection-target.js";
import { triggerPartialLoad } from "../../events.js";
import { rememberWorkspace, restoreWorkspace, clearWorkspace } from "./workspace-state.js";
import { supervisionView } from "../../utils/supervision-views.js";
import { initializeFilterPicker } from './filter-picker.js';
import { loadSupervisionAgencies, clearSupervisionAgencyCache } from '../../api/supervision-agencies.js';
import { supervisionPeriod, localDateInput, europeanDateInput, parseEuropeanDate, displaySupervisionPeriod, supervisionUsesDates, supervisionAllowsAllDates } from "../../utils/supervision-period.js";

import { key, element, loadingPopup, displayTime, number, vocabulary, button, table, renderCoverage, identityName, person, stacked, statusBadge, resourceLabel } from "./read-view.js";
export { renderCoverage } from "./read-view.js";

const resourceKindsByView = {
  resources: ["bus-models", "buses"],
  shifts: ["shifts"],
  depots: ["depots"],
  network: ["auxiliary-trips", "gtfs-routes"],
};

export const initializeDashboard = (root, options = {}) => {
  const section = root.querySelector(".supervision-page"), workspace = section?.querySelector(".monitor-workspace");
  if (!workspace || getSessionUser()?.role !== "supervisor") return () => {};
  const identity = getSessionUser(), credential = readAccessToken(), lifetime = new AbortController();
  const current = () => !lifetime.signal.aborted && section.isConnected && readAccessToken() === credential &&
    getSessionUser()?.id === identity.id && getSessionUser()?.role === "supervisor" && getSessionUser()?.company_id === identity.company_id;
  const panel = section.querySelector('[data-monitor="panel"]');
  const common = section.querySelector('[data-monitor="filters"]');
  const invalid = section.querySelector('[data-monitor="invalid"]');
  const denied = section.querySelector('[data-monitor="denied"]');
  const agencyHost = section.querySelector('[data-monitor="agency-picker"]');
  const userHost = section.querySelector('[data-monitor="user-picker"]');
  const period = common.elements.namedItem('period');
  const periodPicker = section.querySelector('[data-monitor="period-picker"]');
  const customPeriod = section.querySelector('[data-monitor="custom-period"]');
  const periodSummary = section.querySelector('[data-monitor="period-summary"]');
  const applyPeriodButton = section.querySelector('[data-monitor="apply-period"]');
  const tabs = [...document.querySelectorAll("#primary-nav [data-monitor-tab]")];
  const initialPeriod = supervisionPeriod('last30');
  const fillDates = window => { common.elements.namedItem('from').value = europeanDateInput(window.fromDate); common.elements.namedItem('to').value = europeanDateInput(window.toDate); };
  fillDates(initialPeriod);
  const state = { tab: "overview", period: 'last30', from: initialPeriod.from, to: initialPeriod.to, agency: null, user: null, payload: null, error: null, request: null, generation: 0, pager: null, lists: {} };
  let previous = restoreWorkspace();
  if (previous) {
    Object.assign(state, previous.applied);
    if (!previous.applied.period) state.period = state.from && state.to ? 'custom' : 'last30';
    period.value = previous.dates?.period || state.period;
    for (const name of ['from', 'to']) if (previous.dates?.[name] != null) {
      const value = previous.dates[name];
      common.elements.namedItem(name).value = /^\d{4}-\d{2}-\d{2}/.test(value) ? europeanDateInput(value.slice(0, 10)) : value;
    }
  }
  if (options.view != null) state.tab = supervisionView(options.view);
  let output, coverage, listForm, pagerHost, agencyPicker, userPicker;
  const listen = (node, event, handler) => node.addEventListener(event, handler, { signal: lifetime.signal });
  const listState = () => state.lists[state.tab] ??= { skip: 0, limit: 20, q: "", category: "", action: "", status: "", identity_scope: "actor", kind: "", agency_context_source: "", resource_kind: resourceKindsByView[state.tab]?.[0] };
  const periodControls = () => {
    const dated = supervisionUsesDates(state.tab), custom = dated && period.value === 'custom';
    agencyHost.hidden = state.tab === 'agencies';
    if (!dated) invalid.hidden = true;
    periodPicker.hidden = !dated; period.disabled = !dated;
    customPeriod.hidden = !custom;
    const all = period.querySelector('[value="all"]');
    all.disabled = all.hidden = !supervisionAllowsAllDates(state.tab);
    for (const name of ['from', 'to']) {
      const input = common.elements.namedItem(name);
      const calendar = section.querySelector(`[data-monitor="calendar-${name}"]`);
      const picker = section.querySelector(`[data-date-field="${name}"]`);
      input.disabled = calendar.disabled = picker.disabled = !custom;
      calendar.max = localDateInput(new Date());
      try { calendar.value = parseEuropeanDate(input.value); } catch { calendar.value = ''; }
      picker.hidden = typeof calendar.showPicker !== 'function';
    }
    try { section.querySelector('[data-monitor="calendar-to"]').min = parseEuropeanDate(common.elements.namedItem('from').value); }
    catch { section.querySelector('[data-monitor="calendar-to"]').min = ''; }
    applyPeriodButton.textContent = key(custom ? 'apply_period' : 'refresh');
    periodSummary.hidden = !dated;
    periodSummary.textContent = `${key('period_applied')}: ${state.from && state.to ? displaySupervisionPeriod(state.from, state.to) : key('period_all')}`;
  };
  const contextLabels = () => {
    periodControls();
    agencyPicker?.sync();
    userHost.hidden = ["overview", "users"].includes(state.tab);
    userPicker?.sync();
    for (const tab of tabs) {
      const selected = tab.dataset.monitorTab === state.tab;
      tab.classList.toggle("is-active", selected);
      if (selected) tab.setAttribute("aria-current", "page"); else tab.removeAttribute("aria-current");
    }
  };
  const resetPages = () => Object.values(state.lists).forEach(list => { list.skip = 0; });
  const selectUser = (id, name, tab) => { state.user = { id, name: name || id }; resetPages(); open(tab); };
  const saveWorkspace = () => {
    rememberWorkspace({ applied: { tab: state.tab, period: state.period, from: state.from, to: state.to, agency: state.agency, user: state.user, lists: state.lists },
      dates: Object.fromEntries(["period", "from", "to"].map(name => [name, common.elements.namedItem(name).value])),
      draft: listForm ? Object.fromEntries(new FormData(listForm)) : null });
  };
  const inspect = target => { saveWorkspace(); triggerPartialLoad("supervision-detail", { ...target, inspectionNavigation: true }); };
  const userActions = user => {
    const controls = element("div", null, "monitor-row-actions");
    controls.append(button(key("sessions"), () => selectUser(user.id, user.full_name || user.email, "sessions")),
      button(key("events"), () => selectUser(user.id, user.full_name || user.email, "events")),
      button(key("runs"), () => selectUser(user.id, user.full_name || user.email, "runs")),
      button(key("detail"), () => inspect({ kind: "users", id: user.id })));
    return controls;
  };
  const query = () => {
    const { tab } = state, list = listState();
    if (tab === "agencies") return { q: list.q, user_id: state.user?.id, skip: list.skip, limit: list.limit };
    const filters = { agency_id: state.agency?.id };
    if (supervisionUsesDates(tab)) Object.assign(filters, { from: state.from, to: state.to });
    if (tab === "overview") return filters;
    Object.assign(filters, { skip: list.skip, limit: list.limit });
    if (tab === "users") filters.q = list.q;
    if (tab === "sessions") Object.assign(filters, { user_id: state.user?.id, status: list.status });
    if (tab === "events") {
      Object.assign(filters, { category: list.category, action: list.action });
      if (state.user) filters[list.identity_scope === "actor" ? "actor_user_id" : "user_id"] = state.user.id;
    }
    if (tab === "runs" || tab === "analyses" || resourceKindsByView[tab]) Object.assign(filters, { user_id: state.user?.id, agency_context_source: list.agency_context_source });
    if (tab === "runs") Object.assign(filters, { kind: list.kind, status: list.status });
    return filters;
  };
  const renderOverview = payload => {
    const cards = element("div", null, "monitor-metrics");
    for (const [label, value] of [
      ["active", payload.active_users_last_15_minutes], ["logins", payload.login_successes],
      ["submissions", payload.simulation_submissions], ["security", payload.security_rejections],
      ["predictions", payload.prediction_runs.total], ["optimizations", payload.optimization_runs.total],
    ]) {
      const card = element("section", null, "monitor-metric");
      card.dataset.metric = label;
      card.append(element("h3", key(label)), element("strong", `${label === "security" ? "≥ " : ""}${number(value)}`));
      cards.append(card);
    }
    output.append(cards);
    if (state.agency && payload.current_work_counts) {
      output.append(table(key("agency_inventory"), ["kind", "inventory_count"],
        WORK_KINDS.map(kind => [vocabulary(kind), number(payload.current_work_counts[kind])])));
    }
    const statusRows = ["pending", "running", "completed", "failed", "other"].map(status => [vocabulary(status), number(payload.prediction_runs[status]), number(payload.optimization_runs[status])]);
    output.append(table(key("run_statuses"), ["status", "predictions", "optimizations"], statusRows));
    output.append(table(key("distribution"), ["agency", "current_users", "active", "logins", "submissions", "predictions", "optimizations"],
      payload.agency_distribution.map(row => [agencyContextLabel(row.agency_scope, row.agency_name, t), number(row.current_users), number(row.active_users_last_15_minutes),
        number(row.login_successes), number(row.simulation_submissions), number(row.prediction_runs), number(row.optimization_runs)])));
  };
  const renderPayload = () => {
    const payload = state.payload;
    if (!payload || !current()) return;
    output.replaceChildren(); coverage.replaceChildren(renderCoverage(payload.meta));
    if (state.tab === "overview") { renderOverview(payload); return; }
    if (!payload.items.length) output.append(element("p", key("empty"), "monitor-empty"));
    else if (state.tab === "users") output.append(table(key("users"), ["identity", "email", "agency", "role", "last_login", "last_seen", "valid_sessions", "consult"],
      payload.items.map(user => [user.full_name, user.email, agencyContextLabel(user.agency_scope, user.agency_name, t), t(`session.role.${user.role}`) === `session.role.${user.role}` ? user.role : t(`session.role.${user.role}`),
        displayTime(user.last_successful_login_at), displayTime(user.last_seen_at), number(user.valid_session_count), userActions(user)])));
    else if (state.tab === "agencies") output.append(table(key("agencies"), ["agency", "timezone", "current_users", "consult"], payload.items.map(agency => [
      agency.name, agency.timezone, number(agency.current_user_count), button(key("use_agency"), () => { state.agency = agency; resetPages(); open("overview"); }),
    ])));
    else if (state.tab === "sessions") output.append(table(key("sessions"), ["identity", "agency_login", "role_login", "login_time", "last_seen", "expires", "ended", "status", "reason"],
      payload.items.map(row => [stacked(button(identityName(row.user_full_name, row.user_email), () => selectUser(row.user_id, identityName(row.user_full_name, row.user_email), "events")), row.user_full_name && row.user_email, row.user_id), agencyContextLabel(row.agency_scope_at_login, row.agency_name_at_login, t), row.role_at_login ? t(`session.role.${row.role_at_login}`) : key("not_recorded"), displayTime(row.created_at),
        displayTime(row.last_seen_at), displayTime(row.expires_at), row.ended_at ? displayTime(row.ended_at) : key("not_ended"), statusBadge(row.status), vocabulary(row.end_reason)])));
    else if (resourceKindsByView[state.tab]) output.append(table(vocabulary(listState().resource_kind),
      ["name", "owner", "agency_work", "consult"], payload.items.map(row => [
        stacked(row.name || vocabulary(row.kind), null, row.id), person(row.owner_user_id, row.owner_full_name, row.owner_email),
        stacked(row.agency_name || key("unknown_agency"), vocabulary(row.agency_context_source)), button(key("detail"), () => inspect({ kind: row.kind, id: row.id })),
      ])));
    else if (["runs", "analyses"].includes(state.tab)) output.append(table(key(state.tab), ["name", "kind", "owner", "agency_work", "agency_context_source", "created", "status", "duration", "result_state", "consult"], payload.items.map(row => [
      stacked(row.name || vocabulary(row.kind), row.name ? null : displayTime(row.created_at), row.id), vocabulary(row.kind), person(row.owner_user_id, row.owner_full_name, row.owner_email), row.agency_name || key("unknown_agency"), vocabulary(row.agency_context_source),
      displayTime(row.created_at), statusBadge(row.status), row.duration_seconds == null ? key("not_recorded") : `${row.duration_seconds} s`,
      key(row.result_available ? "saved_result" : "no_saved_result"), button(key("detail"), () => inspect({ kind: row.kind, id: row.id })),
    ])));
    else output.append(table(key("events"), ["occurred", "action", "actor", "owner", "agency_work", "resource", "outcome", "consult"], payload.items.map(row => [
      displayTime(row.occurred_at), stacked(vocabulary(row.action), vocabulary(row.category)),
      stacked(person(row.actor_user_id, row.actor_full_name, row.actor_email, key(row.actor_kind === "system" ? "system_actor" : "anonymous")), agencyContextLabel(row.actor_agency_scope, row.actor_agency_name, t)),
      person(row.owner_user_id, row.owner_full_name, row.owner_email, "—"), row.resource_agency_name || key("unknown_agency"),
      stacked(resourceLabel(row), row.resource_name ? vocabulary(row.resource_type) : null, row.resource_id), statusBadge(row.outcome),
      button(key("detail"), () => inspect({ kind: "events", id: row.id })),
    ])));
    state.pager?.update(payload);
  };
  const fail = error => {
    state.payload = null; state.error = error;
    output.replaceChildren(); coverage.replaceChildren();
    state.pager?.setVisible(false);
    if (error?.status === 401) { handleUnauthorizedSession(); return; }
    if (error?.status === 403) {
      clearSupervisionAgencyCache();
      state.request?.abort(); ++state.generation;
      agencyPicker?.destroy(); userPicker?.destroy();
      clearWorkspace();
      state.pager?.destroy(); state.pager = null; state.user = null; state.agency = null; state.lists = {};
      workspace.hidden = true; workspace.replaceChildren();
      denied.hidden = false;
      return;
    }
    const message = element("p", key(error?.status === 422 ? "invalid_filters" : "unavailable"));
    message.setAttribute("role", "alert");
    output.append(message, button(key("retry"), load));
  };
  const load = async () => {
    if (!current()) return;
    state.request?.abort();
    const request = new AbortController(), generation = ++state.generation;
    state.request = request; state.payload = null; state.error = null;
    const valid = () => current() && generation === state.generation;
    panel.setAttribute("aria-busy", "true");
    output.replaceChildren(loadingPopup()); coverage.replaceChildren();
    state.pager?.setVisible(false);
    try {
      const path = resourceKindsByView[state.tab] ? `resources/${listState().resource_kind}` : state.tab;
      const payload = await fetchSupervision(path, query(), { signal: request.signal });
      if (!valid()) return;
      state.payload = payload;
      renderPayload();
    } catch (error) { if (valid()) fail(error); }
    finally { if (valid()) panel.setAttribute("aria-busy", "false"); }
  };
  const field = (form, name, choices) => {
    const label = element("label", key(name));
    const input = element(choices ? "select" : "input");
    input.name = name;
    if (choices) for (const value of choices) { const option = element("option", value ? vocabulary(value) : key("all")); option.value = value; input.append(option); }
    else { input.type = "search"; input.maxLength = 100; }
    input.value = listState()[name]; label.append(input); form.append(label);
  };
  const installPager = () => {
    state.pager?.destroy(); pagerHost.replaceChildren();
    state.pager = installPaginationControl(pagerHost, {
      onPageChange: skip => { listState().skip = skip; void load(); },
      onPageSizeChange: limit => { Object.assign(listState(), { limit, skip: 0 }); void load(); },
    });
    state.pager.setVisible(false);
  };
  const open = tab => {
    if (!current()) return;
    state.request?.abort(); ++state.generation;
    state.pager?.destroy(); state.pager = null; state.payload = null;
    agencyPicker?.close(); userPicker?.close();
    state.tab = tab;
    if (supervisionUsesDates(tab) && !supervisionAllowsAllDates(tab) && state.period === 'all') {
      const window = supervisionPeriod('last30');
      Object.assign(state, { period: 'last30', from: window.from, to: window.to }); period.value = 'last30'; fillDates(window);
    }
    listForm = null; panel.replaceChildren(); contextLabels();
    document.dispatchEvent(new CustomEvent("supervision:view-changed", { detail: { view: tab } }));
    panel.append(element("h2", key(tab)));
    if (tab === "agencies") {
      const hintKey = "agency_workspaces_hint";
      const hint = element("p", key(hintKey), "monitor-explanation");
      hint.dataset.i18n = `monitor.${hintKey}`;
      panel.append(hint);
    }
    if (tab !== "overview") {
      listForm = element("form", null, "monitor-list-filters");
      listForm.dataset.monitor = "list-filters";
      if (tab === "users" || tab === "agencies") field(listForm, "q");
      if (tab === "sessions") field(listForm, "status", ["", "valid", "revoked", "expired"]);
      if (tab === "events") {
        field(listForm, "category", ["", "activity", "security"]);
        field(listForm, "action", ["", ...SUPERVISION_ACTIONS]);
        field(listForm, "identity_scope", ["actor", "owner"]);
      }
      const kinds = resourceKindsByView[tab];
      if (kinds?.length > 1) field(listForm, "resource_kind", kinds);
      if (tab === "runs" || tab === "analyses" || resourceKindsByView[tab]) field(listForm, "agency_context_source", ["", "recorded", "preserved_before_global_scope", "workspace", "derived_current", "unknown"]);
      if (tab === "runs") { field(listForm, "kind", ["", "prediction", "optimization"]); field(listForm, "status", ["", "pending", "running", "completed", "failed"]); }
      if (previous?.applied.tab === tab && previous.draft) for (const [name, value] of Object.entries(previous.draft)) {
        const input = listForm.elements.namedItem(name); if (input) input.value = value;
      }
      const submit = element("button", key("apply"), "list-secondary-action"); submit.type = "submit"; listForm.append(submit);
      listForm.addEventListener("submit", event => {
        event.preventDefault();
        const list = listState();
        for (const [name, value] of new FormData(listForm)) list[name] = String(value).trim();
        list.skip = 0; void load();
      });
      panel.append(listForm);
      const source = listForm.elements.namedItem("agency_context_source");
      if (source) {
        const hint = element("p", key("agency_source_hint"));
        hint.id = "supervision-agency-source-hint";
        hint.dataset.i18n = "monitor.agency_source_hint";
        source.setAttribute("aria-describedby", hint.id);
        panel.append(hint);
      }
    }
    output = element("div"); output.dataset.monitor = "output";
    coverage = element("div"); coverage.dataset.monitor = "coverage";
    panel.append(output);
    if (tab !== "overview") {
      pagerHost = element("div"); panel.append(pagerHost);
      installPager();
    }
    panel.append(coverage); void load();
  };
  const applyPeriod = () => {
    try {
      if (supervisionUsesDates(state.tab)) {
        if (period.value === 'all' && !supervisionAllowsAllDates(state.tab)) throw new Error('Unsupported period.');
        const dates = period.value === 'custom' ? { from: parseEuropeanDate(common.elements.namedItem('from').value), to: parseEuropeanDate(common.elements.namedItem('to').value) } : {};
        const window = supervisionPeriod(period.value, dates);
        validateSupervisionWindow({ from: window.from, to: window.to });
        Object.assign(state, { period: period.value, from: window.from, to: window.to }); fillDates(window);
      }
      resetPages(); invalid.hidden = true; periodControls(); void load();
    } catch { invalid.hidden = false; invalid.focus(); }
  };
  listen(common, 'submit', event => { event.preventDefault(); applyPeriod(); });
  listen(period, 'change', () => {
    if (period.value === 'custom' && (!common.elements.namedItem('from').value || !common.elements.namedItem('to').value)) fillDates(supervisionPeriod('last30'));
    invalid.hidden = true; periodControls();
    if (period.value !== 'custom') applyPeriod();
  });
  for (const name of ['from', 'to']) listen(common.elements.namedItem(name), 'input', () => {
    const input = common.elements.namedItem(name);
    if (/^\d{8}$/.test(input.value)) input.value = `${input.value.slice(0, 2)}.${input.value.slice(2, 4)}.${input.value.slice(4)}`;
    invalid.hidden = true; periodControls();
  });
  for (const name of ['from', 'to']) {
    const input = common.elements.namedItem(name), calendar = section.querySelector(`[data-monitor="calendar-${name}"]`);
    const picker = section.querySelector(`[data-date-field="${name}"]`);
    listen(picker, 'click', () => { try { calendar.showPicker(); } catch { input.focus(); } });
    listen(calendar, 'change', () => {
      input.value = europeanDateInput(calendar.value);
      input.dispatchEvent(new Event('input', { bubbles: true })); input.focus();
    });
  }
  listen(section.querySelector('[data-monitor="reset"]'), "click", () => {
    common.reset(); const window = supervisionPeriod('last30'); fillDates(window);
    Object.assign(state, { period: 'last30', from: window.from, to: window.to, agency: null, user: null, lists: {} });
    invalid.hidden = true; open(state.tab);
  });
  listen(section.querySelector('[data-monitor="verify-access"]'), "click", () => window.location.reload());
  listen(document, I18N_CHANGE_EVENT, () => {
    if (!current() || workspace.hidden) return;
    // Translate dynamic UI in place while preserving unapplied filters and page.
    const draft = listForm ? Object.fromEntries(new FormData(listForm)) : null;
    contextLabels();
    panel.querySelector("h2").textContent = key(state.tab);
    if (listForm && state.tab !== "overview") {
      for (const label of listForm.querySelectorAll("label")) {
        const input = label.querySelector("input,select"); label.firstChild.textContent = key(input.name);
        for (const option of input.options ?? []) option.textContent = option.value ? vocabulary(option.value) : key("all");
        if (draft) input.value = draft[input.name];
      }
      listForm.querySelector("button").textContent = key("apply");
    }
    if (state.pager) installPager();
    if (state.payload) renderPayload();
    else if (state.error) fail(state.error);
    else if (panel.getAttribute("aria-busy") === "true") output.replaceChildren(loadingPopup());
  });
  let agencyCatalog;
  const matchingAgencies = query => {
    const needle = query.toLowerCase();
    const matches = agencyCatalog.filter(agency => agency.name.toLowerCase().includes(needle));
    return { items: matches.slice(0, 20), has_next: matches.length > 20 };
  };
  agencyPicker = initializeFilterPicker(agencyHost, {
    kind: 'agency', current, selection: () => state.agency,
    findOptions: query => {
      if (agencyCatalog) return matchingAgencies(query);
      return loadSupervisionAgencies().then(agencies => {
        agencyCatalog = agencies;
        return matchingAgencies(query);
      });
    },
    onSelect: agency => { state.agency = agency; resetPages(); contextLabels(); void load(); },
    onDenied: fail,
  });
  userPicker = initializeFilterPicker(userHost, {
    kind: 'user', current, selection: () => state.user,
    findOptions: async (q, signal) => {
      const page = await fetchSupervision('users', { q, limit: 20 }, { signal });
      const items = page.items.map(user => ({
        id: user.id, name: identityName(user.full_name, user.email),
        label: [user.full_name, user.email].filter(Boolean).join(' · '),
      }));
      return { items, has_next: page.has_next };
    },
    onSelect: user => { state.user = user && { id: user.id, name: user.name }; resetPages(); contextLabels(); void load(); },
    onDenied: fail,
  });
  open(state.tab);
  previous = null;
  return () => { if (current() && !workspace.hidden) saveWorkspace(); agencyPicker?.destroy(); userPicker?.destroy(); lifetime.abort(); state.request?.abort(); state.pager?.destroy(); state.payload = null; state.lists = {}; };
};
