import { expect, test } from "@playwright/test";
import { translations } from "../../src/i18n/translations.js";

const g2 = { prediction_stack: "vecto-g2", model_name: "g2-r4" };
const g3 = { prediction_stack: "vecto-g3", model_name: "g3-r1" };
const model = {
  id: "model", user_id: "user", name: "Test bus",
  specs: {
    min_battery_packs: 10, max_battery_packs: 16, battery_pack_size_kwh: 50,
    battery_pack_weight_kg: 300, empty_weight_kg: 18000, bus_length_m: 18, max_passengers: 100,
  },
};
const shift = {
  id: "shift", name: "Test duty", bus_id: "bus", trip_count: 1, structure: [],
  compatible_weekdays: ["monday"], daily_distance_km: 120,
  gtfs_datasets: [{ gtfs_year: 2026, gtfs_file_date: "2025-09-27", valid_from: "2025-12-14", valid_to: "2026-12-12" }],
};
const sizing = (id, identity, predictionId, packs, basis = "mean") => ({
  id, name: id, user_id: "user", bus_model_id: "model", status: "completed", mode: "battery_only",
  prediction_run_ids: [predictionId], electrification_feasible: true, yearly_eligible: true,
  input_params: {
    mode: "battery_only", shift_ids: ["shift"], bus_model_id: "model", consumption_basis: basis,
    service_weekday: "monday", min_soc: .2, max_soc: .9, charging_stations: [],
    prediction_run_ids: [predictionId], reference_prediction_run_ids: { shift: predictionId },
  },
  results: {
    electrification_feasible: true, integrity_audit: { yearly_eligible: true }, forecast_verification: { status: "verified" },
    selected_prediction_run_ids: { shift: predictionId },
    prediction_provenance: { ...identity, prediction_run_ids: [predictionId] },
    battery_results: { shift: { optimized_packs: packs, optimized_kwh: packs * 50, physical_feasible: true } },
    per_bus_summary: [{ shift_id: "shift", shift_name: shift.name, charging_sessions: [] }],
  },
});
const scenarios = [
  { scenarioId: "warm", label: "Custom warmth", temperature: 23.4, occurrences: 249 },
  { scenarioId: "cold", label: "Custom cold", temperature: -4.7, occurrences: 116 },
];
const prediction = (id, identity, extra = {}) => ({
  id, ...identity, shift_id: "shift", bus_model_id: "model", status: "completed",
  external_temp_celsius: -7, occupancy_percent: 40, auxiliary_heating_type: "default",
  contextual_parameters: { num_battery_packs: 16, quantiles: [.05, .5, .95] },
  summary: { total_consumption_kwh: 200, total_distance_km: 120 },
  ...extra,
});

function pairedSizing(ids, identity, referenceId, meanPacks, q95Packs) {
  const basisSummary = { status: "completed", electrification_feasible: true, verification_status: "verified" };
  const basisSummaries = { mean: basisSummary, aggregate_q95: basisSummary };
  const member = (basis, packs) => {
    const run = sizing(ids[basis], identity, referenceId, packs, basis);
    run.input_params.basis_run_ids = ids;
    run.input_params.paired_basis_role = basis === "mean" ? "primary" : "comparison";
    run.basis_summaries = basisSummaries;
    return run;
  };
  return { mean: member("mean", meanPacks), aggregate_q95: member("aggregate_q95", q95Packs) };
}

