import { agencyContextLabel } from "../../utils/agency-context.js";
import { fetchSupervision, SUPERVISION_ACTIONS, validateSupervisionWindow } from "../../api/supervision.js";
import { getSessionUser, handleUnauthorizedSession } from "../../api/session.js";
import { readAccessToken } from "../../api/client.js";
import { I18N_CHANGE_EVENT, t } from "../../i18n/index.js";
import { installPaginationControl } from "../../dom/pagination.js";
import { RESOURCE_KINDS } from "../../utils/inspection-target.js";
import { triggerPartialLoad } from "../../events.js";
import { rememberWorkspace, restoreWorkspace, clearWorkspace } from "./workspace-state.js";
import { supervisionView } from "../../utils/supervision-views.js";

import { key, element, loadingPopup, displayTime, number, vocabulary, button, table, renderCoverage, identityName, person, stacked, statusBadge, resourceLabel } from "./read-view.js";
export { renderCoverage } from "./read-view.js";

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
  const agencyLabel = section.querySelector('[data-monitor="agency-label"]');
  const userLabel = section.querySelector('[data-monitor="user-label"]');
  const userContext = section.querySelector('[data-monitor="user-context"]');
  const clearAgency = section.querySelector('[data-monitor="clear-agency"]');
  section.querySelector('[data-monitor="timezone"]').textContent = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const tabs = [...document.querySelectorAll("#primary-nav [data-monitor-tab]")];
  const state = { tab: "overview", from: "", to: "", agency: null, user: null, payload: null, error: null, request: null, generation: 0, pager: null, lists: {} };
  let previous = restoreWorkspace();
  if (previous) {
    Object.assign(state, previous.applied);
    for (const [name, value] of Object.entries(previous.dates ?? {})) common.elements.namedItem(name).value = value;
  }
  if (options.view != null) state.tab = supervisionView(options.view);
  let output, coverage, listForm, pagerHost;
  const listen = (node, event, handler) => node.addEventListener(event, handler, { signal: lifetime.signal });
  const listState = () => state.lists[state.tab] ??= { skip: 0, limit: 20, q: "", category: "", action: "", status: "", identity_scope: "actor", kind: "", agency_context_source: "", resource_kind: "bus-models" };
  const contextLabels = () => {
    agencyLabel.textContent = state.agency?.name || key("all_agencies");
    clearAgency.hidden = !state.agency;
    userContext.hidden = !state.user;
    userLabel.textContent = state.user?.name || "";
    userLabel.title = state.user?.id || "";
    for (const tab of tabs) {
      const selected = tab.dataset.monitorTab === state.tab;
      tab.classList.toggle("is-active", selected);
      if (selected) tab.setAttribute("aria-current", "page"); else tab.removeAttribute("aria-current");
    }
  };
  const resetPages = () => Object.values(state.lists).forEach(list => { list.skip = 0; });
  const selectUser = (id, name, tab) => { state.user = { id, name: name || id }; resetPages(); open(tab); };
  const saveWorkspace = () => {
    rememberWorkspace({ applied: { tab: state.tab, from: state.from, to: state.to, agency: state.agency, user: state.user, lists: state.lists },
      dates: Object.fromEntries(["from", "to"].map(name => [name, common.elements.namedItem(name).value])),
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
    if (tab === "agencies") return { q: list.q, skip: list.skip, limit: list.limit };
    const filters = { agency_id: state.agency?.id };
    if (tab !== "users" && tab !== "resources") Object.assign(filters, { from: state.from, to: state.to });
    if (tab === "overview") return filters;
    Object.assign(filters, { skip: list.skip, limit: list.limit });
    if (tab === "users") filters.q = list.q;
    if (tab === "sessions") Object.assign(filters, { user_id: state.user?.id, status: list.status });
    if (tab === "events") {
      Object.assign(filters, { category: list.category, action: list.action });
      if (state.user) filters[list.identity_scope === "actor" ? "actor_user_id" : "user_id"] = state.user.id;
    }
    if (["runs", "analyses", "resources"].includes(tab)) Object.assign(filters, { user_id: state.user?.id, agency_context_source: list.agency_context_source });
    if (tab === "runs") Object.assign(filters, { kind: list.kind, status: list.status });
    return filters;
  };
  const renderOverview = payload => {
    const cards = element("div", null, "monitor-metrics");
    for (const [label, value, hint] of [
      ["active", payload.active_users_last_15_minutes, "active_hint"], ["logins", payload.login_successes, "logins_hint"],
      ["submissions", payload.simulation_submissions, "submissions_hint"], ["security", payload.security_rejections, "sampled"],
      ["predictions", payload.prediction_runs.total, "physical_hint"], ["optimizations", payload.optimization_runs.total, "physical_hint"],
    ]) {
      const card = element("section", null, "monitor-metric");
      card.dataset.metric = label;
      card.title = key(hint);
      card.append(element("h3", key(label)), element("strong", `${label === "security" ? "≥ " : ""}${number(value)}`));
      cards.append(card);
    }
    output.append(element("p", `${key("selected_window")}: ${displayTime(payload.from)} → ${displayTime(payload.to)}`), cards);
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
    else if (["runs", "analyses", "resources"].includes(state.tab)) output.append(table(key(state.tab), ["name", "kind", "owner", "agency_work", "agency_context_source", "created", "status", "duration", "result_state", "consult"], payload.items.map(row => [
      stacked(row.name || vocabulary(row.kind), row.name ? null : displayTime(row.created_at), row.id), vocabulary(row.kind), person(row.owner_user_id, row.owner_full_name, row.owner_email), row.agency_name || key("unknown_agency"), vocabulary(row.agency_context_source),
      displayTime(row.created_at), statusBadge(row.status), row.duration_seconds == null ? key("not_recorded") : `${row.duration_seconds} s`,
      key(state.tab === "resources" ? "not_applicable" : row.result_available ? "saved_result" : "no_saved_result"), button(key("detail"), () => inspect({ kind: row.kind, id: row.id })),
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
      const path = state.tab === "resources" ? `resources/${listState().resource_kind}` : state.tab;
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
    state.tab = tab; listForm = null; panel.replaceChildren(); contextLabels();
    document.dispatchEvent(new CustomEvent("supervision:view-changed", { detail: { view: tab } }));
    panel.append(element("h2", key(tab)));
    const help = element("details", null, "monitor-view-help");
    const helpTitle = element("summary", key("view_help")); helpTitle.dataset.monitor = "view-help-title";
    help.append(helpTitle, element("p", key(`${tab}_hint`), "monitor-explanation"));
    panel.append(help);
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
      if (["runs", "analyses", "resources"].includes(tab)) field(listForm, "agency_context_source", ["", "recorded", "preserved_before_global_scope", "derived_current", "unknown"]);
      if (tab === "runs") { field(listForm, "kind", ["", "prediction", "optimization"]); field(listForm, "status", ["", "pending", "running", "completed", "failed"]); }
      if (tab === "resources") field(listForm, "resource_kind", RESOURCE_KINDS);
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
  listen(common, "submit", event => {
    event.preventDefault();
    try {
      const start = common.elements.namedItem("from").value, end = common.elements.namedItem("to").value;
      if (Boolean(start) !== Boolean(end)) throw new Error("Both dates required.");
      const window = { from: start ? new Date(start).toISOString() : "", to: end ? new Date(end).toISOString() : "" };
      validateSupervisionWindow(window);
      Object.assign(state, window); resetPages(); invalid.hidden = true; void load();
    } catch { invalid.hidden = false; }
  });
  listen(section.querySelector('[data-monitor="reset"]'), "click", () => {
    common.reset(); Object.assign(state, { from: "", to: "", agency: null, user: null, lists: {} });
    invalid.hidden = true; open(state.tab);
  });
  listen(section.querySelector('[data-monitor="choose-agency"]'), "click", () => open("agencies"));
  listen(clearAgency, "click", () => { state.agency = null; resetPages(); contextLabels(); void load(); });
  listen(section.querySelector('[data-monitor="clear-user"]'), "click", () => { state.user = null; resetPages(); contextLabels(); void load(); });
  listen(section.querySelector('[data-monitor="verify-access"]'), "click", () => window.location.reload());
  listen(document, I18N_CHANGE_EVENT, () => {
    if (!current() || workspace.hidden) return;
    // Translate dynamic UI in place while preserving unapplied filters and page.
    const draft = listForm ? Object.fromEntries(new FormData(listForm)) : null;
    contextLabels();
    panel.querySelector("h2").textContent = key(state.tab);
    panel.querySelector('[data-monitor="view-help-title"]').textContent = key("view_help");
    panel.querySelector(".monitor-explanation").textContent = key(`${state.tab}_hint`);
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
  open(state.tab);
  previous = null;
  return () => { if (current() && !workspace.hidden) saveWorkspace(); lifetime.abort(); state.request?.abort(); state.pager?.destroy(); state.payload = null; state.lists = {}; };
};
