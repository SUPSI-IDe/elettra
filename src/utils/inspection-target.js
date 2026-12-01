export const RESOURCE_KINDS = Object.freeze(["bus-models", "buses", "depots", "shifts", "auxiliary-trips", "gtfs-routes"]);
export const WORK_KINDS = Object.freeze(["prediction", "optimization", "analysis", ...RESOURCE_KINDS]);
export const isInspectionId = value => typeof value === "string" && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value);

export const inspectionPath = ({ kind, id } = {}) => {
  if (!isInspectionId(id)) throw new Error("Invalid inspection identifier.");
  if (kind === "prediction" || kind === "optimization") return `runs/${kind}/${id}`;
  if (kind === "analysis") return `analyses/${id}`;
  if (kind === "users" || kind === "events") return `${kind}/${id}`;
  if (RESOURCE_KINDS.includes(kind)) return `resources/${kind}/${id}`;
  throw new Error("Unsupported inspection kind.");
};
export const inspectionHash = target => {
  inspectionPath(target);
  return `supervision-detail?${new URLSearchParams({ kind: target.kind, id: target.id })}`;
};
export const inspectionReference = reference => {
  if (reference?.available !== true || typeof reference.detail_url !== "string") return null;
  const prefix = "/api/v1/supervision/";
  if (!reference.detail_url.startsWith(prefix)) return null;
  const path = reference.detail_url.slice(prefix.length), parts = path.split("/");
  const target = parts[0] === "runs" || parts[0] === "resources" ? { kind: parts[1], id: parts[2] } :
    { kind: parts[0] === "analyses" ? "analysis" : parts[0], id: parts[1] };
  try {
    if (inspectionPath(target) !== path || target.id !== reference.id) return null;
    if (target.kind !== reference.kind && !(reference.kind === "gtfs-trips" && target.kind === "auxiliary-trips")) return null;
    return target;
  } catch { return null; }
};
export const inspectionEventTarget = (type, id) => {
  const kind = ({ prediction_run: "prediction", optimization_run: "optimization", yearly_analysis: "analysis", bus_model: "bus-models",
    bus: "buses", depot: "depots", shift: "shifts", auxiliary_trip: "auxiliary-trips", gtfs_route: "gtfs-routes", user: "users", audit_event: "events" })[type];
  try { inspectionPath({ kind, id }); return { kind, id }; } catch { return null; }
};
