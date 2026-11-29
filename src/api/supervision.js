import { API_ROOT, authHeaders } from "./client.js";
import { MONITOR_ACTIONS } from "../i18n/monitoring.js";

export const SUPERVISION_ACTIONS = MONITOR_ACTIONS;

const FILTERS = {
  overview: ["from", "to", "agency_id"],
  users: ["agency_id", "q", "skip", "limit"],
  agencies: ["q", "skip", "limit"],
  sessions: ["from", "to", "agency_id", "user_id", "status", "skip", "limit"],
  events: ["from", "to", "agency_id", "user_id", "actor_user_id", "category", "action", "skip", "limit"],
};
const instant = value => typeof value === "string" && /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) && Number.isFinite(Date.parse(value));
export const validateSupervisionWindow = ({ from, to } = {}) => {
  if ((from && !instant(from)) || (to && !instant(to))) throw new Error("Invalid supervision window.");
  if (from && to && (Date.parse(from) >= Date.parse(to) || Date.parse(to) - Date.parse(from) > 366 * 86400000)) {
    throw new Error("Invalid supervision window.");
  }
};
export const supervisionQuery = (section, filters = {}) => {
  if (!Object.hasOwn(FILTERS, section)) throw new Error("Unsupported supervision section.");
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (!FILTERS[section].includes(key)) throw new Error("Unsupported supervision filter.");
    if (value !== "" && value != null) params.set(key, String(value));
  }
  validateSupervisionWindow(filters);
  if (params.has("q") && (params.get("q").length > 100 || params.get("q").includes("\0"))) throw new Error("Invalid search.");
  if (params.has("limit") && ![20, 50, 100].includes(Number(params.get("limit")))) throw new Error("Invalid page size.");
  if (params.has("skip") && (!Number.isSafeInteger(Number(params.get("skip"))) || Number(params.get("skip")) < 0)) throw new Error("Invalid offset.");
  return params.toString();
};

const count = value => Number.isSafeInteger(value) && value >= 0;
const validMeta = meta => meta?.schema_version === 1 && instant(meta.generated_at) &&
  typeof meta.coverage_complete_for_requested_window === "boolean" && meta.security_counts_are_sampled === true &&
  ["audit_enabled_at", "activity_retained_from", "security_retained_from", "sessions_retained_from"].every(key => meta[key] === null || instant(meta[key])) &&
  meta.coverage && typeof meta.coverage === "object" && !Array.isArray(meta.coverage) &&
  Object.keys(meta.coverage).length > 0 &&
  Object.values(meta.coverage).every(row => row && typeof row.complete === "boolean" && instant(row.available_until) &&
    (row.available_from === null || instant(row.available_from)));
const validPayload = (section, payload) => {
  if (!validMeta(payload?.meta)) return false;
  if (section === "overview") return instant(payload.from) && instant(payload.to) &&
    ["active_users_last_15_minutes", "login_successes", "simulation_submissions", "security_rejections"].every(key => count(payload[key])) &&
    ["prediction_runs", "optimization_runs"].every(key => ["total", "pending", "running", "completed", "failed", "other"].every(status => count(payload[key]?.[status])) &&
      payload[key].total === ["pending", "running", "completed", "failed", "other"].reduce((sum, status) => sum + payload[key][status], 0)) &&
    Array.isArray(payload.agency_distribution);
  return Array.isArray(payload.items) && payload.items.every(row => row && typeof row.id === "string") &&
    ["total", "skip", "count"].every(key => count(payload[key])) && payload.count === payload.items.length &&
    [20, 50, 100].includes(payload.limit) && typeof payload.has_next === "boolean" && typeof payload.has_previous === "boolean";
};

export const fetchSupervision = async (section, filters = {}, { signal } = {}) => {
  const query = supervisionQuery(section, filters);
  const headers = authHeaders();
  if (!headers.Authorization) throw Object.assign(new Error("Missing session."), { status: 401 });
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch(`${API_ROOT}/api/v1/supervision/${section}${query ? `?${query}` : ""}`, {
    method: "GET", headers, cache: "no-store", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    // Never retain raw error/validation payloads, which may echo request data.
    throw Object.assign(new Error("Supervision request failed."), { status: response.status });
  }
  if (!validPayload(section, payload)) throw new Error("Unsupported supervision response.");
  return payload;
};
