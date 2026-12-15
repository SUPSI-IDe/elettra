import { installIdentityAgencyFixture } from "../../test-support/identity-agency-fixture.js";
import { expect, test } from "@playwright/test";

const battery = (name, packs) => ({
  shift_name: name,
  base_packs: 6,
  base_kwh: 300,
  optimized_packs: packs,
  optimized_kwh: packs * 50,
  required_total_packs: packs,
  max_physical_packs: 16,
  max_physical_kwh: 800,
  physical_feasible: true,
});

const optimizationRun = (id, basis, packs, options = {}) => {
  const { basisIds, feasible = true, yearlyEligible = true } = options;
  return {
    id,
    user_id: "user-1",
    name: "Worst-case feasibility",
    status: "completed",
    input_params: {
      mode: "joint",
      bus_model_id: "bus-1",
      shift_ids: ["morning", "evening"],
      prediction_run_ids: ["base-prediction"],
      ...(basis && { consumption_basis: basis }),
      ...(basisIds && {
        basis_run_ids: basisIds,
        paired_basis_role: basis === "mean" ? "primary" : "comparison",
      }),
      min_soc: 0.2,
      max_soc: 0.9,
      charging_stations: [{
        stop_id: "depot", stop_name: "Depot", num_slots: 3, max_power_per_slot_kw: 150,
      }],
    },
    results: {
      integrity_audit: { yearly_eligible: yearlyEligible },
      electrification_feasible: feasible,
      battery_results: feasible ? {
        morning: battery("Morning stored name", packs[0]),
        evening: battery("Evening stored name", packs[1]),
      } : {},
      installed_chargers: {
        depot: { stop_name: "Depot", num_slots: 2, max_power_per_slot_kw: 150 },
      },
      per_bus_summary: [
        { shift_id: "morning", charging_sessions: [] },
        { shift_id: "evening", charging_sessions: [] },
      ],
    },
  };
};

const runSummary = (run, comparison) => {
  const base = {
    id: run.id,
    user_id: run.user_id,
    name: run.name,
    status: run.status,
    bus_model_id: run.input_params.bus_model_id,
    consumption_basis: run.input_params.consumption_basis,
    electrification_feasible: run.results.electrification_feasible,
    yearly_eligible: run.results.integrity_audit.yearly_eligible,
  };
  const basisSummary = ({ status, results }) => ({
    status,
    electrification_feasible: results.electrification_feasible,
    verification_status: results.electrification_feasible ? "verified" : "infeasible",
  });
  return comparison ? { ...base, basis_summaries: {
    mean: basisSummary(run), aggregate_q95: basisSummary(comparison),
  } } : base;
};

async function openCreationForm(page, { viaNavigation = false } = {}) {
  await page.addInitScript(() => localStorage.setItem("access_token", "test-token"));
  await page.route("**/auth/me", route => route.fulfill({ json: { id: "user-1", role: "analyst", company_id: "test-agency" } }));
  if (viaNavigation) {
    await page.goto("./#create-yearly-analysis");
    return;
  }
  await page.goto("./");
  await expect(page.locator(".home-page")).toBeVisible();
  await page.evaluate(async () => {
    localStorage.setItem("access_token", "test-token");
    const { setCurrentUserId } = await import("/elettra/src/store.js");
    setCurrentUserId("user-1");
    const template = await fetch(
      "/elettra/src/pages/Simulation/YearlyAnalysis/create-yearly-analysis.html",
    ).then((response) => response.text());
    document.body.innerHTML = template;
    const { initializeCreateYearlyAnalysis } = await import(
      "/elettra/src/pages/Simulation/YearlyAnalysis/create-yearly-analysis.js"
    );
    window.__yearlyCleanup = await initializeCreateYearlyAnalysis(document);
  });
}