async function mockApp(page, { language = "it", annualModel = g2, baseModel = g2, annualBasis = "mean" } = {}) {
  const oldBasisIds = { mean: "old-sizing", aggregate_q95: "old-q95" };
  const basisIds = { mean: "new-sizing", aggregate_q95: "new-q95" };
  const source = pairedSizing(oldBasisIds, baseModel, "old-reference", 12, 13);
  const newlySized = pairedSizing(basisIds, g3, "new-reference", 14, 15);
  const annualForecasts = scenarios.map((item) =>
    prediction(`old-${item.scenarioId}`, annualModel, {
      external_temp_celsius: item.temperature, occupancy_percent: 42,
      contextual_parameters: { yearly_scenario_id: item.scenarioId, quantiles: [.05, .5, .95] },
    })
  );
  const savedAnnual = {
    id: "old-annual", name: "Annual baseline", optimization_run_id: oldBasisIds[annualBasis],
    weather_temperature_series_id: "old-weather-series", weather_cluster_k: 2,
    weather_cluster_start_time: "08:00:00", weather_cluster_end_time: "18:00:00",
    features: {
      config: { bus_model_id: "model", shift_ids: ["shift"], occupancy_percent: 42,
        auxiliary_heating_type: "default", weather_reference: { depot_name: "Original depot" } },
      scenarios,
      results: { status: "completed", scenarioResults: scenarios.map((item) => ({
        ...item, predRunId: `old-${item.scenarioId}`, kpis: { totalEnergyKwh: 200, distanceKm: 120 },
      })) },
    },
  };
  const writes = [];
  const newForecasts = [];
  let newAnnual = null;
  const readNewSizing = () => writes.some((item) => item.path.endsWith("/optimization-runs/"));
  await page.addInitScript((code) => {
    localStorage.setItem("access_token", "browser-test");
    localStorage.setItem("elettra_lang", code);
  }, language);
  await page.route("**/auth/me", (route) => route.fulfill({ json: { id: "user", role: "analyst", company_id: "company" } }));
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const body = request.postDataJSON();
    if (method !== "GET") writes.push({ method, path, body });
    let json;
    if (path.endsWith("/version")) json = { version: "test" };
    else if (path.endsWith("/prediction-default")) {
      expect(request.headers().authorization).toBe("Bearer browser-test");
      json = g3;
    } else if (path.endsWith("/bus-models/")) json = [model];
    else if (path.endsWith("/bus-models/model")) json = model;
    else if (path.endsWith("/buses/")) json = [{ id: "bus", user_id: "user", bus_model_id: "model" }];
    else if (path.endsWith("/shifts/")) json = [shift];
    else if (path.includes("/shifts/shift")) json = shift;
    else if (path.endsWith("/prediction-runs/") && method === "POST") json = { prediction_run_ids: ["new-reference"] };
    else if (path.endsWith("/prediction-runs/")) {
      const id = url.searchParams.get("yearly_analysis_id");
      json = id === "old-annual" ? annualForecasts : id === "new-annual" ? newForecasts : [];
    } else if (path.endsWith("/prediction-runs/old-reference")) json = prediction("old-reference", baseModel);
    else if (path.endsWith("/prediction-runs/new-reference")) json = prediction("new-reference", g3);
    else if (path.endsWith("/optimization-runs/") && method === "POST") {
      json = { optimization_run_id: basisIds.mean, basis_run_ids: basisIds };
    } else if (path.endsWith("/optimization-runs/")) json = readNewSizing() ? [source.mean, newlySized.mean] : [source.mean];
    else if (path.endsWith(`/optimization-runs/${oldBasisIds.mean}`)) json = source.mean;
    else if (path.endsWith(`/optimization-runs/${oldBasisIds.aggregate_q95}`)) json = source.aggregate_q95;
    else if (path.endsWith(`/optimization-runs/${basisIds.mean}`)) json = newlySized.mean;
    else if (path.endsWith(`/optimization-runs/${basisIds.aggregate_q95}`)) json = newlySized.aggregate_q95;
    else if (path.endsWith("/yearly-analysis/") && method === "GET") json = [savedAnnual];
    else if (path.endsWith("/yearly-analysis/") && method === "POST") {
      newAnnual = { ...body, id: "new-annual" };
      json = newAnnual;
    } else if (path.endsWith("/yearly-analysis/old-annual")) json = savedAnnual;
    else if (path.endsWith("/yearly-analysis/new-annual")) {
      if (method === "PATCH") newAnnual = { ...newAnnual, ...body };
      json = newAnnual;
    } else if (path.endsWith("/yearly-prediction-runs/") && method === "POST") {
      const result = body.scenarios.map((item) => {
        const id = `new-${item.scenario_id}`;
        newForecasts.push(prediction(id, g3, { external_temp_celsius: item.external_temp_celsius }));
        return { scenario_id: item.scenario_id, prediction_run_ids: [id] };
      });
      json = { prediction_run_ids: result.flatMap((item) => item.prediction_run_ids), scenarios: result };
    } else json = [];
    return route.fulfill({ json });
  });
  return writes;
}

async function submit(page, pageClass, confirmRole) {
  await page.locator(`.${pageClass} form button[type="submit"]`).click();
  const confirm = page.locator(`dialog[data-role="${confirmRole}"]`);
  await expect(confirm).toBeVisible();
  await confirm.locator('[data-role="evaluation-confirm-start"]').click();
}

test("a G2 sizing copy starts new forecasts with the current backend default", async ({ page }) => {
  const writes = await mockApp(page);
  await page.goto("./#simulation-runs");
  await page.locator('tr[data-id="old-sizing"] [data-row-action="details"]').click();
  const warning = page.locator('[data-role="prediction-model-notice"]');
  await expect(warning).toContainText(translations.it["simulation.prediction_model_historical_g2"]);
  await warning.getByRole("button", { name: translations.it["simulation.prediction_model_copy"] }).click();
  await expect(page.locator("#simulation-name")).toHaveValue("old-sizing_copia");
  await expect(page.locator("#simulation-service-weekday")).toHaveValue("monday");
  await submit(page, "add-simulation", "evaluation-confirm");
  await expect(page.locator('[data-role="results-page-title"]')).toContainText("new-sizing");
  await expect(warning).toBeHidden();
  const copiedPrediction = writes.find((entry) => entry.path.endsWith("/prediction-runs/")).body;
  expect(copiedPrediction).toMatchObject({ occupancy_percent: 40, external_temp_celsius: -7 });
  expect(copiedPrediction).not.toHaveProperty("model_name");
  expect(copiedPrediction).not.toHaveProperty("prediction_stack");
  const submitted = writes.find((entry) => entry.path.endsWith("/optimization-runs/")).body;
  expect(submitted.prediction_run_ids).toEqual(["new-reference"]);
  expect(writes.some((entry) => entry.path.endsWith("/old-sizing"))).toBe(false);
});

