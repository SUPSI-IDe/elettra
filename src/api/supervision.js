import { API_ROOT, authHeaders } from "./client.js";
import { MONITOR_ACTIONS } from "../i18n/monitoring.js";
import { inspectionPath, RESOURCE_KINDS, WORK_KINDS } from "../utils/inspection-target.js";

export const SUPERVISION_ACTIONS = MONITOR_ACTIONS;

const FILTERS = {
  overview: ["from", "to", "agency_id"],
  users: ["agency_id", "q", "skip", "limit"],
  agencies: ["q", "user_id", "skip", "limit"],
  sessions: ["from", "to", "agency_id", "user_id", "status", "skip", "limit"],
  events: ["from", "to", "agency_id", "user_id", "actor_user_id", "category", "action", "skip", "limit"],
  runs: ["from", "to", "agency_id", "user_id", "agency_context_source", "kind", "status", "operation_id", "skip", "limit"],
  analyses: ["from", "to", "agency_id", "user_id", "agency_context_source", "skip", "limit"],
};
const resourceFilters = ["agency_id", "user_id", "agency_context_source", "skip", "limit"];
const instant = value => typeof value === "string" && /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) && Number.isFinite(Date.parse(value));
export const validateSupervisionWindow = ({ from, to } = {}) => {
  if ((from && !instant(from)) || (to && !instant(to))) throw new Error("Invalid supervision window.");
  if (from && to && (Date.parse(from) >= Date.parse(to) || Date.parse(to) - Date.parse(from) > 366 * 86400000)) {
    throw new Error("Invalid supervision window.");
  }
};
export const supervisionQuery = (section, filters = {}) => {
  const allowed = section.startsWith("resources/") && RESOURCE_KINDS.includes(section.slice(10)) ? resourceFilters :
    Object.hasOwn(FILTERS, section) ? FILTERS[section] : null;
  if (!allowed) throw new Error("Unsupported supervision section.");
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (!allowed.includes(key)) throw new Error("Unsupported supervision filter.");
    if (value !== "" && value != null) params.set(key, String(value));
  }
  validateSupervisionWindow(filters);
  if (params.has("q") && (params.get("q").length > 100 || params.get("q").includes("\0"))) throw new Error("Invalid search.");
  if (params.has("limit") && ![20, 50, 100].includes(Number(params.get("limit")))) throw new Error("Invalid page size.");
  if (params.has("skip") && (!Number.isSafeInteger(Number(params.get("skip"))) || Number(params.get("skip")) < 0)) throw new Error("Invalid offset.");
  return params.toString();
};

const count = value => Number.isSafeInteger(value) && value >= 0;
export const validSupervisionMeta = meta => meta?.schema_version === 1 && instant(meta.generated_at) &&
  typeof meta.coverage_complete_for_requested_window === "boolean" && meta.security_counts_are_sampled === true &&
  ["audit_enabled_at", "activity_retained_from", "security_retained_from", "sessions_retained_from"].every(key => meta[key] === null || instant(meta[key])) &&
  meta.coverage && typeof meta.coverage === "object" && !Array.isArray(meta.coverage) &&
  Object.keys(meta.coverage).length > 0 &&
  Object.values(meta.coverage).every(row => row && typeof row.complete === "boolean" && instant(row.available_until) &&
    (row.available_from === null || instant(row.available_from)));
const validPayload = (section, payload) => {
  if (!validSupervisionMeta(payload?.meta)) return false;
  if (section === "overview") return instant(payload.from) && instant(payload.to) &&
    ["active_users_last_15_minutes", "login_successes", "simulation_submissions", "security_rejections"].every(key => count(payload[key])) &&
    ["prediction_runs", "optimization_runs"].every(key => ["total", "pending", "running", "completed", "failed", "other"].every(status => count(payload[key]?.[status])) &&
      payload[key].total === ["pending", "running", "completed", "failed", "other"].reduce((sum, status) => sum + payload[key][status], 0)) &&
    (payload.current_work_counts == null || WORK_KINDS.every(kind => count(payload.current_work_counts[kind]))) &&
    Array.isArray(payload.agency_distribution);
  return Array.isArray(payload.items) && payload.items.every(row => row && typeof row.id === "string") &&
    ["total", "skip", "count"].every(key => count(payload[key])) && payload.count === payload.items.length &&
    [20, 50, 100].includes(payload.limit) && typeof payload.has_next === "boolean" && typeof payload.has_previous === "boolean";
};

const request = async (path, query, validate, { signal } = {}) => {
  const headers = authHeaders();
  if (!headers.Authorization) throw Object.assign(new Error("Missing session."), { status: 401 });
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch(`${API_ROOT}/api/v1/supervision/${path}${query ? `?${query}` : ""}`, {
    method: "GET", headers, cache: "no-store", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    // Never retain raw error/validation payloads, which may echo request data.
    throw Object.assign(new Error("Supervision request failed."), { status: response.status });
  }
  if (!validate(payload)) throw new Error("Unsupported supervision response.");
  return payload;
};
export const fetchSupervision = (section, filters = {}, options = {}) =>
  request(section, supervisionQuery(section, filters), payload => validPayload(section, payload), options);

export const fetchSupervisionAgencyOptions = (options = {}) => request('agency-options', '', payload =>
  payload?.schema_version === 1 && Array.isArray(payload.items) && payload.items.every(row =>
    typeof row.id === 'string' && row.id.length > 0 && typeof row.name === 'string'), options);

export const fetchSupervisionDetail = (target, options = {}) => request(inspectionPath(target), "", payload => {
  if (payload?.schema_version !== 1 || payload.read_only !== true || typeof payload.id !== "string" || payload.id.toLowerCase() !== target.id.toLowerCase() || !validSupervisionMeta(payload.meta)) return false;
  if (target.kind === "users") return typeof payload.email === "string" && typeof payload.full_name === "string";
  if (target.kind === "events") return typeof payload.action === "string" && instant(payload.occurred_at) && payload.metadata && typeof payload.metadata === "object" &&
    (payload.references === undefined || Array.isArray(payload.references));
  return WORK_KINDS.includes(target.kind) && payload.kind === target.kind && payload.inputs && typeof payload.inputs === "object" && !Array.isArray(payload.inputs) &&
    ["available", "not_computed", "unavailable", "not_applicable"].includes(payload.availability) && Array.isArray(payload.references) &&
    (payload.results === null || typeof payload.results === "object" && !Array.isArray(payload.results)) &&
    ((payload.availability === "available") === (payload.results !== null));
}, options);