const completedPrediction = (id, shiftId, temperature, energy, distance) => ({
  id,
  shift_id: shiftId,
  bus_model_id: "bus-1",
  status: "completed",
  external_temp_celsius: temperature,
  prediction_stack: "vecto-g2",
  model_name: "vecto-release-1",
  auxiliary_estimator_release: "aux-release-1",
  summary: {
    total_consumption_kwh: energy,
    total_drivetrain_kwh: energy * 0.75,
    total_auxiliary_kwh: energy * 0.25,
    total_distance_km: distance,
    consumption_per_km_kwh: energy / distance,
    drivetrain_per_km_kwh: energy * 0.75 / distance,
    auxiliary_per_km_kwh: energy * 0.25 / distance,
    energy_uncertainty: {
      method: "independent-trip-q95-conditional-v1",
      daily_kwh: { q05: energy * 0.9, q50: energy - 1, q95: energy * 1.1 },
      scenario_daily_kwh: temperature === -5
        ? { q05: 190, q50: 197, q95: 210 }
        : { q05: 138, q50: 147, q95: 160 },
      scenario_prediction_run_ids: temperature === -5
        ? ["cold-evening", "cold-morning"]
        : ["warm-evening", "warm-morning"],
    },
  },
});

for (const failure of [false, true]) {
test(`annual forecast in one request: ${failure ? "failure" : "success"}`, async ({ page }) => {
  const selectedRunId = failure ? "base-run" : "q95-run";
  const selectedPacks = failure ? [8, 12] : [10, 14];
  const basisIds = { mean: "base-run", aggregate_q95: "q95-run" };
  const mean = optimizationRun(basisIds.mean, failure ? null : "mean", [8, 12], {
    basisIds: failure ? undefined : basisIds,
  });
  const q95 = failure ? null : optimizationRun(basisIds.aggregate_q95, "aggregate_q95", [10, 14], { basisIds });
  const detailRequests = [];
  const predictionRuns = {
    "cold-evening": completedPrediction("cold-evening", "evening", -5, 80, 40),
    "cold-morning": completedPrediction("cold-morning", "morning", -5, 120, 60),
    "warm-evening": completedPrediction("warm-evening", "evening", 20, 60, 40),
    "warm-morning": completedPrediction("warm-morning", "morning", 20, 90, 60),
  };
  const predictionRequests = [];
  let initialCreateBody = null;
  let savedPatch = null;
  const selectionLoads = {
    busModel: 0,
    shifts: 0,
    prediction: 0,
  };
  let releasePredictions;
  const predictionGate = new Promise(resolve => { releasePredictions = resolve; });
  page.on("dialog", dialog => { throw new Error(`Unexpected browser dialog: ${dialog.message()}`); });

  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const method = request.method();
    const url = new URL(request.url());
    const path = url.pathname;

    if (method === "GET" && path === "/api/v1/simulation/optimization-runs/") {
      expect(url.searchParams.get("include_basis_variants")).not.toBe("true");
      await route.fulfill({ json: [runSummary(mean, q95)] });
      return;
    }

    const run = [mean, q95].find((item) => item && path.endsWith(`/optimization-runs/${item.id}`));
    if (method === "GET" && run) {
      detailRequests.push(run.id);
      await route.fulfill({ json: run });
      return;
    }

    if (method === "GET" && path === "/api/v1/user/bus-models/") {
      await route.fulfill({ json: [{
        id: "bus-1",
        user_id: "user-1",
        name: "Bus model",
        manufacturer: "Maker",
      }] });
      return;
    }

    if (method === "GET" && path === "/api/v1/user/bus-models/bus-1") {
      selectionLoads.busModel += 1;
      await route.fulfill({ json: {
        id: "bus-1",
        specs: {
          battery_pack_size_kwh: 50,
          battery_pack_weight_kg: 400,
          empty_weight_kg: 12_000,
          max_passengers: 80,
          bus_length_m: 12,
        },
      } });
      return;
    }

    const shiftMatch = path.match(/^\/api\/v1\/user\/shifts\/(morning|evening)$/);
    if (method === "GET" && shiftMatch) {
      selectionLoads.shifts += 1;
      const shiftId = shiftMatch[1];
      await route.fulfill({ json: {
        id: shiftId,
        name: shiftId === "morning" ? "Morning service" : "Evening service",
        distance_km: shiftId === "morning" ? 60 : 40,
        trip_ids: [shiftId === "morning" ? "trip-morning" : "trip-evening"],
      } });
      return;
    }

    if (method === "GET" && path === "/api/v1/gtfs/gtfs-stops/by-trip/trip-morning") {
      await route.fulfill({ json: [{ stop_lat: 46.01, stop_lon: 8.96 }] });
      return;
    }

    if (method === "GET" && path === "/api/v1/yearly-analysis/weather-reference") {
      expect([mean.id, q95?.id]).toContain(url.searchParams.get("optimization_run_id"));
      await route.fulfill({json: {latitude: 47.2, longitude: 9.3, depot_name: 'Arrival depot B',
        weather_temperature_series_id: 'series-arrival-b', resolution: 'arrival-depot:b'}});
      return;
    }

    if (method === "GET" && path === "/api/v1/simulation/weather-temperature-clusters/") {
      expect(new URL(request.url()).searchParams.get('latitude')).toBe('47.2');
      expect(new URL(request.url()).searchParams.get('longitude')).toBe('9.3');
      await route.fulfill({ json: { clusters: [
        { label: "Cold", centroid_daily_avg_temp: -5, occurrences: 100 },
        { label: "Warm", centroid_daily_avg_temp: 20, occurrences: 265 },
      ] } });
      return;
    }

    if (method === "GET" && path === "/api/v1/simulation/prediction-runs/base-prediction") {
      selectionLoads.prediction += 1;
      await route.fulfill({ json: {
        id: "base-prediction",
        shift_id: "morning",
        external_temp_celsius: -10,
        occupancy_percent: 100,
        auxiliary_heating_type: "default",
        contextual_parameters: { quantiles: [0.05, 0.5, 0.95] },
      } });
      return;
    }

    if (method === "POST" && path === "/api/v1/yearly-analysis/") {
      initialCreateBody = request.postDataJSON();
      expect(initialCreateBody.weather_temperature_series_id).toBe('series-arrival-b');
      expect(initialCreateBody.features.config.weather_reference.depot_name).toBe('Arrival depot B');
      await route.fulfill({ json: { id: "yearly-1", ...initialCreateBody } });
      return;
    }

    if (method === "POST" && path === "/api/v1/simulation/yearly-prediction-runs/") {
      const body = request.postDataJSON();
      predictionRequests.push(body);
      await predictionGate;
      // Reverse both scenarios and duty IDs: association must use IDs, not positions.
      const scenarios = [...body.scenarios].reverse().map(scenario => ({
        scenario_id: scenario.scenario_id,
        prediction_run_ids: [...body.assignments].reverse().map(({ shift_id }) =>
          `${scenario.external_temp_celsius === -5 ? "cold" : "warm"}-${shift_id}`),
      }));
      await route.fulfill({ json: {
        prediction_run_ids: scenarios.flatMap(scenario => scenario.prediction_run_ids), scenarios,
      } });
      return;
    }

    if (method === "GET" && path === "/api/v1/simulation/prediction-runs/") {
      expect(new URL(request.url()).searchParams.get('yearly_analysis_id')).toBe('yearly-1');
      await route.fulfill({ json: Object.values(predictionRuns).reverse().map(run => failure ? { ...run, status: 'failed' } : run) });
      return;
    }

    const predictionMatch = path.match(/^\/api\/v1\/simulation\/prediction-runs\/(.+)$/);
    if (method === "GET" && predictionMatch && predictionRuns[predictionMatch[1]]) {
      await route.fulfill({ json: predictionRuns[predictionMatch[1]] });
      return;
    }

    if (method === "PATCH" && path === "/api/v1/yearly-analysis/yearly-1") {
      savedPatch = request.postDataJSON();
      await route.fulfill({ json: { id: "yearly-1", ...savedPatch } });
      return;
    }

    await route.fulfill({ status: 404, json: { detail: `Unused test route: ${method} ${path}` } });
  });

  await openCreationForm(page);

  expect(detailRequests).toEqual([]);
  expect(selectionLoads).toEqual({
    busModel: 0,
    shifts: 0,
    prediction: 0,
  });

  const baseSelect = page.locator('[data-role="base-run-select"]');
  const basisSelect = page.locator('[data-role="sizing-basis-select"]');
  const selectedConfig = page.locator('[data-role="config-summary-body"]');
  await expect(basisSelect).toHaveAccessibleName(/How would you like to account for uncertainty in predicted consumption/);
  await expect(basisSelect).toBeDisabled();
  expect(await baseSelect.locator('option[value]:not([value=""])').evaluateAll(options =>
    options.map(option => option.value))).toEqual([mean.id]);
  await baseSelect.selectOption(mean.id);
  await expect(basisSelect).toHaveValue("mean");
  await expect(basisSelect.locator("option:checked")).toHaveText("Mean scenario");
  await expect(basisSelect).toHaveAccessibleDescription("Uses the configuration sized for mean predicted consumption.");
  await expect(selectedConfig).toContainText("8 / 12");
  await expect(page.locator('[data-role="scenarios-body"] tr')).toHaveCount(2);
  expect(selectionLoads).toEqual({
    busModel: 1,
    shifts: 2,
    prediction: 1,
  });
  if (failure) {
    await expect(basisSelect.locator('option[value="aggregate_q95"]')).toBeDisabled();
  } else {
    await expect(basisSelect.locator('option[value="mean"]')).toBeEnabled();
    await expect(basisSelect.locator('option[value="aggregate_q95"]')).toBeEnabled();
    expect([...detailRequests].sort()).toEqual([mean.id, q95.id].sort());
    await basisSelect.selectOption("aggregate_q95");
    await expect(baseSelect).toHaveValue(mean.id);
    await expect(basisSelect.locator("option:checked")).toHaveText("Conservative scenario (Q95)");
    await expect(basisSelect).toHaveAccessibleDescription("Uses the configuration sized for the 95th percentile of predicted consumption.");
    await expect(selectedConfig).toContainText("10 / 14");
    await expect(page.locator('[data-role="scenarios-body"] tr')).toHaveCount(2);
  }
  await page.locator("#ya-analysis-name").fill("Multi-shift annual analysis");
  const submit = page.locator('button[type="submit"]');
  await submit.click();
  const confirmation = page.getByRole('dialog', {name: 'Start this yearly analysis?'});
  await expect(confirmation).toBeVisible();
  await expect(confirmation.locator('[data-role="confirm-weather"]')).toHaveText('Arrival depot B');
  await expect(confirmation.locator('[data-role="confirm-shifts"]')).toHaveText('2');
  await expect(confirmation.locator('[data-role="confirm-scenarios"]')).toHaveText('2');
  await confirmation.getByRole('button', {name:'Cancel', exact:true}).click();
  await expect(confirmation).not.toBeVisible();
  expect(initialCreateBody).toBeNull();
  await expect(page.locator('#ya-analysis-name')).toHaveValue('Multi-shift annual analysis');
  await submit.click();
  await page.keyboard.press('Escape');
  await expect(confirmation).not.toBeVisible();
  expect(initialCreateBody).toBeNull();
  await submit.click();
  await confirmation.getByRole('button', {name:'Start analysis', exact:true}).click();
  const progress = page.getByRole('dialog', {name:'Yearly analysis in progress'});
  await expect(progress).toBeVisible();
  await expect(progress.locator('[data-role="progress-message"]')).toContainText('Forecasting all 2 weather scenarios together');
  await expect(progress.locator('progress')).toHaveAttribute('value','0');
  await expect(progress.locator('progress')).toHaveAttribute('max','4');
  await expect(progress.locator('[data-role="progress-count"]')).toHaveText('Forecasts completed: 0/4');
  const bounds = await progress.boundingBox();
  const viewport = page.viewportSize();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
  await page.keyboard.press('Escape');
  await expect(progress).toBeVisible();
  releasePredictions();

  await expect.poll(() => savedPatch).not.toBeNull();

  await expect(progress).not.toBeVisible();

  expect(initialCreateBody.optimization_run_id).toBe(selectedRunId);
  expect(initialCreateBody.features.config.fixedConfiguration).toMatchObject({
    fixed: true,
    mode: "joint",
    busModelId: "bus-1",
    shiftIds: ["morning", "evening"],
    soc: { minFraction: 0.2, maxFraction: 0.9 },
    battery: { decision: "optimized", packs: selectedPacks[1], nominalKwh: selectedPacks[1] * 50 },
    infrastructure: { scope: "shared", decision: "optimized" },
  });
  expect(initialCreateBody.features.meta.shifts).toEqual([
    { shiftId: "morning", shiftName: "Morning service" },
    { shiftId: "evening", shiftName: "Evening service" },
  ]);
  expect(initialCreateBody.features.scenarios.map(({ scenarioId }) => scenarioId)).toEqual([
    "cluster-1",
    "cluster-2",
  ]);

  expect(predictionRequests).toHaveLength(1);
  expect(predictionRequests[0].assignments).toEqual([
    { shift_id: "morning", num_battery_packs: selectedPacks[0] },
    { shift_id: "evening", num_battery_packs: selectedPacks[1] },
  ]);
  expect(predictionRequests[0].scenarios).toEqual([
    { scenario_id: "cluster-1", external_temp_celsius: -5 },
    { scenario_id: "cluster-2", external_temp_celsius: 20 },
  ]);

  const { results } = savedPatch.features;
  if (failure) {
    expect(savedPatch.features.status).toBe("failed");
    expect(results.yearlyTotals.totalEnergyKwh).toBeNull();
    expect(results.completion.completedPredictionCount).toBe(0);
    return;
  }
  expect(savedPatch.features.status).toBe("completed");
  expect(results.schemaVersion).toBe(2);
  expect(results.status).toBe("completed");
  expect(results.completion).toEqual({
    expectedPredictionCount: 4,
    completedPredictionCount: 4,
    failedPredictionCount: 0,
  });
  expect(results.scenarioResults.map(({ kpis }) => kpis.totalEnergyKwh)).toEqual([200, 150]);
  expect(results.scenarioResults[0].predRunIds).toEqual(["cold-morning", "cold-evening"]);
  expect(results.scenarioResults[0].kpis.quantiles).toEqual({ q05: 190, q50: 197, q95: 210 });
  expect(results.scenarioResults[0].kpis.energyUncertainty.method).toBe("independent-trip-q95-conditional-v1");
  expect(results.shiftResults[0].scenarioResults[0].kpis.quantiles.q50).toBe(119);
  expect(results.yearlyTotals.totalEnergyKwh).toBe(200 * 100 + 150 * 265);
  expect(results.yearlyTotals.distanceKm).toBe(36_500);
  expect(results.nominalDailyDistanceKm).toBe(100);
  expect(results.shiftResults.map(({ shiftId }) => shiftId)).toEqual(["morning", "evening"]);
  expect(results.shiftResults[0].yearlyTotals.totalEnergyKwh).toBe(120 * 100 + 90 * 265);
  expect(results.shiftResults[1].yearlyTotals.totalEnergyKwh).toBe(80 * 100 + 60 * 265);
});

}

