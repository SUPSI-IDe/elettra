import test from "node:test";
import assert from "node:assert/strict";
import {
  modelIdentity, savedSizingModelEvidence, savedSizingPredictionIds,
  savedYearlyModelEvidence, savedYearlyPredictionIds, summarizePredictionModels,
} from "../src/utils/prediction-model-provenance.js";
import { copiedPredictionParams } from "../src/utils/evaluation-duplication.js";
import { savedYearlyCopySettings } from "../src/utils/yearly-analysis-duplication.js";
import { translations } from "../src/i18n/translations.js";

const g2 = { prediction_stack: "vecto-g2", model_name: "g2-r4" };
const g3 = { prediction_stack: "vecto-g3", model_name: "g3-r1" };
const current = modelIdentity(g3);
const status = (evidence) => summarizePredictionModels(evidence, current);

test("compares the exact recorded stack and release", () => {
  assert.equal(status([g3]), "current");
  assert.equal(status([g2]), "historical_g2");
  assert.equal(status([{ ...g3, model_name: "g3-r0" }]), "historical");
  assert.equal(status([g2, g3]), "mixed");
  assert.equal(status([g2, { ...g2, model_name: "g2-r3" }]), "mixed");
  assert.equal(status([g2, null]), "unknown");
  assert.equal(status([{ prediction_stack: "vecto-g2" }]), "unknown");
  assert.equal(summarizePredictionModels([g2], null), "unavailable");
});

test("sizing reads the final forecast references and persisted result provenance", () => {
  const run = {
    input_params: {
      shift_ids: ["a"],
      prediction_params: g3,
      reference_prediction_run_ids: { a: "initial" },
    },
    prediction_run_ids: ["initial", "final"],
    results: {
      selected_prediction_run_ids: { a: "final" },
      prediction_provenance: { ...g2, prediction_run_ids: ["final"] },
    },
  };
  assert.deepEqual(savedSizingPredictionIds(run), ["final"]);
  assert.equal(status(savedSizingModelEvidence(run, [{ id: "initial", ...g3 }])), "historical_g2");
  assert.equal(status(savedSizingModelEvidence(run, [{ id: "final", ...g3 }])), "mixed");
  delete run.results.prediction_provenance;
  assert.equal(status(savedSizingModelEvidence(run, [{ id: "initial", ...g3 }])), "unknown");
});

test("yearly provenance uses only the forecasts that contributed to saved results", () => {
  const features = { results: {
    scenarioResults: [
      { kpis: { totalEnergyKwh: 100 }, predRunIds: ["a", "b"] },
      { kpis: { totalEnergyKwh: 200 }, predRunId: "failed", error: "failed" },
    ],
    shiftResults: [{ scenarioResults: [
      { kpis: { predictionStack: "vecto-g2", modelRelease: "g2-r4" }, predRunId: "a" },
    ] }],
  } };
  assert.deepEqual(savedYearlyPredictionIds(features), ["a", "b"]);
  const unrelated = { id: "failed", ...g3 };
  assert.equal(status(savedYearlyModelEvidence(features, [unrelated])), "unknown");
  assert.equal(status(savedYearlyModelEvidence(features, [{ id: "b", ...g2 }, unrelated])), "historical_g2");
  assert.equal(status([...savedYearlyModelEvidence(features, [{ id: "b", ...g2 }]), g3]), "mixed");
});

test("a current-model evaluation copy carries settings without historical model or prediction identifiers", () => {
  const weather = { external_temp_celsius: -7, occupancy_percent: 55, auxiliary_heating_type: "diesel" };
  const saved = { ...g2, prediction_run_ids: ["old"], ...weather };
  const predictions = [{ ...g2, ...weather }, { ...g3, ...weather }];
  assert.deepEqual(copiedPredictionParams(predictions, saved, { useCurrentModel: true }), weather);
  assert.throws(() => copiedPredictionParams([
    ...predictions, { ...g2, ...weather, external_temp_celsius: 10 },
  ], saved, { useCurrentModel: true }));
});

test("an annual copy preserves the original scenario and weather binding", () => {
  const scenarios = [{ scenarioId: "heat", label: "Heat", temperature: 32.4, occurrences: 365 }];
  const analysis = {
    weather_temperature_series_id: "series",
    weather_cluster_k: 1, weather_cluster_start_time: "07:00",
    features: { scenarios, config: { occupancy_percent: 0, auxiliary_heating_type: "default" } },
  };
  assert.deepEqual(savedYearlyCopySettings(analysis, []), {
    scenarios, occupancyPercent: 0, heatingType: "default", quantiles: null, weatherReference: undefined,
    weatherSeriesId: "series", weatherClusterK: 1, weatherClusterStartTime: "07:00", weatherClusterEndTime: undefined,
  });
  assert.equal(savedYearlyCopySettings(analysis, [{ occupancy_percent: 20 }, { occupancy_percent: 25 }]), null);
});

test("each supported locale translates the model notices and copy instructions", () => {
  const keys = Object.keys(translations.en).filter((key) => key.startsWith("simulation.prediction_model_"));
  assert.ok(keys.length > 0);
  for (const lang of ["it", "en", "fr", "de"]) {
    for (const key of keys) assert.ok(translations[lang][key], `${lang}: ${key}`);
  }
  assert.equal(translations.it["simulation.prediction_model_historical"],
    "Analisi calcolata con un modello di consumo superato");
  assert.equal(translations.it["simulation.prediction_model_historical_g2"],
    "Analisi calcolata con un modello di consumo superato (VECTO G2)");
});
