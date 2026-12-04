import { authHeaders, API_ROOT } from "./client";
import { fetchBusModelById } from "./bus-models";
import {
  buildPaginationParams,
  fetchAllPages,
  normalizePaginatedResponse,
} from "./pagination";
import {
  DEFAULT_PASSENGER_WEIGHT_KG,
  DEFAULT_PREDICTION_QUANTILES,
  GREYBOX_PARAMS,
} from "../config/simulation-defaults";
import { normalizeOptimizationRunName } from "../utils/optimization-run";
import { applyMeanFeasibilityBasis } from "../utils/feasibility-demand-basis";
import { selectOptimizationReferences } from "../utils/optimization-references";
import { readDeleteResponse } from "./delete-response";
import { createPredictionRunIndex } from "./prediction-run-index";
import { buildPredictionRunRequestBody } from "./prediction-request";
import {
  buildYearlyAnalysisLcaUrl,
  parameterizedLcaErrorMessage,
} from "./lca-request";

const SIMULATION_PATH = `${API_ROOT}/api/v1/simulation`;

export const fetchPredictionDefault = async () => {
  const response = await fetch(`${SIMULATION_PATH}/prediction-default`, {
    headers: authHeaders(),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Unable to load the current prediction model");
  return response.json();
};

export const resolveOptimizationBasis = async (runId, basis, { start = false, signal } = {}) => {
  if (!runId || !["mean", "aggregate_q95"].includes(basis)) throw new Error("Invalid optimization basis");
  const response = await fetch(`${SIMULATION_PATH}/optimization-runs/${encodeURIComponent(runId)}/basis/${basis}`, {
    method: start ? "POST" : "GET", headers: authHeaders(), signal,
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(typeof payload.detail === "string" ? payload.detail : "Unable to load optimization basis");
  return payload;
};
const YEARLY_ANALYSIS_PATH = `${API_ROOT}/api/v1/yearly-analysis`;
const ECONOMIC_PATH = `${API_ROOT}/api/v1/economic`;

const text = (value) =>
  value === null || value === undefined ? "" : String(value);

const parseJsonBody = (rawBody) => {
  if (!rawBody) return null;
  try {
    return JSON.parse(rawBody);
  } catch {
    return null;
  }
};

const formatErrorMessage = (response, rawBody, fallbackMessage) => {
  let payload = null;
  payload = parseJsonBody(rawBody);

  const message = (
    payload?.detail?.[0]?.msg ??
    payload?.detail ??
    rawBody.trim()
  ) ||
    fallbackMessage;
  const normalized = typeof message === "string" ? message : JSON.stringify(message);
  return `${fallbackMessage} (HTTP ${response.status})${normalized ? `: ${normalized}` : ""}`;
};

export const fetchChargingStopCandidates = async (
  shiftIds,
  { signal } = {}
) => {
  const normalizedShiftIds = [...new Set(
    (Array.isArray(shiftIds) ? shiftIds : [])
      .map((shiftId) => text(shiftId).trim())
      .filter(Boolean)
  )];

  if (!normalizedShiftIds.length) return [];

  const response = await fetch(`${SIMULATION_PATH}/charging-stops/candidates`, {
    method: "POST",
    headers: {
      ...authHeaders(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ shift_ids: normalizedShiftIds }),
    signal,
  });
  const rawBody = await response.text();

  if (!response.ok) {
    throw new Error(
      formatErrorMessage(
        response,
        rawBody,
        "Unable to load charging-stop candidates"
      )
    );
  }

  const payload = parseJsonBody(rawBody);
  return Array.isArray(payload) ? payload : [];
};

const normalizeAuxiliaryHeatingType = (value) => {
  const heatingType = text(value).trim().toLowerCase();
  if (!heatingType || heatingType === "default" || heatingType === "hp") {
    return "default";
  }
  if (heatingType === "diesel" || heatingType === "ebus-dh") {
    return "diesel";
  }
  return "default";
};

const toFiniteNumber = (value) => {
  if (value === "" || (typeof value === "string" && value.trim() === "")) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
};

const parseSpecs = (specs) => {
  if (!specs) return {};
  if (typeof specs === "string") {
    try {
      const parsed = JSON.parse(specs);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof specs === "object" ? specs : {};
};

const computeBatteryPackCases = (specs = {}) => {
  const minBatteryPacksRaw = toFiniteNumber(specs.min_battery_packs);
  const maxBatteryPacksRaw = toFiniteNumber(specs.max_battery_packs);
  const minBatteryPacks =
    minBatteryPacksRaw == null ? null : Math.round(minBatteryPacksRaw);
  const maxBatteryPacks =
    maxBatteryPacksRaw == null ? null : Math.round(maxBatteryPacksRaw);

  if (
    !Number.isFinite(minBatteryPacks) ||
    !Number.isFinite(maxBatteryPacks) ||
    minBatteryPacks <= 0 ||
    maxBatteryPacks < minBatteryPacks
  ) {
    throw new Error("Selected bus model is missing battery pack limits.");
  }

  const batteryPackCases = [];
  for (let packs = minBatteryPacks; packs <= maxBatteryPacks; packs += 1) {
    batteryPackCases.push(packs);
  }

  return batteryPackCases;
};

const buildContextualParameters = ({
  specs,
  occupancyPercent,
  quantiles,
  numBatteryPacks,
}) => {
  const busLengthM = toFiniteNumber(specs.bus_length_m);
  const batteryPackSizeKwh = toFiniteNumber(specs.battery_pack_size_kwh);
  const emptyWeightKg = toFiniteNumber(specs.empty_weight_kg);
  const batteryPackWeightKg = toFiniteNumber(specs.battery_pack_weight_kg);
  const maxPassengers = toFiniteNumber(specs.max_passengers);
  const passengerCount =
    maxPassengers == null
      ? null
      : (maxPassengers * Number(occupancyPercent || 0)) / 100;
  const passengerWeightKg =
    passengerCount == null
      ? null
      : passengerCount * DEFAULT_PASSENGER_WEIGHT_KG;
  const totalWeightKg =
    emptyWeightKg == null ||
    batteryPackWeightKg == null ||
    passengerWeightKg == null
      ? null
      : emptyWeightKg +
        batteryPackWeightKg * numBatteryPacks +
        passengerWeightKg;

  return {
    quantiles,
    ...(busLengthM != null ? { bus_length_m: busLengthM } : {}),
    greybox_params: { ...GREYBOX_PARAMS },
    ...(totalWeightKg != null
      ? { total_weight_kg: Number(totalWeightKg.toFixed(3)) }
      : {}),
    num_battery_packs: numBatteryPacks,
    ...(batteryPackSizeKwh != null
      ? { battery_capacity_kwh: batteryPackSizeKwh * numBatteryPacks }
      : {}),
  };
};

const POLL_INTERVAL_MS = 3000;
const MAX_POLL_ATTEMPTS = 60;

const waitForPredictionRuns = async (runIds, { onProgress, resolveRuns = resolvePredictionRuns } = {}) => {
  const pending = new Set(runIds);
  const reportProgress = () => onProgress?.({
    stage: "predictions", completed: runIds.length - pending.size, total: runIds.length,
  });
  reportProgress();

  for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt++) {
    // `refresh` because polling is the one caller that must not be served a
    // cached status. While many runs are pending this collapses each cycle to a
    // single list request; as the set drains it reverts to per-id lookups.
    const { runs: checks, missing } = await resolveRuns([...pending], {
      refresh: true,
    });

    // A run we just created that the server no longer knows about will never
    // complete, so fail now instead of polling it for three minutes. Request
    // failures are left alone: they retry on the next cycle.
    if (missing.length) {
      throw new Error(`Prediction run ${missing[0]} is no longer available.`);
    }

    for (const run of checks) {
      const id = text(run?.id ?? "");
      const status = text(run?.status ?? "").toLowerCase();

      if (status === "completed" || status === "done") {
        pending.delete(id);
      } else if (status === "failed" || status === "error") {
        throw new Error(`Prediction run ${id} failed.`);
      }
    }

    reportProgress();
    if (pending.size === 0) return;

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }

  throw new Error(
    `Prediction runs did not complete in time (${pending.size} still running).`
  );
};

const extractPredictionRunIds = (payload) => {
  if (!payload || typeof payload !== "object") return [];

  const ids =
    payload.prediction_run_ids ??
    payload.predictionRunIds ??
    [];

  if (Array.isArray(ids) && ids.length) {
    return ids.map((id) => text(id)).filter(Boolean);
  }

  return [];
};

const createPredictionRunVariants = async ({
  shift_ids,
  bus_model_id,
  prediction_params = {},
  pack_count_override = null,
  required_pack_count = null,
  reference_only = false,
  onProgress,
}) => {
  const busModel = await fetchBusModelById(bus_model_id);
  const specs = parseSpecs(busModel?.specs);
  const quantiles =
    Array.isArray(prediction_params.quantiles) &&
    prediction_params.quantiles.length
      ? prediction_params.quantiles
      : DEFAULT_PREDICTION_QUANTILES;
  const occupancyPercent =
    prediction_params.occupancy_percent == null
      ? 50
      : Number(prediction_params.occupancy_percent);
  const allowedPacks = computeBatteryPackCases(specs);
  const batteryPackCases =
    pack_count_override != null
      ? [Math.round(Number(pack_count_override))]
      : reference_only ? [required_pack_count ?? Math.max(...allowedPacks)] : allowedPacks;

  const createdIds = [];
  if (required_pack_count != null && !allowedPacks.includes(required_pack_count)) {
    throw new Error("Selected battery pack count is outside the bus model limits.");
  }

  for (const numBatteryPacks of batteryPackCases) {
    const contextualParameters = buildContextualParameters({
      specs,
      occupancyPercent,
      quantiles,
      numBatteryPacks,
    });

    const payload = await createPredictionRuns({
      shift_ids,
      bus_model_id,
      model_name: prediction_params.model_name,
      prediction_stack: prediction_params.prediction_stack,
      external_temp_celsius:
        prediction_params.external_temp_celsius ?? 15,
      occupancy_percent: occupancyPercent,
      auxiliary_heating_type: normalizeAuxiliaryHeatingType(
        prediction_params.auxiliary_heating_type
      ),
      quantiles,
      num_battery_packs: numBatteryPacks,
      contextual_parameters: contextualParameters,
    });

    const ids = extractPredictionRunIds(payload);
    if (!ids.length) {
      throw new Error(
        `Unable to retrieve the created prediction run IDs for ${numBatteryPacks} battery packs.`
      );
    }
    createdIds.push(...ids);
  }

  const uniqueIds = [...new Set(createdIds)];
  await waitForPredictionRuns(uniqueIds, { onProgress });
  return uniqueIds;
};

/**
 * Create a single prediction run for a known battery pack count (no
 * optimization).  Returns the completed prediction run objects.
 */
export const createSinglePredictionRun = async ({
  shift_ids,
  bus_model_id,
  prediction_params = {},
  num_battery_packs,
  yearly_analysis_id = undefined,
}) => {
  const busModel = await fetchBusModelById(bus_model_id);
  const specs = parseSpecs(busModel?.specs);
  const quantiles =
    Array.isArray(prediction_params.quantiles) &&
    prediction_params.quantiles.length
      ? prediction_params.quantiles
      : DEFAULT_PREDICTION_QUANTILES;
  const occupancyPercent =
    prediction_params.occupancy_percent == null
      ? 50
      : Number(prediction_params.occupancy_percent);
  const contextualParameters = buildContextualParameters({
    specs,
    occupancyPercent,
    quantiles,
    numBatteryPacks: num_battery_packs,
  });

  const payload = await createPredictionRuns({
    shift_ids,
    bus_model_id,
    model_name: prediction_params.model_name,
    prediction_stack: prediction_params.prediction_stack,
    external_temp_celsius: prediction_params.external_temp_celsius ?? 15,
    occupancy_percent: occupancyPercent,
    auxiliary_heating_type: normalizeAuxiliaryHeatingType(
      prediction_params.auxiliary_heating_type
    ),
    quantiles,
    num_battery_packs,
    contextual_parameters: contextualParameters,
    yearly_analysis_id,
  });

  const ids = extractPredictionRunIds(payload);
  if (!ids.length) {
    throw new Error("No prediction run IDs returned.");
  }

  await waitForPredictionRuns(ids);
  const { runs } = await resolvePredictionRuns(ids);
  return runs;
};

/** Submit the full annual forecast matrix once, preserving explicit scenario IDs. */
export const createYearlyPredictionRuns = async ({
  yearly_analysis_id, bus_model_id, scenarios, predictionGroups,
  prediction_params = {}, onProgress,
}) => {
  const response = await fetch(`${SIMULATION_PATH}/yearly-prediction-runs/`, {
    method: "POST", headers: { ...authHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify({
      yearly_analysis_id, bus_model_id,
      ...(prediction_params.model_name ? { model_name: prediction_params.model_name } : {}),
      occupancy_percent: prediction_params.occupancy_percent ?? 50,
      auxiliary_heating_type: normalizeAuxiliaryHeatingType(prediction_params.auxiliary_heating_type),
      quantiles: prediction_params.quantiles ?? DEFAULT_PREDICTION_QUANTILES,
      scenarios: scenarios.map(scenario => ({
        scenario_id: scenario.scenarioId, external_temp_celsius: scenario.temperature,
      })),
      assignments: predictionGroups.flatMap(group => group.shiftIds.map(shift_id => ({
        shift_id, num_battery_packs: group.packs,
      }))),
    }),
  });
  const rawBody = await response.text();
  if (!response.ok) throw new Error(formatErrorMessage(response, rawBody, "Unable to create yearly predictions."));
  const payload = parseJsonBody(rawBody);
  const ids = extractPredictionRunIds(payload);
  const expected = scenarios.length * predictionGroups.reduce((total, group) => total + group.shiftIds.length, 0);
  if (ids.length !== expected || new Set(ids).size !== expected) {
    throw new Error("The yearly forecast response does not cover all scenarios and vehicle blocks.");
  }
  const references = new Map((payload.scenarios ?? []).map(item => [item.scenario_id, item.prediction_run_ids]));
  const referencedIds = [...references.values()].flat();
  if (references.size !== scenarios.length || referencedIds.length !== expected
      || new Set(referencedIds).size !== expected || referencedIds.some(id => !ids.includes(id))) {
    throw new Error("The yearly forecast response contains an invalid scenario mapping.");
  }
  // Poll only this analysis, never the user's entire prediction history.
  const index = createPredictionRunIndex({
    fetchOne: fetchPredictionRun,
    fetchAll: () => fetchPredictionRuns({ yearly_analysis_id }), listThreshold: 1,
  });
  await waitForPredictionRuns(ids, { onProgress, resolveRuns: index.resolve });
  const { byId } = await index.resolve(ids);
  return scenarios.map(scenario => {
    const scenarioIds = references.get(scenario.scenarioId);
    if (scenarioIds?.length !== expected / scenarios.length
        || scenarioIds.some(id => !byId.has(id)
          || Number(byId.get(id).external_temp_celsius) !== Number(scenario.temperature))) {
      throw new Error(`Missing predictions for scenario ${scenario.scenarioId}.`);
    }
    return { scenario, predictionRuns: scenarioIds.map(id => byId.get(id)) };
  });
};

// ── Prediction Runs ──────────────────────────────────────────────────

export const createPredictionRuns = async ({
  shift_ids,
  bus_model_id,
  model_name,
  prediction_stack,
  external_temp_celsius = 15,
  occupancy_percent = 50,
  auxiliary_heating_type = "default",
  quantiles,
  num_battery_packs,
  contextual_parameters,
  yearly_analysis_id = undefined,
} = {}) => {
  if (!Array.isArray(shift_ids) || !shift_ids.length) {
    throw new Error("At least one vehicle block is required.");
  }
  if (!bus_model_id) {
    throw new Error("Bus model is required.");
  }

  const headers = {
    ...authHeaders(),
    "Content-Type": "application/json",
  };

  const body = buildPredictionRunRequestBody({
    shift_ids,
    bus_model_id,
    model_name,
    prediction_stack,
    external_temp_celsius: Number(external_temp_celsius),
    occupancy_percent: Number(occupancy_percent),
    auxiliary_heating_type: normalizeAuxiliaryHeatingType(auxiliary_heating_type),
    quantiles,
    num_battery_packs,
    contextual_parameters,
    yearly_analysis_id,
  });

  const response = await fetch(`${SIMULATION_PATH}/prediction-runs/`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const rawBody = await response.text().catch(() => "");
  const payload = parseJsonBody(rawBody);
  if (!response.ok) {
    throw new Error(formatErrorMessage(response, rawBody, "Unable to create prediction runs."));
  }
  return payload;
};

export const fetchPredictionRuns = async ({ yearly_analysis_id } = {}) => {
  const headers = authHeaders();
  const params = new URLSearchParams();
  if (yearly_analysis_id) params.set("yearly_analysis_id", yearly_analysis_id);
  const qs = params.toString();
  const url = qs
    ? `${SIMULATION_PATH}/prediction-runs/?${qs}`
    : `${SIMULATION_PATH}/prediction-runs/`;
  const response = await fetch(url, { method: "GET", headers });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to load prediction runs.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return payload;
};

export const fetchPredictionRun = async (runId, { signal } = {}) => {
  if (!runId) throw new Error("Missing runId");
  const headers = authHeaders();
  const response = await fetch(
    `${SIMULATION_PATH}/prediction-runs/${encodeURIComponent(runId)}`,
    { method: "GET", headers, signal }
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to load prediction run.";
    const error = new Error(
      typeof message === "string" ? message : JSON.stringify(message)
    );
    // Callers distinguish "this run is gone" (an empty state) from "the request
    // failed" (an error state).
    error.status = response.status;
    throw error;
  }
  return payload;
};

const predictionRunIndex = createPredictionRunIndex({
  fetchOne: fetchPredictionRun,
  fetchAll: fetchPredictionRuns,
});

// Fetch exact saved IDs, including forecasts older than the bounded history list.
// Keep these requests independent from the UI's shared index so cancellation is local.
export const resolveSavedPredictionRuns = async (ids, { signal } = {}) => {
  const wanted = [...new Set(ids.map(String))];
  const found = new Map(), errors = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, wanted.length) }, async () => {
    while (next < wanted.length && !signal?.aborted) {
      const key = wanted[next++];
      try {
        const prediction = await fetchPredictionRun(key, { signal });
        if (String(prediction?.id) !== key) throw new Error('Unexpected prediction run ID');
        found.set(key, prediction);
      }
      catch (error) { if (error.status !== 404) errors.push({ id: key, error }); }
    }
  }));
  return { runs: wanted.filter(key => found.has(key)).map(key => found.get(key)), errors,
    missing: wanted.filter(key => !found.has(key)) };
};

/**
 * Resolves prediction runs by id, batching through the list endpoint when the
 * fan-out is wide enough to be worth it. See `prediction-run-index.js`.
 */
export const resolvePredictionRuns = (ids, options) =>
  predictionRunIndex.resolve(ids, options);

export const primePredictionRuns = (runs) => predictionRunIndex.prime(runs);

export const invalidatePredictionRunIndex = () => predictionRunIndex.invalidate();

export const deletePredictionRun = async (runId) => {
  if (!runId) throw new Error("Missing prediction run ID.");
  predictionRunIndex.invalidate();
  const headers = authHeaders();
  const response = await fetch(
    `${SIMULATION_PATH}/prediction-runs/${encodeURIComponent(runId)}`,
    { method: "DELETE", headers },
  );
  if (response.status === 204 || response.status === 200) {
    return { deleted: true };
  }
  if (response.status === 405) {
    return { deleted: false, reason: "not_supported" };
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to delete prediction run.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return { deleted: true };
};

export const fetchPredictionRunPredictions = async (runId) => {
  if (!runId) throw new Error("Missing runId");
  const headers = authHeaders();
  const response = await fetch(
    `${SIMULATION_PATH}/prediction-runs/${encodeURIComponent(runId)}/predictions`,
    { method: "GET", headers }
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to load predictions.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return payload;
};

const NON_NUMERIC_ECONOMIC_KEYS = new Set(["shift_id", "recurrence", "include_capex"]);

export const fetchEconomicDefaults = async () => {
  const headers = authHeaders();
  const response = await fetch(`${ECONOMIC_PATH}/defaults`, {
    method: "GET",
    headers,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to load economic defaults.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return payload;
};

export const fetchEconomicComparison = async (params = {}) => {
  const headers = authHeaders();
  const query = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (value === null || value === undefined || value === "") return;
    if (!NON_NUMERIC_ECONOMIC_KEYS.has(key) && Number(value) <= 0) return;
    query.set(key, String(value));
  });

  const response = await fetch(`${ECONOMIC_PATH}/comparison?${query.toString()}`, {
    method: "GET",
    headers,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to load economic comparison.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return payload;
};

// ── Optimization Runs ────────────────────────────────────────────────

export const createOptimizationRun = async (params = {}, { onProgress } = {}) => {
  const { shift_ids, charging_stations, pack_count_override, fixed_battery_packs, ...rest } = params;

  if (!Array.isArray(shift_ids) || !shift_ids.length) {
    throw new Error("At least one vehicle block is required.");
  }
  const fixedPacks = fixed_battery_packs ?? pack_count_override ?? null;
  if (rest.mode === "charging_only" && (!Number.isInteger(fixedPacks) || fixedPacks < 1)) {
    throw new Error("Select the battery pack count for charging-only optimisation.");
  }

  const headers = {
    ...authHeaders(),
    "Content-Type": "application/json",
  };

  const predictionRunIds = await createPredictionRunVariants({
    shift_ids,
    bus_model_id: rest.bus_model_id,
    prediction_params: rest.prediction_params,
    // A physical reference is enough; the backend forecasts the chosen mass.
    pack_count_override: null,
    required_pack_count: rest.mode === "charging_only" ? fixedPacks : null,
    reference_only: true,
    onProgress,
  });
  const { runs } = await resolvePredictionRuns(predictionRunIds);
  const referenceIds = selectOptimizationReferences(runs, shift_ids, rest.mode,
    fixedPacks);

  const normalizedRest = { ...rest };
  const normalizedName = normalizeOptimizationRunName(normalizedRest.name);
  if (normalizedName) {
    normalizedRest.name = normalizedName;
  } else {
    delete normalizedRest.name;
  }

  const { prediction_params: _discarded, ...restWithoutPrediction } = normalizedRest;
  const body = applyMeanFeasibilityBasis({
    evaluate_both_bases: true,
    lock_entire_dwell: true,
    shift_ids,
    prediction_run_ids: predictionRunIds,
    ...restWithoutPrediction,
    reference_prediction_run_ids: referenceIds,
  });

  if (Array.isArray(charging_stations) && charging_stations.length) {
    body.charging_stations = charging_stations.map((cs) => {
      const clean = { ...cs };
      if (clean.slot_costs_chf == null) delete clean.slot_costs_chf;
      return clean;
    });
  }

  const OMIT_IF_NULL = [
    "optimality_tol",
    "feasibility_tol",
    "mip_abs_gap",
    "mip_rel_gap",
  ];

  for (const key of OMIT_IF_NULL) {
    if (body[key] == null) delete body[key];
  }

  const bodyJson = JSON.stringify(body);
  console.info("[elettra] POST /optimization-runs/ body:", bodyJson);

  let response;
  try {
    onProgress?.({ stage: "submitting" });
    response = await fetch(`${SIMULATION_PATH}/optimization-runs/`, {
      method: "POST",
      headers,
      body: bodyJson,
    });
  } catch (networkErr) {
    console.error("[elettra] optimization-runs fetch failed:", networkErr);
    throw new Error("Network error creating optimization run: " + networkErr.message);
  }

  const rawBody = await response.text().catch(() => "");
  const payload = parseJsonBody(rawBody);
  console.info(
    "[elettra] POST /optimization-runs/ status:", response.status,
    "payload:", JSON.stringify(payload)
  );

  if (!response.ok) {
    const errorStr = formatErrorMessage(response, rawBody, "Unable to create optimization run.");
    console.error("[elettra] optimization-runs error:", errorStr);
    throw new Error(errorStr);
  }
  return payload;
};

/**
 * Fetch a page of optimization (feasibility evaluation) runs.
 *
 * Returns the standard paginated envelope of `OptimizationRunListItemRead`
 * items (id, user_id, bus_model_id, name, mode, status, created_at,
 * completed_at, electrification_feasible, solver_status, objective_value).
 * When the full record (including `input_params` or `results`) is needed
 * the caller should use `fetchOptimizationRun`.
 *
 * @param {{ skip?: number, limit?: 20 | 50 | 100 }} [params]
 */
export const fetchOptimizationRuns = async ({ skip = 0, limit = 20, includeBasisVariants = false } = {}) => {
  const headers = authHeaders();
  const { skip: normalizedSkip, limit: normalizedLimit } = buildPaginationParams(
    skip,
    limit
  );
  const query = new URLSearchParams();
  query.set("skip", String(normalizedSkip));
  query.set("limit", String(normalizedLimit));
  if (includeBasisVariants) query.set("include_basis_variants", "true");
  const response = await fetch(
    `${SIMULATION_PATH}/optimization-runs/?${query.toString()}`,
    {
      method: "GET",
      headers,
    }
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to load optimization runs.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return normalizePaginatedResponse(payload, normalizedSkip, normalizedLimit);
};

/**
 * Fetch every optimization run available to the current user by paging
 * through `fetchOptimizationRuns`.  Use only when the entire list is
 * actually needed (e.g. selectors building lookup maps).
 */
export const fetchAllOptimizationRuns = ({ includeBasisVariants = false } = {}) =>
  fetchAllPages((params) => fetchOptimizationRuns({...params, includeBasisVariants}));

export const deleteOptimizationRun = async (runId) => {
  if (!runId) throw new Error("Missing runId");
  const headers = authHeaders();
  const response = await fetch(
    `${SIMULATION_PATH}/optimization-runs/${encodeURIComponent(runId)}`,
    { method: "DELETE", headers }
  );
  return readDeleteResponse(response, "Unable to delete optimization run.");
};

export const fetchOptimizationRun = async (runId, { signal } = {}) => {
  if (!runId) throw new Error("Missing runId");
  const headers = authHeaders();
  const response = await fetch(
    `${SIMULATION_PATH}/optimization-runs/${encodeURIComponent(runId)}`,
    { method: "GET", headers, signal }
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to load optimization run.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return payload;
};

export const updateOptimizationRun = async (runId, data = {}) => {
  if (!runId) throw new Error("Missing runId");
  const headers = {
    ...authHeaders(),
    "Content-Type": "application/json",
  };
  const response = await fetch(
    `${SIMULATION_PATH}/optimization-runs/${encodeURIComponent(runId)}`,
    { method: "PATCH", headers, body: JSON.stringify(data) },
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to update optimization run.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return payload;
};

// ── Optimization Run Polling ─────────────────────────────────────────

const OPTIMIZATION_POLL_INTERVAL_MS = 3000;
const OPTIMIZATION_MAX_POLL_ATTEMPTS = 200;
const TERMINAL_OPTIMIZATION_STATUSES = new Set([
  "completed",
  "failed",
  "done",
  "error",
]);

export const waitForOptimizationCompletion = async (runId, { signal, onUpdate } = {}) => {
  for (let attempt = 0; attempt < OPTIMIZATION_MAX_POLL_ATTEMPTS; attempt++) {
    signal?.throwIfAborted();
    const run = await fetchOptimizationRun(runId, { signal });
    onUpdate?.(run);
    const status = text(run?.status ?? "").trim().toLowerCase();
    if (TERMINAL_OPTIMIZATION_STATUSES.has(status)) {
      return run;
    }
    await new Promise((resolve, reject) => {
      const abort = () => { clearTimeout(timer); reject(signal.reason); };
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", abort);
        resolve();
      }, OPTIMIZATION_POLL_INTERVAL_MS);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
    });
  }
  throw new Error(
    "Evaluation is still running. Open the evaluation list later to see its results."
  );
};

// ── Trip Statistics ──────────────────────────────────────────────────

export const fetchPvgisTmy = async ({ latitude, longitude, download = false } = {}) => {
  if (latitude == null || longitude == null) {
    throw new Error("Latitude and longitude are required for PVGIS TMY.");
  }
  const headers = authHeaders();
  const params = new URLSearchParams();
  params.set("latitude", String(latitude));
  params.set("longitude", String(longitude));
  params.set("download", String(download));

  const response = await fetch(
    `${SIMULATION_PATH}/pvgis-tmy/?${params.toString()}`,
    { method: "GET", headers }
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to fetch PVGIS TMY data.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return payload;
};

// ── Weather Temperature Clusters ─────────────────────────────────────

export const fetchWeatherTemperatureClusters = async ({
  latitude,
  longitude,
  k = 8,
  startTime = "05:00",
  endTime = "24:00",
} = {}) => {
  if (latitude == null || longitude == null) {
    throw new Error("Latitude and longitude are required.");
  }
  const headers = authHeaders();
  const params = new URLSearchParams();
  params.set("latitude", String(latitude));
  params.set("longitude", String(longitude));
  params.set("k", String(k));
  params.set("start_time", startTime);
  params.set("end_time", endTime);

  const response = await fetch(
    `${SIMULATION_PATH}/weather-temperature-clusters/?${params.toString()}`,
    { method: "GET", headers }
  );
  if (response.status === 404) {
    return null;
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to fetch weather temperature clusters.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return payload;
};

export const createWeatherTemperatureClusters = async ({
  latitude,
  longitude,
  k = 8,
  startTime = "05:00",
  endTime = "24:00",
} = {}) => {
  if (latitude == null || longitude == null) {
    throw new Error("Latitude and longitude are required.");
  }
  const headers = {
    ...authHeaders(),
    "Content-Type": "application/json",
  };
  const body = {
    latitude,
    longitude,
    k,
    start_time: startTime,
    end_time: endTime,
  };

  const response = await fetch(
    `${SIMULATION_PATH}/weather-temperature-clusters/`,
    { method: "POST", headers, body: JSON.stringify(body) }
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to create weather temperature clusters.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return payload;
};

export const computeTripStatistics = async (tripIds = []) => {
  if (!Array.isArray(tripIds) || !tripIds.length) {
    throw new Error("At least one trip ID is required.");
  }

  const headers = {
    ...authHeaders(),
    "Content-Type": "application/json",
  };

  const response = await fetch(`${SIMULATION_PATH}/trip-statistics/`, {
    method: "POST",
    headers,
    body: JSON.stringify({ trip_ids: tripIds }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to compute trip statistics.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return payload;
};

// ── Yearly Analysis ──────────────────────────────────────────────────

export const fetchYearlyWeatherReference = async (optimizationRunId) => {
  const params = new URLSearchParams({ optimization_run_id: optimizationRunId });
  const response = await fetch(`${YEARLY_ANALYSIS_PATH}/weather-reference?${params}`, { headers: authHeaders() });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.detail ?? 'Unable to resolve yearly weather reference.');
  return payload;
};

export const createYearlyAnalysis = async ({
  name,
  optimization_run_id = null,
  features = {},
  weather_temperature_series_id = null,
  weather_cluster_k,
  weather_cluster_start_time,
  weather_cluster_end_time,
} = {}) => {
  if (!name) throw new Error("Yearly analysis name is required.");

  const headers = {
    ...authHeaders(),
    "Content-Type": "application/json",
  };

  const body = { name, features, weather_cluster_k, weather_cluster_start_time, weather_cluster_end_time };
  if (weather_temperature_series_id) body.weather_temperature_series_id = weather_temperature_series_id;
  if (optimization_run_id) body.optimization_run_id = optimization_run_id;

  const response = await fetch(`${YEARLY_ANALYSIS_PATH}/`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to create yearly analysis.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return payload;
};

/**
 * Fetch a page of yearly analyses.
 *
 * Returns the standard paginated envelope of `YearlyAnalysisListItemRead`
 * items (id, optimization_run_id, name, created_at).  When the full
 * record (including `features`) is needed call `fetchYearlyAnalysis`.
 * The `optimization_run_id` filter is preserved.
 *
 * @param {{ skip?: number, limit?: 20 | 50 | 100, optimization_run_id?: string | null }} [params]
 */
export const fetchYearlyAnalyses = async ({
  skip = 0,
  limit = 20,
  optimization_run_id = null,
} = {}) => {
  const headers = authHeaders();
  const { skip: normalizedSkip, limit: normalizedLimit } = buildPaginationParams(
    skip,
    limit
  );
  const params = new URLSearchParams();
  params.set("skip", String(normalizedSkip));
  params.set("limit", String(normalizedLimit));
  if (optimization_run_id) params.set("optimization_run_id", optimization_run_id);

  const response = await fetch(`${YEARLY_ANALYSIS_PATH}/?${params.toString()}`, {
    method: "GET",
    headers,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to load yearly analyses.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return normalizePaginatedResponse(payload, normalizedSkip, normalizedLimit);
};

/**
 * Fetch every yearly analysis available to the current user (optionally
 * filtered by optimization_run_id) by iterating through the paginated
 * `fetchYearlyAnalyses` endpoint.
 */
export const fetchAllYearlyAnalyses = ({ optimization_run_id = null } = {}) =>
  fetchAllPages((params) =>
    fetchYearlyAnalyses({ ...params, optimization_run_id })
  );

export const fetchYearlyAnalysis = async (id) => {
  if (!id) throw new Error("Missing yearly analysis ID.");
  const headers = authHeaders();
  const response = await fetch(
    `${YEARLY_ANALYSIS_PATH}/${encodeURIComponent(id)}`,
    { method: "GET", headers },
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to load yearly analysis.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return payload;
};

export const fetchYearlyEnergyUncertainty = async (id, predictionRunId, { signal } = {}) => {
  const query = new URLSearchParams({ prediction_run_id: predictionRunId });
  const response = await fetch(
    `${YEARLY_ANALYSIS_PATH}/${encodeURIComponent(id)}/energy-uncertainty?${query}`,
    { method: "GET", headers: authHeaders(), signal },
  );
  if (!response.ok) throw new Error("Yearly energy uncertainty is unavailable.");
  return response.json();
};

export const updateYearlyAnalysis = async (id, data = {}) => {
  if (!id) throw new Error("Missing yearly analysis ID.");
  const headers = {
    ...authHeaders(),
    "Content-Type": "application/json",
  };
  const response = await fetch(
    `${YEARLY_ANALYSIS_PATH}/${encodeURIComponent(id)}`,
    { method: "PATCH", headers, body: JSON.stringify(data) },
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to update yearly analysis.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return payload;
};

export const deleteYearlyAnalysis = async (id) => {
  if (!id) throw new Error("Missing yearly analysis ID.");
  const headers = authHeaders();
  const response = await fetch(
    `${YEARLY_ANALYSIS_PATH}/${encodeURIComponent(id)}`,
    { method: "DELETE", headers },
  );
  if (response.status === 204 || response.status === 200) {
    return { deleted: true };
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to delete yearly analysis.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return { deleted: true };
};

export async function fetchYearlyProjectTco(id, inputs, signal) {
  const response = await fetch(`${YEARLY_ANALYSIS_PATH}/${encodeURIComponent(id)}/costs/project`, {
    method: "POST", headers: { ...authHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify(inputs), signal,
  });
  if (!response.ok) throw new Error(`Project TCO (HTTP ${response.status})`);
  return response.json();
}

export const fetchYearlyAnalysisCosts = async (id, params = {}) => {
  if (!id) throw new Error("Missing yearly analysis ID.");
  const headers = authHeaders();
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value != null && value !== "") query.set(key, String(value));
  });
  const qs = query.toString();
  const response = await fetch(
    `${YEARLY_ANALYSIS_PATH}/${encodeURIComponent(id)}/costs${qs ? `?${qs}` : ""}`,
    { method: "GET", headers },
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to load yearly analysis costs.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return payload;
};

export const fetchYearlyAnalysisEmissions = async (id, params = {}) => {
  if (!id) throw new Error("Missing yearly analysis ID.");
  const headers = authHeaders();
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value != null && value !== "") query.set(key, String(value));
  });
  const qs = query.toString();
  const response = await fetch(
    `${YEARLY_ANALYSIS_PATH}/${encodeURIComponent(id)}/emissions${qs ? `?${qs}` : ""}`,
    { method: "GET", headers },
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to load yearly analysis emissions.";
    throw new Error(typeof message === "string" ? message : JSON.stringify(message));
  }
  return payload;
};

export const fetchYearlyAnalysisLca = async (id, params = {}, { signal } = {}) => {
  if (!id) throw new Error("Missing yearly analysis ID.");
  const response = await fetch(buildYearlyAnalysisLcaUrl(YEARLY_ANALYSIS_PATH, id, params), {
    method: "GET", headers: authHeaders(), signal,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(parameterizedLcaErrorMessage(payload));
  return payload;
};