test("annual sizing offers the eligible bases within each evaluation", async ({ page }) => {
  const q95OnlyPair = { mean: "infeasible-mean", aggregate_q95: "feasible-q95" };
  const meanOnlyPair = { mean: "feasible-mean", aggregate_q95: "ineligible-q95" };
  const infeasibleMean = optimizationRun(q95OnlyPair.mean, "mean", [], {
    basisIds: q95OnlyPair, feasible: false, yearlyEligible: false,
  });
  const feasibleQ95 = optimizationRun(q95OnlyPair.aggregate_q95, "aggregate_q95", [11, 15], {
    basisIds: q95OnlyPair,
  });
  const feasibleMean = optimizationRun(meanOnlyPair.mean, "mean", [9, 13], { basisIds: meanOnlyPair });
  const ineligibleQ95 = optimizationRun(meanOnlyPair.aggregate_q95, "aggregate_q95", [11, 15], {
    basisIds: meanOnlyPair, yearlyEligible: false,
  });
  const historicalQ95 = optimizationRun("historical-q95", "aggregate_q95", [12, 16]);
  const runs = [infeasibleMean, feasibleQ95, feasibleMean, ineligibleQ95, historicalQ95];
  const requestedRunIds = [];

  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith("/optimization-runs/")) {
      expect(url.searchParams.get("include_basis_variants")).not.toBe("true");
      return route.fulfill({ json: [
        runSummary(infeasibleMean, feasibleQ95),
        runSummary(feasibleMean, ineligibleQ95),
        runSummary(historicalQ95),
      ] });
    }
    const run = runs.find(({ id }) => path.endsWith(`/optimization-runs/${id}`));
    if (run) {
      requestedRunIds.push(run.id);
      return route.fulfill({ json: run });
    }
    if (path.endsWith("/weather-reference")) {
      return route.fulfill({ json: {
        latitude: 47.2, longitude: 9.3, weather_temperature_series_id: "series-arrival-b",
      } });
    }
    if (path.endsWith("/weather-temperature-clusters/")) {
      return route.fulfill({ json: { clusters: [
        { label: "Cold", centroid_daily_avg_temp: -5, occurrences: 100 },
        { label: "Warm", centroid_daily_avg_temp: 20, occurrences: 265 },
      ] } });
    }
    return route.fulfill({ json: [] });
  });

  await openCreationForm(page, {viaNavigation: true});
  const baseSelect = page.locator('[data-role="base-run-select"]');
  const basisSelect = page.locator('[data-role="sizing-basis-select"]');
  const meanOption = basisSelect.locator('option[value="mean"]');
  const q95Option = basisSelect.locator('option[value="aggregate_q95"]');
  const config = page.locator('[data-role="config-summary-body"]');
  await expect(page.locator('button[type="submit"]')).toBeDisabled();
  expect(await baseSelect.locator('option[value]:not([value=""])').evaluateAll(options =>
    options.map(option => option.value))).toEqual([infeasibleMean.id, feasibleMean.id, historicalQ95.id]);

  await baseSelect.selectOption(infeasibleMean.id);
  await expect(basisSelect).toHaveValue("aggregate_q95");
  await expect(config).toContainText("11 / 15");
  await expect(meanOption).toBeDisabled();
  await expect(q95Option).toHaveJSProperty("disabled", false);

  await baseSelect.selectOption(feasibleMean.id);
  await expect(basisSelect).toHaveValue("mean");
  await expect(config).toContainText("9 / 13");
  await expect(meanOption).toHaveJSProperty("disabled", false);
  await expect(q95Option).toBeDisabled();
  expect(requestedRunIds).toContain(ineligibleQ95.id);

  await baseSelect.selectOption(historicalQ95.id);
  await expect(basisSelect).toHaveValue("aggregate_q95");
  await expect(config).toContainText("12 / 16");
  await page.locator("#ya-analysis-name").fill("Bozza annuale");
  await page.locator("#ya-occupancy").selectOption("75");
  const loaded = [...requestedRunIds];
  const englishBasis = await q95Option.textContent();
  await page.locator(".language-select").selectOption("it");
  await expect(page.locator("#ya-analysis-name")).toHaveValue("Bozza annuale");
  await expect(page.locator("#ya-occupancy")).toHaveValue("75");
  await expect(baseSelect).toHaveValue(historicalQ95.id);
  await expect(basisSelect).toHaveValue("aggregate_q95");
  await expect(q95Option).not.toHaveText(englishBasis);
  expect(requestedRunIds).toEqual(loaded);
  await expect(meanOption).toBeDisabled();
  await expect(q95Option).toHaveJSProperty("disabled", false);
});

test.afterEach(async ({ page }) => {
  await page.evaluate(() => window.__yearlyCleanup?.());
});

installIdentityAgencyFixture(test);