for (const annualBasis of ["mean", "aggregate_q95"]) {
  test(`a G2 annual copy recalculates ${annualBasis} sizing before submitting the original scenarios`, async ({ page }) => {
  const writes = await mockApp(page, { annualBasis });
  const selectedSizingId = annualBasis === "mean" ? "new-sizing" : "new-q95";
  const selectedPacks = annualBasis === "mean" ? 14 : 15;
  await page.goto("./#yearly-analysis-runs");
  await page.locator('tr[data-id="old-annual"] [data-row-action="details"]').click();
  const warning = page.locator('[data-role="prediction-model-notice"]');
  await expect(warning).toContainText(translations.it["simulation.prediction_model_historical_g2"]);
  await warning.locator('[data-action="copy-current-model"]').click();
  await expect(page.locator('[data-role="current-model-copy-step"]')).toBeVisible();
  expect(writes.some((entry) => entry.path.endsWith("/yearly-analysis/"))).toBe(false);
  await expect(page.locator("#simulation-service-weekday")).toHaveValue("monday");
  await submit(page, "add-simulation", "evaluation-confirm");

  await expect(page.locator('[data-role="base-run-select"]')).toHaveValue("new-sizing");
  await expect(page.locator('[data-role="base-run-select"]')).toBeDisabled();
  await expect(page.locator('[data-role="sizing-basis-select"]')).toHaveValue(annualBasis);
  await expect(page.locator('[data-role="occupancy-select"]')).toHaveValue("42");
  await expect(page.locator('[data-role="scenarios-body"]')).toContainText("-4.7");
  await submit(page, "create-yearly-analysis", "yearly-confirm");
  await expect(page.locator('[data-role="page-title"]')).toContainText("Annual baseline_copia");
  await expect(warning).toBeHidden();

  const created = writes.find((entry) => entry.path.endsWith("/yearly-analysis/")).body;
  expect(created).toMatchObject({
    optimization_run_id: selectedSizingId,
    weather_temperature_series_id: "old-weather-series",
    weather_cluster_k: 2, weather_cluster_start_time: "08:00:00", weather_cluster_end_time: "18:00:00",
    features: { scenarios, config: { occupancy_percent: 42 } },
  });
  const annualForecast = writes.find((entry) => entry.path.endsWith("/yearly-prediction-runs/")).body;
  expect(annualForecast).toMatchObject({
    yearly_analysis_id: "new-annual", occupancy_percent: 42,
    assignments: [{ shift_id: "shift", num_battery_packs: selectedPacks }],
    scenarios: scenarios.map(({ scenarioId, temperature }) => ({ scenario_id: scenarioId, external_temp_celsius: temperature })),
  });
  expect(annualForecast).not.toHaveProperty("model_name");
  expect(annualForecast).not.toHaveProperty("prediction_stack");
  expect(writes.some((entry) => /\/old-(annual|sizing|q95)$/.test(entry.path))).toBe(false);
});
}

test("a current annual forecast with old sizing shows mixed provenance", async ({ page }) => {
  await mockApp(page, { annualModel: g3, language: "fr" });
  await page.goto("./#yearly-analysis-runs");
  await page.locator('tr[data-id="old-annual"] [data-row-action="details"]').click();
  const warning = page.locator('[data-role="prediction-model-notice"]');
  await expect(warning).toContainText(translations.fr["simulation.prediction_model_mixed"]);
  await expect(warning.getByRole("button", { name: translations.fr["simulation.prediction_model_copy"] })).toBeVisible();
});

test("an annual copy keeps an already current and eligible sizing result", async ({ page }) => {
  const writes = await mockApp(page, { baseModel: g3 });
  await page.goto("./#yearly-analysis-runs");
  await page.locator('tr[data-id="old-annual"] [data-row-action="details"]').click();
  await page.locator('[data-action="copy-current-model"]').click();
  await expect(page.locator('[data-role="base-run-select"]')).toHaveValue("old-sizing");
  await expect(page.locator('[data-role="base-run-select"]')).toBeDisabled();
  await expect(page.locator('[data-role="occupancy-select"]')).toHaveValue("42");
  await expect(page.locator('[data-role="scenarios-body"]')).toContainText("-4.7");
  expect(writes.some((entry) => entry.path.endsWith("/optimization-runs/"))).toBe(false);
});
