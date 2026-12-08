const rows = (value) => Array.isArray(value) ? value : [];
const text = (value) => typeof value === "string" ? value.trim() : "";
const uniqueIds = (values) => [...new Set(values.map(text).filter(Boolean))];

export function modelIdentity(record) {
  const stack = text(record?.prediction_stack ?? record?.predictionStack);
  const release = text(record?.model_name ?? record?.model_release ?? record?.modelRelease);
  return stack && release ? { stack, release } : null;
}

export function summarizePredictionModels(records, current) {
  if (!current) return "unavailable";
  const identities = records.map(modelIdentity);
  const distinct = new Map(identities.filter(Boolean).map((identity) => [
    JSON.stringify([identity.stack, identity.release]), identity,
  ]));
  if (distinct.size > 1) return "mixed";
  if (!identities.length || identities.some((identity) => !identity)) return "unknown";
  const [model] = distinct.values();
  if (model.stack === current.stack && model.release === current.release) return "current";
  return model.stack === "vecto-g2" ? "historical_g2" : "historical";
}

// Final solver references take precedence over the initial reference and mass variants.
export function savedSizingPredictionIds(run) {
  const candidates = [
    Object.values(run?.results?.selected_prediction_run_ids ?? {}),
    rows(run?.results?.prediction_provenance?.prediction_run_ids),
    Object.values(run?.input_params?.reference_prediction_run_ids ?? {}),
    rows(run?.prediction_run_ids),
    rows(run?.input_params?.prediction_run_ids),
    [run?.prediction_run_id],
  ];
  return candidates.map(uniqueIds).find((ids) => ids.length) ?? [];
}

export function savedSizingModelEvidence(run, predictions = []) {
  const ids = savedSizingPredictionIds(run);
  const snapshot = run?.results?.prediction_provenance ?? run?.input_params?.prediction_provenance;
  const snapshotIds = rows(snapshot?.prediction_run_ids);
  // A persisted result snapshot is sufficient if individual forecasts have since disappeared.
  const snapshotMatches = modelIdentity(snapshot)
    && (!snapshotIds.length || ids.every((id) => snapshotIds.includes(id)));
  const byId = new Map(predictions.map((prediction) => [text(prediction.id), prediction]));
  if (!ids.length) return [snapshotMatches ? snapshot : null];
  const references = ids.map((id) => byId.get(id));
  const shifts = rows(run?.input_params?.shift_ids);
  const mappedShifts = Object.keys(
    run?.results?.selected_prediction_run_ids ?? run?.input_params?.reference_prediction_run_ids ?? {},
  );
  const coveredShifts = new Set(mappedShifts.length ? mappedShifts : references.map((row) => row?.shift_id));
  const evidence = references.map((row) => modelIdentity(row) ? row : snapshotMatches ? snapshot : null);
  if (snapshotMatches) evidence.push(snapshot);
  if (!snapshotMatches && shifts.some((id) => !coveredShifts.has(id))) evidence.push(null);
  return evidence;
}

function savedYearlyRows(features) {
  const result = features?.results;
  return [
    ...rows(result?.scenarioResults),
    ...rows(result?.shiftResults).flatMap((shift) => rows(shift?.scenarioResults)),
  ].filter((row) => row?.kpis && !row.error);
}

const rowForecastIds = (row) => uniqueIds([row.predRunId, ...rows(row.predRunIds)]);

export function savedYearlyPredictionIds(features) {
  return uniqueIds(savedYearlyRows(features).flatMap(rowForecastIds));
}

export function savedYearlyModelEvidence(features, predictions = []) {
  const byId = new Map(predictions.map((prediction) => [text(prediction.id), prediction]));
  const savedRows = savedYearlyRows(features);
  if (!savedRows.length) return [null];
  const recordedById = new Map();
  for (const row of savedRows) {
    if (!modelIdentity(row.kpis)) continue;
    for (const id of rowForecastIds(row)) recordedById.set(id, row.kpis);
  }
  return savedRows.flatMap((row) => {
    const ids = rowForecastIds(row);
    const evidence = ids.map((id) => {
      const forecast = byId.get(id);
      return modelIdentity(forecast) ? forecast : recordedById.get(id) ?? null;
    });
    if (modelIdentity(row.kpis) || !ids.length) evidence.push(row.kpis);
    return evidence;
  });
}
