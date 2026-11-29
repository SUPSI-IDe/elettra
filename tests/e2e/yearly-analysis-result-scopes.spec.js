import { installIdentityAgencyFixture } from "../../test-support/identity-agency-fixture.js";
import { fixtureProjectTco } from '../../test-support/project-tco-response.js';
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { translations } from "../../src/i18n/translations.js";
import { buildYearlyAnalysisResults, buildYearlyScenarioOutcome } from "../../src/utils/yearly-analysis-model.js";

const updateGuideScreenshots = process.env.UPDATE_GUIDE_SCREENSHOTS === "1";

const html = readFileSync(
  new URL("../../src/pages/Simulation/YearlyAnalysis/yearly-analysis-results.html", import.meta.url),
  "utf8",
);
const lcaFixture = JSON.parse(
  readFileSync(new URL("../fixtures/grid94-lca.json", import.meta.url), "utf8"),
).base;

const sumObjects = (left, right) => Object.fromEntries(
  Object.keys(left).map((key) => [key, left[key] + right[key]]),
);

const scaledVehicle = (vehicle, shiftId, factor) => {
  const copy = structuredClone(vehicle);
  copy.shift_id = shiftId;
  copy.annual_km *= factor;
  copy.dc_kwh *= factor;
  copy.diesel_heating_liters *= factor;
  for (const indicator of Object.values(copy.indicators)) {
    for (const field of [
      "electricity_operation",
      "diesel_heating",
      "other_lifecycle",
      "total",
      "diesel_comparator_total",
    ]) indicator[field] *= factor;
    for (const phaseField of [
      "phases",
      "diesel_comparator_phases",
      "diesel_heating_phases",
    ]) {
      indicator[phaseField] = Object.fromEntries(
        Object.entries(indicator[phaseField]).map(([key, value]) => [key, value * factor]),
      );
    }
  }
  return copy;
};

const fleetLcaFromVehicles = (vehicles) => {
  const indicators = {};
  for (const key of Object.keys(lcaFixture.indicators)) {
    const rows = vehicles.map((vehicle) => vehicle.indicators[key]);
    const sumField = (field) => rows.reduce((sum, row) => sum + row[field], 0);
    const sumPhases = (field) => rows
      .map((row) => row[field])
      .reduce(sumObjects);
    indicators[key] = {
      ...rows[0],
      electricity_operation: sumField("electricity_operation"),
      diesel_heating: sumField("diesel_heating"),
      other_lifecycle: sumField("other_lifecycle"),
      total: sumField("total"),
      diesel_comparator_total: sumField("diesel_comparator_total"),
      phases: sumPhases("phases"),
      diesel_comparator_phases: sumPhases("diesel_comparator_phases"),
      diesel_heating_phases: sumPhases("diesel_heating_phases"),
    };
  }
  const dcKwh = vehicles.reduce((sum, vehicle) => sum + vehicle.dc_kwh, 0);
  return {
    ...structuredClone(lcaFixture),
    annual_km: vehicles.reduce((sum, vehicle) => sum + vehicle.annual_km, 0),
    vehicle_count: vehicles.length,
    vehicles,
    energy_boundary: {
      ...lcaFixture.energy_boundary,
      dc_kwh: dcKwh,
      grid_kwh: dcKwh / 0.94,
      charging_losses_kwh: dcKwh / 0.94 - dcKwh,
    },
    indicators,
  };
};

const multiShiftLca = () => {
  const morning = scaledVehicle(lcaFixture.vehicles[0], "morning", 1);
  const evening = scaledVehicle(lcaFixture.vehicles[0], "evening", 0.5);
  morning.annual_km = 21900;
  evening.annual_km = 14600;
  return fleetLcaFromVehicles([morning, evening]);
};

const lcaForShiftDistance = (source, shiftId, annualKm) => {
  if (!shiftId || !Number.isFinite(annualKm)) return source;
  const vehicles = source.vehicles.map((vehicle) => vehicle.shift_id === shiftId
    ? scaledVehicle(vehicle, shiftId, annualKm / vehicle.annual_km)
    : structuredClone(vehicle));
  return fleetLcaFromVehicles(vehicles);
};

const scenario = (id, label, energy, distance) => ({
  scenarioId: id,
  label,
  temperature: -5,
  occurrences: 365,
  kpis: {
    totalEnergyKwh: energy,
    drivetrainEnergyKwh: energy * 0.75,
    auxiliaryEnergyKwh: energy * 0.25,
    distanceKm: distance,
    energyPerKm: energy / distance,
    quantiles: { q05: energy * 0.9, q50: energy, q95: energy * 1.1 },
    consumptionPerKmQuantiles: {
      q05: energy * 0.9 / distance,
      q50: energy / distance,
      q95: energy * 1.1 / distance,
    },
  },
});

const predictionRun = ({ id, shiftId, temperature, energy, distance, status = "completed" }) => ({
  id,
  shift_id: shiftId,
  bus_model_id: "bus-1",
  external_temp_celsius: temperature,
  status,
  summary: {
    total_consumption_kwh: energy,
    total_drivetrain_kwh: energy * 0.75,
    total_auxiliary_kwh: energy * 0.25,
    total_distance_km: distance,
    consumption_per_km_kwh: energy / distance,
    drivetrain_per_km_kwh: energy * 0.75 / distance,
    auxiliary_per_km_kwh: energy * 0.25 / distance,
    quantiles: { q05: energy * 0.9, q50: energy, q95: energy * 1.1 },
    consumption_per_km_kwh_quantiles: {
      q05: energy * 0.9 / distance,
      q50: energy / distance,
      q95: energy * 1.1 / distance,
    },
  },
});

const sourceFeasibilityRun = {
  id: "source-feasibility",
  input_params: {
    mode: "joint",
    bus_model_id: "bus-1",
    shift_ids: ["morning", "evening"],
    min_soc: 0.2,
    max_soc: 0.9,
    charging_stations: [{
      stop_id: "depot",
      stop_name: "Depot",
      num_slots: 3,
      max_power_per_slot_kw: 150,
    }],
  },
  results: {
    battery_results: {
      morning: {
        optimized_packs: 8,
        optimized_kwh: 400,
        required_total_packs: 8,
      },
      evening: {
        optimized_packs: 12,
        optimized_kwh: 600,
        required_total_packs: 10,
      },
    },
    installed_chargers: {
      depot: {
        stop_name: "Depot",
        num_slots: 2,
        max_power_per_slot_kw: 150,
      },
    },
    per_bus_summary: [
      { shift_id: "morning", charging_sessions: [] },
      { shift_id: "evening", charging_sessions: [] },
    ],
  },
};

const multishiftAnalysis = {
  id: "case",
  name: "Two-shift annual analysis",
  features: {
    config: {
      mode: "joint",
      bus_model_id: "bus-1",
      shift_ids: ["morning", "evening"],
      min_soc: 0.2,
      max_soc: 0.9,
      occupancy_percent: 60,
      auxiliary_heating_type: "default",
      fixedConfiguration: {
        fixed: true,
        mode: "joint",
        busModelId: "bus-1",
        shiftIds: ["morning", "evening"],
        fleet: {
          dataAvailable: true,
          source: "optimization_per_bus_summary",
          vehicleCount: 2,
          vehicleCountByShift: { morning: 1, evening: 1 },
          issue: null,
        },
        soc: { minFraction: 0.2, maxFraction: 0.9 },
        battery: {
          decision: "optimized",
          packs: 12,
          packSizeKwh: 50,
          nominalKwh: 600,
          sizingShiftNames: ["Evening service"],
        },
        infrastructure: {
          scope: "shared",
          decision: "optimized",
          totalInstallationCostChf: 250000,
          stations: [{
            stopId: "depot",
            stopName: "Depot",
            status: "installed",
            selected: true,
            slots: 2,
            powerPerSlotKw: 150,
            totalPowerKw: 300,
          }],
        },
        shifts: [
          {
            shiftId: "morning",
            shiftName: "Morning service",
            battery: { requiredPacks: 8, commonPacks: 12, commonPackMargin: 4 },
            operation: {
              minSocKwh: 100,
              maxSocKwh: 450,
              totalChargedKwh: 75,
              chargingSessions: [{
                startMinute: 60,
                endMinute: 90,
                durationMinutes: 30,
                stationStopId: "depot",
                stationName: "Depot",
                energyKwh: 75,
              }],
            },
          },
          {
            shiftId: "evening",
            shiftName: "Evening service",
            battery: { requiredPacks: 10, commonPacks: 12, commonPackMargin: 2 },
            operation: { chargingSessions: [] },
          },
        ],
      },
    },
    meta: {
      modeLabel: "Joint optimization",
      shiftNames: ["Morning service", "Evening service"],
      sizingTemp: -5,
    },
    results: {
      status: "completed",
      optimizedPacks: 12,
      baseFeasible: true,
      yearlyTotals: {
        totalEnergyKwh: 54750,
        drivetrainEnergyKwh: 41062.5,
        auxiliaryEnergyKwh: 13687.5,
        distanceKm: 36500,
      },
      scenarioResults: [scenario("general-cold", "Cold aggregate", 150, 100)],
      shiftResults: [
        {
          shiftId: "morning",
          shiftName: "Morning service",
          status: "completed",
          nominalDailyDistanceKm: 60,
          yearlyTotals: {
            totalEnergyKwh: 36500,
            drivetrainEnergyKwh: 27375,
            auxiliaryEnergyKwh: 9125,
            distanceKm: 21900,
          },
          scenarioResults: [scenario("morning-cold", "Cold morning", 100, 60)],
        },
        {
          shiftId: "evening",
          shiftName: "Evening service",
          status: "completed",
          nominalDailyDistanceKm: 40,
          yearlyTotals: {
            totalEnergyKwh: 18250,
            drivetrainEnergyKwh: 13687.5,
            auxiliaryEnergyKwh: 4562.5,
            distanceKm: 14600,
          },
          scenarioResults: [scenario("evening-cold", "Cold evening", 50, 40)],
        },
      ],
    },
  },
};

const mountResults = async (
  page,
  analysis,
  {
    predictionRuns = [],
    optimizationRun = null,
    lcaRequests = null,
    yearlyCosts = null,
    busSpecs = {},
    currentGtfs = [],
    analysisGate = null,
    hvacPayload = null,
    lcaResponse = null,
    saveAnalysis = null,
    energyUncertainty = null,
    appLanguage = null,
  } = {},
) => {
  const configuredShiftCount = analysis.features?.config?.shift_ids?.length ?? 0;
  const lca = analysis.features?.results?.shiftResults || configuredShiftCount > 1
    ? multiShiftLca()
    : structuredClone(lcaFixture);
  if (configuredShiftCount === 1 && Array.isArray(lca.vehicles)) {
    lca.vehicles.forEach((vehicle) => {
      vehicle.shift_id = analysis.features.config.shift_ids[0];
    });
  }
  await page.route("**/auth/me", (route) => route.fulfill({
    json: { role: "analyst", company_id: "test-agency", id: "yearly-results-user", email: "yearly-results@example.invalid" },
  }));
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith("/version")) {
      await route.fulfill({ json: { version: "yearly-results-test" } });
    } else if (path.endsWith(`/yearly-analysis/${analysis.id}/energy-uncertainty`)) {
      const predictionRunId = url.searchParams.get("prediction_run_id");
      const payload = await energyUncertainty?.(predictionRunId);
      if (payload) await route.fulfill({ json: payload });
      else await route.fulfill({ status: 409, json: { detail: "Original distribution unavailable" } });
    } else if (path.endsWith(`/yearly-analysis/${analysis.id}/lca`)) {
      const shiftId = url.searchParams.get("shift_id");
      const annualKmRaw = url.searchParams.get("annual_km");
      const annualKm = annualKmRaw == null ? null : Number(annualKmRaw);
      lcaRequests?.push({ shiftId, annualKm });
      await route.fulfill({ json: lcaResponse ? await lcaResponse(url, lca) : lcaForShiftDistance(lca, shiftId, annualKm) });
    } else if (path.endsWith(`/yearly-analysis/${analysis.id}/costs/project`)) {
      await route.fulfill({ json: fixtureProjectTco(route.request().postDataJSON()) });
    } else if (path.endsWith(`/yearly-analysis/${analysis.id}/costs`)) {
      if (yearlyCosts) await route.fulfill({ json: yearlyCosts });
      else await route.fulfill({ status: 503, json: { detail: "Use deterministic local costs" } });
    } else if (path.endsWith(`/yearly-analysis/${analysis.id}/auxiliary-assumptions`)) {
      await route.fulfill({ json: hvacPayload ?? { runs: [] } });
    } else if (path.endsWith(`/yearly-analysis/${analysis.id}`)) {
      if (route.request().method() === 'PATCH' && saveAnalysis) {
        await route.fulfill(await saveAnalysis(route.request().postDataJSON(), analysis));
        return;
      }
      if (analysisGate) await analysisGate;
      await route.fulfill({ json: analysis });
    } else if (path.endsWith("/simulation/prediction-runs/")) {
      await route.fulfill({ json: predictionRuns });
    } else if (
      optimizationRun &&
      path.endsWith(`/simulation/optimization-runs/${optimizationRun.id}`)
    ) {
      await route.fulfill({ json: optimizationRun });
    } else if (path.endsWith('/user/shifts/')) {
      await route.fulfill({json:['morning','evening'].map(id=>({id,name:id,gtfs_datasets:currentGtfs}))});
    } else if (path.endsWith("/user/bus-models/bus-1")) {
      await route.fulfill({ json: {
        id: "bus-1",
        name: "Reference bus",
        specs: {
          bus_length_m: 12,
          battery_pack_size_kwh: 50,
          battery_pack_cost: 10000,
          bus_lifetime: 12,
          battery_pack_lifetime: 8,
          cost: 400000,
          ...busSpecs,
        },
      } });
    } else {
      await route.fulfill({ json: [] });
    }
  });
  if (appLanguage) {
    await page.addInitScript(lang => {
      localStorage.setItem("access_token", "fixture-token");
      localStorage.setItem("elettra_lang", lang);
    }, appLanguage);
    await page.goto("./#home");
    await expect(page.locator(".home-page")).toBeVisible();
    await page.evaluate(analysisId => document.dispatchEvent(new CustomEvent("partial:request", {
      detail: { slug: "yearly-analysis-results", analysisId },
    })), analysis.id);
    return;
  }
  await page.goto("./");
  await page.evaluate(async ({ source, analysisId }) => {
    localStorage.setItem("access_token", "fixture-token");
    localStorage.setItem("elettra_lang", "en");
    const module = await import(
      "/elettra/src/pages/Simulation/YearlyAnalysis/yearly-analysis-results.js"
    );
    document.body.innerHTML = source;
    await module.initializeYearlyAnalysisResults(document, { analysisId });
  }, { source: html, analysisId: analysis.id });
};

const downloadAllResults = async (page) => {
  const downloadPromise = page.waitForEvent("download");
  await page.locator('[data-action="download-json"]').click();
  const download = await downloadPromise;
  const downloadedPath = await download.path();
  return {
    download,
    exported: JSON.parse(readFileSync(downloadedPath, "utf8")),
  };
};

test("yearly results show a generic loading popup while initial data is fetched", async ({ page }) => {
  let releaseAnalysis;
  const analysisGate = new Promise((resolve) => {
    releaseAnalysis = resolve;
  });
  const analysisRequested = page.waitForRequest(request => request.method() === 'GET' &&
    new URL(request.url()).pathname.endsWith(`/yearly-analysis/${multishiftAnalysis.id}`));
  const mounting = mountResults(page, multishiftAnalysis, { analysisGate });
  const popup = page.locator('[data-role="ya-initial-loading"]');

  try {
    // Wait for navigation and module loading before checking the deliberately blocked fetch.
    await analysisRequested;
    await expect(popup).toBeVisible();
    await expect(popup.getByRole("heading", { name: "Loading data" })).toBeVisible();
    await expect(popup).toContainText("Loading in progress…");
  } finally {
    releaseAnalysis();
    await mounting;
  }
  await expect(popup).toBeHidden();
});

test("yearly HVAC and GTFS information use 75/25 on desktop and equal cards on narrow screens", async ({ page }) => {
  const dataset = {
    gtfs_year: 2026,
    gtfs_file_date: "2026-10-01",
    valid_from: "2026-01-01",
    valid_to: "2026-12-31",
  };
  await mountResults(page, multishiftAnalysis, {
    currentGtfs: [dataset],
    hvacPayload: {
      runs: [{
        run_id: "annual-hvac",
        temperature_c: -5,
        assumptions: {
          policy_id: "annual-pvgis-local-cap10-v1",
          solar_used: true,
          ghi_reference_wm2: 50,
        },
        components: { total_hvac_electrical_kwh: 5 },
      }],
    },
  });

  const bar = page.locator('[data-role="results-information-bar"]');
  const toggles = bar.locator('.results-information-toggle');
  await expect(toggles).toHaveCount(2);
  await expect(toggles.nth(0)).toContainText("HVAC assumptions");
  await expect(toggles.nth(1)).toContainText("GTFS timetable");

  const rectangles = await toggles.evaluateAll((elements) => elements.map((element) => {
    const { y, width, height } = element.getBoundingClientRect();
    return { y, width, height };
  }));
  const narrow = page.viewportSize().width <= 480;
  expect(rectangles[0].width / rectangles[1].width).toBeCloseTo(narrow ? 1 : 3, 1);
  expect(Math.abs(rectangles[0].y - rectangles[1].y)).toBeLessThan(1);
  expect(Math.abs(rectangles[0].height - rectangles[1].height)).toBeLessThan(1);

  const hvac = bar.locator('.hvac-assumptions');
  const gtfs = bar.locator('.gtfs-disclosure');
  await hvac.locator(':scope > summary').click();
  await expect(hvac).toHaveAttribute("open", "");
  const hvacToggleWidth = await hvac.locator(':scope > summary').evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  const contentWidth = await hvac.locator('.results-information-content').evaluate(
    (element) => element.getBoundingClientRect().width,
  );
  const expectedContentWidth = narrow ? (await bar.boundingBox()).width : hvacToggleWidth;
  expect(Math.abs(expectedContentWidth - contentWidth)).toBeLessThan(1);

  await gtfs.locator(':scope > summary').click();
  await expect(gtfs).toHaveAttribute("open", "");
  await expect(hvac).not.toHaveAttribute("open", "");
  if (narrow) {
    const gtfsContentWidth = await gtfs.locator('.results-information-content').evaluate(element => element.getBoundingClientRect().width);
    expect(Math.abs(gtfsContentWidth - (await bar.boundingBox()).width)).toBeLessThan(1);
    expect(await bar.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  }

  await page.getByRole("tab", { name: "Morning service" }).click();
  const shiftSummarySlot = page.locator('[data-role="ya-shift-summary-slot"]');
  await expect(shiftSummarySlot).toBeVisible();
  const summaryPresentation = await shiftSummarySlot.evaluate((element) => ({
    followsInformationBar:
      element.previousElementSibling?.matches('[data-role="results-information-bar"]') ?? false,
    titleFontSize: Number.parseFloat(getComputedStyle(
      element.querySelector('.ya-shift-yearly-summary__title'),
    ).fontSize),
    metricFontSize: Number.parseFloat(getComputedStyle(
      element.querySelector('.ya-shift-yearly-summary__metric'),
    ).fontSize),
  }));
  const informationFontSizes = await bar.evaluate((element) => ({
    title: Number.parseFloat(getComputedStyle(
      element.querySelector('.hvac-assumptions__title'),
    ).fontSize),
    toggle: Number.parseFloat(getComputedStyle(
      element.querySelector('.results-information-toggle'),
    ).fontSize),
  }));
  expect(summaryPresentation.followsInformationBar).toBe(true);
  expect(summaryPresentation.titleFontSize).toBe(informationFontSizes.title);
  expect(summaryPresentation.metricFontSize).toBe(informationFontSizes.toggle);
});

test("yearly results use General and one primary tab per shift", async ({ page }) => {
  const analysis = structuredClone(multishiftAnalysis);
  if (updateGuideScreenshots) {
    const dataset = {
      gtfs_year: 2027,
      gtfs_file_date: "2026-11-04",
      valid_from: "2026-12-13",
      valid_to: "2027-12-11",
    };
    analysis.features.gtfs_provenance = {
      version: 1,
      source: "recorded",
      shifts: { morning: [dataset], evening: [dataset] },
    };
  }
  await mountResults(page, analysis);

  await expect(page.locator('[data-role="page-title"]')).toHaveText(
    "Yearly analysis results - Two-shift annual analysis",
  );
  await expect(page.locator(".ya-results-toolbar")).toHaveCount(0);
  const configurationAction = page.getByRole("button", { name: "View configuration data" });
  await expect(configurationAction).toBeVisible();
  await configurationAction.click();
  const configurationOverlay = page.locator('[data-role="ya-config-overlay"]');
  await expect(configurationOverlay).toBeVisible();
  await configurationOverlay.getByRole("button", { name: "Close" }).click();
  await expect(configurationOverlay).toBeHidden();

  const scopeTablist = page.locator('[data-role="ya-result-scope-tabs"]');
  const tabs = scopeTablist.getByRole("tab");
  const resultViewTablist = page.locator('[data-role="ya-result-view-tabs"]');
  const resultViewTabs = resultViewTablist.getByRole("tab");
  await expect(tabs).toHaveCount(3);
  await expect(tabs).toHaveText(["General", "Morning service", "Evening service"]);
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".ya-result-scope-select")).toHaveCount(0);
  const shiftSummarySlot = page.locator('[data-role="ya-shift-summary-slot"]');
  await expect(shiftSummarySlot).toBeHidden();

  const content = page.locator("#yearly-result-scope-content");
  await expect(content).toContainText("Deployed configuration");
  await expect(content).toContainText("Common bus configuration");
  await expect(content).toContainText("Shared charging infrastructure");
  await expect(page.locator('[data-panel="overview"]')).toBeVisible();
  const generalLevel = page.locator('[data-role="ya-deployed-configuration"]');
  await expect(generalLevel).toHaveClass(/ya-scope-level--general/);
  await expect(generalLevel).toHaveClass(/result-card/);
  await expect(generalLevel.locator(".ya-scope-level__eyebrow")).toHaveCount(0);
  await expect(generalLevel.locator(".ya-scope-level__title")).toHaveText("Deployed configuration");
  await expect(generalLevel.locator(".ya-scope-mode")).toHaveText("Optimization mode: Joint");
  const generalDownload = page.getByRole("button", { name: "Download all results (JSON)" });
  await expect(generalDownload).toBeVisible();
  await expect(generalDownload).toHaveClass(/ya-btn--download/);
  await expect(generalDownload.locator("svg")).toHaveCount(1);
  const { download, exported } = await downloadAllResults(page);
  expect(download.suggestedFilename()).toMatch(/^yearly-analysis-.*\.json$/);
  expect(exported.schemaVersion).toBe(3);
  expect(exported.general.configuration).toMatchObject({
    mode: "joint",
    shiftIds: ["morning", "evening"],
  });
  expect(exported.general.costs.sharedInvestments.vehicleUnitReference).toMatchObject({
    fleetVehicleCount: 2,
    fleetInvestmentChf: 1_040_000,
  });
  expect(exported.general.costs.sharedInvestments.fleetCapital).toMatchObject({
    vehicleCount: 2,
    busInvestmentChf: 800_000,
    batteryInvestmentChf: 240_000,
    vehicleAndBatteryInvestmentChf: 1_040_000,
    totalInitialInvestmentChf: 1_290_000,
  });
  expect(exported.general.costs.capitalComparison.capitalScope).toMatchObject({
    scope: "general",
    vehicleCount: 2,
    infrastructureInvestmentCAPEX_CHF: 250_000,
    vehicleAndBatteryCAPEX_CHF: 1_040_000,
    initialElectricCAPEX_CHF: 1_290_000,
    dieselVehicleCAPEX_CHF: 700_000,
  });
  expect(exported.general.costs.capitalComparison.electric.initialCAPEX_CHF).toBe(1_290_000);
  expect(exported.general.costs.capitalComparison.diesel.initialCAPEX_CHF).toBe(700_000);
  expect(exported.shifts[0].costs.capitalScope).toMatchObject({
    scope: "shift",
    shiftId: "morning",
    vehicleCount: 1,
    includedInfrastructureCAPEX_CHF: 166_667,
    vehicleAndBatteryCAPEX_CHF: 520_000,
    initialElectricCAPEX_CHF: 686_667,
    dieselVehicleCAPEX_CHF: 350_000,
  });
  expect(exported.shifts[0].costs.capitalAllocation).toMatchObject({
    method: "annual_dc_energy",
    source: "emissions",
    shiftId: "morning",
    vehicleCount: 1,
    share_pct: 66.667,
    electric: {
      ownedVehicleAndBatteryCAPEX_CHF: 520_000,
      allocatedInfrastructureCAPEX_CHF: 166_667,
      allocatedInitialCAPEX_CHF: 686_667,
    },
    diesel: {
      ownedVehicleCAPEX_CHF: 350_000,
      allocatedInitialCAPEX_CHF: 350_000,
    },
  });
  expect(exported.shifts.map(({ shiftId }) => shiftId)).toEqual(["morning", "evening"]);
  await expect(generalLevel.locator(".ya-deployed-card")).toHaveCount(5);
  const generalCosts = generalLevel.locator('[data-role="ya-general-costs"]');
  await expect(generalCosts).toBeVisible();
  await expect(generalCosts).toHaveAttribute("data-economic-scope", "general-shared");
  await expect(generalCosts).toContainText("Fleet and shared investment costs");
  await expect(generalLevel).toContainText("Fleet vehicles");
  await expect(generalLevel).toContainText("2");
  await expect(generalCosts).toContainText("Fleet bus investment");
  await expect(generalCosts).toContainText(/CHF 800['’,]000/);
  await expect(generalCosts).toContainText("Fleet battery investment");
  await expect(generalCosts).toContainText(/CHF 240['’,]000/);
  await expect(generalCosts).toContainText("Shared charging infrastructure investment");
  await expect(generalCosts).toContainText(/CHF 250['’,]000/);
  await expect(generalCosts).toContainText("Total initial fleet investment");
  await expect(generalCosts).toContainText(/CHF 1['’,]290['’,]000/);
  await expect(generalCosts).toContainText("Only infrastructure, by annual DC energy");
  const generalCostTooltip = generalCosts.getByRole("button");
  await expect(generalCostTooltip).toHaveAccessibleName(
    /bus and battery capex is multiplied by the physical vehicle count/i,
  );
  await generalCostTooltip.hover();
  await expect(generalCostTooltip.locator(".ya-info-tooltip")).toBeVisible();
  const generalPresentation = await generalLevel.evaluate((element) => {
    const style = getComputedStyle(element);
    const role = element.querySelector(".ya-configuration-role");
    const roleStyle = getComputedStyle(role);
    const nestedCards = [...element.querySelectorAll(".ya-deployed-card")];
    return {
      background: style.backgroundColor,
      borderStyle: style.borderStyle,
      shadow: style.boxShadow,
      roleBackground: roleStyle.backgroundColor,
      roleBorderWidth: roleStyle.borderWidth,
      nestedBackgrounds: [...new Set(nestedCards.map((card) => getComputedStyle(card).backgroundColor))],
      hasHorizontalOverflow:
        document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
  expect(generalPresentation.background).toBe("rgb(255, 255, 255)");
  expect(generalPresentation.borderStyle).toBe("solid");
  expect(generalPresentation.shadow).not.toBe("none");
  expect(generalPresentation.roleBackground).toBe("rgba(0, 0, 0, 0)");
  expect(generalPresentation.roleBorderWidth).toBe("0px");
  expect(generalPresentation.nestedBackgrounds).toEqual(["rgb(255, 255, 255)"]);
  expect(generalPresentation.hasHorizontalOverflow).toBe(false);
  await expect(page.locator('[data-panel="efficiency"]')).toBeHidden();
  await expect(page.locator('[data-panel="costs"]')).toBeHidden();
  await expect(page.locator('[data-panel="emissions"]')).toBeHidden();
  await expect(resultViewTablist).toBeHidden();
  await expect(page.locator('[data-role="overview-panel"] .ya-overview-grid')).toHaveCount(0);

  if (updateGuideScreenshots) {
    await page.setViewportSize({ width: 1440, height: 1020 });
    await generalCostTooltip.evaluate((button) => button.blur());
    await page.mouse.move(4, 4);
    await page.waitForTimeout(250);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator(".ya-results-main").evaluate((main) => {
      main.scrollTop = 0;
    });
    await page.screenshot({ path: test.info().outputPath("yearly-legacy-general.png") });
  }

  await tabs.getByText("Morning service", { exact: true }).click();
  await expect(tabs.getByText("Morning service", { exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(resultViewTablist).toBeVisible();
  await expect(resultViewTabs).toHaveCount(3);
  await expect(resultViewTabs).toHaveText(["Efficiency", "Costs", "Emissions"]);
  await expect(resultViewTabs.nth(0)).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('[data-action="download-json"]')).toBeHidden();
  await expect(page.locator('[data-panel="efficiency"]')).toBeVisible();
  await expect(page.locator('[data-panel="efficiency"] > .ya-scope-section-title')).toHaveCount(0);
  await expect(page.locator('[data-panel="costs"]')).toBeHidden();
  await expect(page.locator('[data-panel="emissions"]')).toBeHidden();
  await expect(page.locator('[data-panel="overview"]')).toBeHidden();
  const efficiencyChartFrames = await page.locator(".ya-eff-chart-section .ya-chart-container").evaluateAll(
    (elements) => elements.map((element) => ({
      containerHeight: element.getBoundingClientRect().height,
      svgHeight: element.querySelector("svg")?.getBoundingClientRect().height ?? 0,
    })),
  );
  expect(efficiencyChartFrames).toHaveLength(2);
  efficiencyChartFrames.forEach(({ containerHeight, svgHeight }) => {
    expect(containerHeight).toBeCloseTo(520, 0);
    expect(svgHeight).toBeCloseTo(520, 0);
  });
  await expect(shiftSummarySlot).toBeVisible();
  const shiftLevel = page.locator('[data-role="ya-shift-reference"]');
  await expect(shiftLevel).toHaveClass(/ya-scope-level--shift/);
  await expect(shiftLevel.locator(":scope > *")).toHaveCount(1);
  await expect(shiftLevel.locator(".ya-scope-level__eyebrow")).toHaveCount(0);
  await expect(shiftLevel.locator('[data-role="ya-selected-shift"]')).toHaveCount(0);
  await expect(shiftLevel.locator(".ya-scope-status")).toHaveCount(0);
  await expect(shiftLevel).not.toContainText("Vehicle block detail");
  await expect(shiftLevel).not.toContainText("Complete");
  await expect(shiftLevel.locator(".ya-scope-level__subtitle")).toHaveCount(0);
  await expect(shiftLevel).not.toContainText("Energy demand and operating details");
  const yearlySummary = shiftLevel.locator('[data-role="ya-shift-yearly-summary"]');
  await expect(yearlySummary).toContainText("Yearly aggregated summary");
  await expect(yearlySummary.locator(".ya-shift-yearly-summary__title")).toHaveText(
    "Yearly aggregated summary",
  );
  await expect(yearlySummary.locator("table")).toHaveCount(0);
  await expect(yearlySummary.locator("dl")).toHaveCount(1);
  await expect(yearlySummary.locator(".ya-shift-yearly-summary__metric")).toHaveCount(3);
  await expect(yearlySummary.locator("dt")).toHaveText([
    "Yearly energy",
    "Yearly simulated distance",
    "Average yearly efficiency",
  ]);
  await expect(yearlySummary.locator("dd strong")).toHaveText([
    /36['’,]500 kWh/,
    /21['’,]900 km/,
    "1.667 kWh/km",
  ]);
  const compactShiftContext = await shiftSummarySlot.evaluate((element) => ({
    followsInformationBar:
      element.previousElementSibling?.matches('[data-role="results-information-bar"]') ?? false,
    width: element.getBoundingClientRect().width,
    informationBarWidth:
      element.previousElementSibling?.getBoundingClientRect().width ?? 0,
    background: getComputedStyle(
      element.querySelector('[data-role="ya-shift-yearly-summary"]'),
    ).backgroundColor,
    summaryFontSize: Number.parseFloat(getComputedStyle(
      element.querySelector('[data-role="ya-shift-yearly-summary"] .ya-shift-yearly-summary__metric'),
    ).fontSize),
  }));
  expect(compactShiftContext.followsInformationBar).toBe(true);
  expect(compactShiftContext.width).toBeCloseTo(compactShiftContext.informationBarWidth, 0);
  expect(compactShiftContext.background).toBe("rgb(255, 255, 255)");
  expect(compactShiftContext.summaryFontSize).toBeGreaterThanOrEqual(16);
  const shiftContentOrder = await content.evaluate((element) =>
    Array.from(element.children).map((child) =>
      child.getAttribute("data-role") || child.getAttribute("data-panel")),
  );
  expect(shiftContentOrder.slice(0, 2)).toEqual(["ya-result-view-tabs", "overview"]);
  await expect(shiftLevel).not.toContainText("Common bus configuration");
  await expect(shiftLevel).not.toContainText("Feasibility reference");
  await expect(shiftLevel).not.toContainText("Reference charging plan");
  await expect(shiftLevel).not.toContainText("Charging session 1: Depot");
  await expect(page.locator('[data-role="ya-eff-chart-1-note"]')).toHaveCount(0);
  await expect(page.locator('[data-role="ya-eff-chart-2-note"]')).toHaveCount(0);
  const efficiencyCardPresentation = await page.locator(".ya-eff-chart-section").evaluateAll(
    (cards) => cards.map((card) => {
      const style = getComputedStyle(card);
      const titleStyle = getComputedStyle(card.querySelector(".ya-res-section-title"));
      return {
        background: style.backgroundColor,
        borderStyle: style.borderStyle,
        titleSize: Number.parseFloat(titleStyle.fontSize),
      };
    }),
  );
  expect(efficiencyCardPresentation).toHaveLength(2);
  efficiencyCardPresentation.forEach((card) => {
    expect(card.background).toBe("rgb(255, 255, 255)");
    expect(card.borderStyle).toBe("solid");
    expect(card.titleSize).toBeLessThanOrEqual(16);
  });
  const shiftMoreInformationPresentation = await page
    .locator('[data-panel="efficiency"] > .ya-surface-disclosure')
    .evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        background: style.backgroundColor,
        borderStyle: style.borderStyle,
        shadow: style.boxShadow,
      };
    });
  expect(shiftMoreInformationPresentation.background).toBe("rgb(255, 255, 255)");
  expect(shiftMoreInformationPresentation.borderStyle).toBe("solid");
  expect(shiftMoreInformationPresentation.shadow).not.toBe("none");
  await expect(content).not.toContainText("Cold evening");
  await expect(page.locator('[data-role="ya-cost-scope-note"]')).toBeHidden();
  await expect(page.locator('[data-role="ya-emissions-scope-note"]')).toHaveCount(0);

  await resultViewTabs.getByText("Costs", { exact: true }).click();
  await expect(page.locator('[data-panel="efficiency"]')).toBeHidden();
  await expect(page.locator('[data-panel="costs"]')).toBeVisible();
  await expect(page.locator('[data-panel="emissions"]')).toBeHidden();
  await expect(page.locator('[data-role="ya-cost-scope-note"]')).toBeVisible();
  await expect(page.locator('[data-role="ya-cost-scope-note"]')).toContainText(
    "Operating costs use this vehicle block's energy and distance",
  );
  await expect(page.locator('[data-panel="costs"]')).toContainText("Vehicle block costs");
  await expect(page.locator('[data-panel="costs"]')).toContainText("Annual vehicle block OPEX comparison");
  await expect(page.locator('[data-panel="costs"]')).toContainText("Vehicle block CAPEX");
  await expect(page.locator('[data-panel="costs"]')).toContainText("Cumulative cost and break-even");
  const capexAllocation = page.locator('[data-role="ya-costs-capex-section"]');
  await expect(capexAllocation).toHaveAttribute("data-allocation-method", "annual_dc_energy");
  await expect(capexAllocation).toContainText("Vehicles in this vehicle block");
  await expect(capexAllocation).toContainText("Owned bus + battery CAPEX");
  await expect(capexAllocation).toContainText(/CHF 520['’,]000/);
  await expect(capexAllocation).toContainText("Allocated infrastructure CAPEX");
  await expect(capexAllocation).toContainText(/CHF 166['’,]667/);
  await expect(capexAllocation).toContainText("Total e-bus CAPEX");
  await expect(capexAllocation).toContainText(/CHF 686['’,]667/);
  await expect(capexAllocation).toContainText("Diesel comparator CAPEX");
  await expect(capexAllocation).toContainText(/CHF 350['’,]000/);
  await expect(capexAllocation).toContainText("66.7% to this vehicle block");
  await expect(capexAllocation).toContainText("shown in Emissions");
  await expect(capexAllocation).toContainText("Bus and battery CAPEX belongs in full");
  await expect(capexAllocation.locator(".ya-costs-kpi-card")).toHaveCount(0);
  await expect(capexAllocation.locator(".ya-compact-metrics__table thead tr")).toHaveCount(1);
  await expect(capexAllocation.locator(".ya-compact-metrics__table thead th")).toHaveCount(6);
  await expect(capexAllocation.locator(".ya-compact-metrics__table tbody tr")).toHaveCount(1);
  await expect(capexAllocation.locator(".ya-compact-metrics__table tbody td")).toHaveCount(6);
  await expect(page.locator('[data-role="ya-costs-line-chart"] svg')).toBeVisible();
  await expect(page.locator('[data-role="ya-var-interest"]')).toHaveCount(0);
  await expect(page.locator('[data-role="ya-var-diesel-capex"]')).toHaveCount(0);
  await expect(page.locator('[data-role="ya-costs-bar-legend"]')).not.toContainText("CAPEX");
  await expect(page.locator('[data-panel="costs"]')).not.toContainText("Bus cost");
  await expect(page.locator('[data-panel="costs"]')).not.toContainText("Battery replacement");
  await expect(page.locator('[data-panel="costs"]')).toContainText("Electric yearly OPEX");
  await expect(page.locator('[data-panel="costs"]')).toContainText("Diesel yearly OPEX");
  await expect(page.locator('[data-panel="costs"]')).toContainText("Annual operating saving");
  const shiftCostTooltip = page.locator('[data-panel="costs"] .ya-scope-section-title').getByRole("button");
  await expect(shiftCostTooltip).toHaveAccessibleName(
    /operating costs use this vehicle block's energy and distance/i,
  );
  await shiftCostTooltip.hover();
  await expect(shiftCostTooltip.locator(".ya-info-tooltip")).toBeVisible();

  await resultViewTabs.getByText("Emissions", { exact: true }).click();
  await expect(page.locator('[data-panel="efficiency"]')).toBeHidden();
  await expect(page.locator('[data-panel="costs"]')).toBeHidden();
  await expect(page.locator('[data-panel="emissions"]')).toBeVisible();
  await expect(page.locator('[data-role="ya-emissions-scope-note"]')).toHaveCount(0);
  await expect(page.locator('[data-panel="emissions"]')).not.toContainText("Shift impacts use");
  const emissionsTitle = page.locator('[data-panel="emissions"] > .ya-env-heading-row .ya-scope-section-title');
  const emissionsDistanceControl = page.locator('[data-role="ya-env-controls"]');
  await expect(emissionsDistanceControl).toBeVisible();
  await expect(page.locator('[data-role="ya-env-yearly-distance"]')).toHaveValue("21900");
  await expect(emissionsDistanceControl.locator(".ya-cost-variables__range-scale span")).toHaveText([
    /10.000/,
    /40.000/,
  ]);
  const [titleBox, distanceControlBox] = await Promise.all([
    emissionsTitle.boundingBox(),
    emissionsDistanceControl.boundingBox(),
  ]);
  if (page.viewportSize().width > 700) {
    expect(distanceControlBox.x).toBeGreaterThan(titleBox.x + titleBox.width);
    expect(Math.abs(distanceControlBox.y - titleBox.y)).toBeLessThanOrEqual(4);
  } else {
    expect(distanceControlBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height);
    expect(Math.abs(distanceControlBox.x - titleBox.x)).toBeLessThanOrEqual(4);
  }
  const firstLcaSection = page.locator(".ya-lca-result > section").first();
  await expect(firstLcaSection).toHaveAttribute("data-role", "ya-lca-phases");
  await expect(firstLcaSection.getByRole("heading")).toHaveText("Climate impact by phase");
  await expect(page.locator('[data-panel="emissions"]')).not.toContainText(
    "DC powers and consumption at the bus",
  );
  await expect(page.locator('[data-role="ya-lca-overview"]')).toBeVisible();
  await expect(page.locator('[data-role="ya-lca-energy-summary"] .result-metric')).toHaveCount(4);
  await expect(page.locator('[data-role="ya-lca-indicators"]')).toBeVisible();
  await expect(page.locator('[data-role="ya-lca-phases"]')).toBeVisible();
  const emissionsPresentation = await page.locator('[data-role="ya-lca-overview"]').evaluate(
    (element) => {
      const style = getComputedStyle(element);
      const metrics = [...element.querySelectorAll(".result-metric")].map((metric) =>
        getComputedStyle(metric).backgroundColor,
      );
      return {
        background: style.backgroundColor,
        borderStyle: style.borderStyle,
        metricBackgrounds: [...new Set(metrics)],
        hasHorizontalOverflow:
          document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    },
  );
  expect(emissionsPresentation.background).toBe("rgb(255, 255, 255)");
  expect(emissionsPresentation.borderStyle).toBe("solid");
  expect(emissionsPresentation.metricBackgrounds).toEqual(["rgba(0, 0, 0, 0)"]);
  expect(emissionsPresentation.hasHorizontalOverflow).toBe(false);
  const disclosureToggle = page.locator(".ya-lca-disclosure > summary");
  await expect(page.locator(".ya-lca-disclosure")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(page.locator(".ya-lca-disclosure")).toHaveCSS("border-style", "solid");
  const perKmTypography = await page.locator('.ya-lca-details > summary').evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      color: style.color,
    };
  });
  await expect(disclosureToggle).toHaveCSS('font-size', perKmTypography.fontSize);
  await expect(disclosureToggle).toHaveCSS('font-weight', perKmTypography.fontWeight);
  await expect(disclosureToggle).toHaveCSS('color', perKmTypography.color);

  if (updateGuideScreenshots) {
    await page.setViewportSize({ width: 1440, height: 990 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator(".ya-results-main").evaluate((main) => {
      main.scrollTop = 0;
    });
    await page.screenshot({ path: test.info().outputPath("yearly-legacy-emissions.png") });
  }

  await resultViewTabs.getByText("Emissions", { exact: true }).focus();
  await resultViewTabs.getByText("Emissions", { exact: true }).press("Home");
  await expect(resultViewTabs.getByText("Efficiency", { exact: true })).toBeFocused();
  await expect(page.locator('[data-panel="efficiency"]')).toBeVisible();
  await expect(page.locator('[data-panel="emissions"]')).toBeHidden();

  await page.getByRole("tab", { name: "Evening service" }).click();
  await expect(page.getByRole("tab", { name: "Evening service" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('[data-role="ya-shift-yearly-summary"] dd strong')).toHaveText([
    /18['’,]250 kWh/,
    /14['’,]600 km/,
    "1.250 kWh/km",
  ]);
  await expect(content).not.toContainText("Reference charging plan");

  await page.getByRole("tab", { name: "General" }).click();
  await expect(resultViewTablist).toBeHidden();
  await expect(page.locator('[data-action="download-json"]')).toBeVisible();
  await expect(page.locator('[data-panel="efficiency"]')).toBeHidden();
  await expect(page.locator('[data-panel="costs"]')).toBeHidden();
  await expect(page.locator('[data-panel="emissions"]')).toBeHidden();

  await page.getByRole("tab", { name: "General" }).focus();
  await page.getByRole("tab", { name: "General" }).press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Morning service" })).toBeFocused();
  await expect(page.getByRole("tab", { name: "Morning service" })).toHaveAttribute("aria-selected", "true");
  await expect(resultViewTablist).toBeVisible();
  await expect(page.locator('[data-panel="efficiency"]')).toBeVisible();

  await page.setViewportSize({ width: 320, height: 700 });
  const overflow = await page.locator('[data-role="ya-result-scope-tabs"]').evaluate((element) => ({
    overflowX: getComputedStyle(element).overflowX,
    bodyClientWidth: document.body.clientWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }));
  expect(overflow.overflowX).toBe("auto");
  expect(overflow.bodyScrollWidth).toBe(overflow.bodyClientWidth);
  await expect(resultViewTablist).toHaveCSS("overflow-x", "auto");
  const mobileShiftContext = await shiftLevel.boundingBox();
  expect(mobileShiftContext.height).toBeLessThan(170);
  expect(mobileShiftContext.width).toBeLessThanOrEqual(320);
  await resultViewTabs.getByText("Emissions", { exact: true }).click();
  const mobileActivityMetric = page
    .locator('[data-role="ya-lca-energy-summary"] .result-metric')
    .last();
  await expect(mobileActivityMetric).toHaveCSS("flex-direction", "column");
  const mobileActivityLayout = await mobileActivityMetric.evaluate((metric) => {
    const label = metric.querySelector(".result-metric__label").getBoundingClientRect();
    const value = metric.querySelector(".result-metric__value").getBoundingClientRect();
    return {
      separated: value.top >= label.bottom,
      bodyClientWidth: document.body.clientWidth,
      bodyScrollWidth: document.body.scrollWidth,
    };
  });
  expect(mobileActivityLayout.separated).toBe(true);
  expect(mobileActivityLayout.bodyScrollWidth).toBe(mobileActivityLayout.bodyClientWidth);
});

test("fleet and shift CAPEX expose multiple physical vehicles without reallocating them", async ({ page }) => {
  const analysis = structuredClone(multishiftAnalysis);
  analysis.id = "multi-vehicle-shift";
  analysis.features.config.fixedConfiguration.fleet.vehicleCount = 3;
  analysis.features.config.fixedConfiguration.fleet.vehicleCountByShift = {
    morning: 2,
    evening: 1,
  };

  await mountResults(page, analysis);

  const generalLevel = page.locator('[data-role="ya-deployed-configuration"]');
  const generalCosts = generalLevel.locator('[data-role="ya-general-costs"]');
  await expect(generalLevel).toContainText("Fleet vehicles");
  await expect(generalCosts).toContainText(/CHF 1['’,]200['’,]000/);
  await expect(generalCosts).toContainText(/CHF 360['’,]000/);
  await expect(generalCosts).toContainText(/CHF 1['’,]810['’,]000/);

  const { exported } = await downloadAllResults(page);
  expect(exported.general.costs.capitalComparison.capitalScope).toMatchObject({
    vehicleCount: 3,
    vehicleAndBatteryCAPEX_CHF: 1_560_000,
    initialElectricCAPEX_CHF: 1_810_000,
    dieselVehicleCAPEX_CHF: 1_050_000,
  });
  expect(exported.shifts[0].costs.capitalAllocation).toMatchObject({
    vehicleCount: 2,
    electric: {
      ownedVehicleAndBatteryCAPEX_CHF: 1_040_000,
      allocatedInfrastructureCAPEX_CHF: 166_667,
      allocatedInitialCAPEX_CHF: 1_206_667,
    },
    diesel: {
      ownedVehicleCAPEX_CHF: 700_000,
      allocatedInitialCAPEX_CHF: 700_000,
    },
  });

  await page
    .locator('[data-role="ya-result-scope-tabs"]')
    .getByRole("tab", { name: "Morning service" })
    .click();
  await page
    .locator('[data-role="ya-result-view-tabs"]')
    .getByRole("tab", { name: "Costs" })
    .click();
  const capex = page.locator('[data-role="ya-costs-capex-section"]');
  await expect(capex.locator('tbody [data-metric="vehicles"]')).toHaveText("2");
  await expect(capex).toContainText(/CHF 1['’,]040['’,]000/);
  await expect(capex).toContainText(/CHF 166['’,]667/);
  await expect(capex).toContainText(/CHF 1['’,]206['’,]667/);
  await expect(capex).toContainText(/CHF 700['’,]000/);
});

test('saved fleet JSON is generated from effective assumptions without mounting the results page', async ({ page }) => {
  await page.route('**/api/v1/**', route => route.fulfill({ json: { version: 'export-test' } }));
  await page.goto('./');
  const exported = await page.evaluate(async () => {
    const { yearlyFleetConfiguration } = await import('/elettra/test-support/yearly-fleet-fixture.js');
    const { buildCompleteYearlyExportPayload } = await import('/elettra/src/pages/Simulation/YearlyAnalysis/yearly-analysis-results.js');
    const features = yearlyFleetConfiguration();
    features.assessment_assumptions = { tco: { energyPrice: .45, annualKmByGroup: { a: 60000 } } };
    const modern = buildCompleteYearlyExportPayload({ features, analysisId: 'saved-export',
      busModelData: { bus_length_m: 18, cost: 999999, battery_pack_cost: 999999 },
      // A schema-4 export must never read the legacy costs state.
      generalCostState: { status: 'done', costsData: {} },
    });
    const historical = structuredClone(features);
    historical.config.fixedConfiguration.investment.rows = [];
    const legacy = buildCompleteYearlyExportPayload({ features: historical, busModelData: { bus_length_m: 18 } });
    return { ...modern, historicalSchemaVersion: legacy.schemaVersion };
  });
  expect(exported.schemaVersion).toBe(4);
  expect(exported.historicalSchemaVersion).toBe(3);
  expect(exported.assumptions.energyPrice).toBe(.45);
  expect(exported.general.activity.distanceKm).toBe(120000);
  expect(exported.technicalBaseline.activity.distanceKm).toBe(100000);
  expect(exported.general.economics.electric.initial).toBe(2168000);
  expect(exported.groups[0].representativeBus.activity.distanceKm).toBe(60000);
});

const currentFleetAnalysis = (id = 'fleet-dashboard-export') => {
  const analysis = structuredClone(multishiftAnalysis);
  analysis.id = id;
  analysis.features.config.fixedConfiguration.investment = {
    rows: [
      {
        id: "morning",
        name: "Morning service",
        modelName: "Reference bus",
        packs: 8,
        capacity: 400,
        busCost: 400000,
        packCost: 10000,
        batteryCost: 80000,
      },
      {
        id: "evening",
        name: "Evening service",
        modelName: "Reference bus",
        packs: 12,
        capacity: 600,
        busCost: 400000,
        packCost: 10000,
        batteryCost: 120000,
      },
    ],
  };
  const fixed = analysis.features.config.fixedConfiguration;
  fixed.battery.uniform = false;
  fixed.shifts[0].battery.selectedPacks = 8;
  fixed.shifts[1].battery.selectedPacks = 12;
  Object.assign(fixed.infrastructure, { dataAvailable: true, resultAvailable: true, selectionComplete: true });
  Object.assign(fixed.infrastructure.stations[0], { installationCostChf: 250000,
    costBreakdown: { chargers_cost_chf: 100000, site_fixed_cost_chf: 100000, site_power_cost_chf: 50000 } });
  analysis.features.gtfs_provenance = { shifts: { morning: [{ id: 'frozen-edition', dataset_year: 2026 }] } };
  analysis.features.config.weather_reference = { weather_temperature_series_id: 'saved-weather-series' };
  return analysis;
};

// These representative-day bounds use the rc.2 backend's scenario_intervals
// sampler with synthetic empirical trip supports and a fixed seed.
const temperatureFixture = JSON.parse(readFileSync(
  new URL("../../test-support/fixtures/guide-yearly-temperature.json", import.meta.url), "utf8",
));
const temperatureExample = {
  en: { name: "Yearly energy assessment", morning: "Block 501", evening: "Block 502", clusters: ["Cold", "Cool", "Temperate 1", "Temperate 2", "Temperate 3", "Mild", "Warm", "Hot"] },
  de: { name: "Jahresenergieanalyse", morning: "Umlauf 501", evening: "Umlauf 502", clusters: ["Kalt", "Kühl", "Gemässigt 1", "Gemässigt 2", "Gemässigt 3", "Mild", "Warm", "Heiss"] },
  fr: { name: "Bilan énergétique annuel", morning: "Service 501", evening: "Service 502", clusters: ["Froid", "Frais", "Tempéré 1", "Tempéré 2", "Tempéré 3", "Doux", "Chaud", "Très chaud"] },
  it: { name: "Bilancio energetico annuale", morning: "Turno 501", evening: "Turno 502", clusters: ["Freddo", "Fresco", "Temperato 1", "Temperato 2", "Temperato 3", "Mite", "Caldo", "Molto caldo"] },
};

for (const [lang, example] of Object.entries(temperatureExample)) {
  test(`capture the yearly block temperature and prediction ranges in ${lang}`, async ({ page }, testInfo) => {
    test.skip(!updateGuideScreenshots || testInfo.project.name !== "chromium",
      "Guide screenshots are generated on demand with desktop Chromium");
    const analysis = currentFleetAnalysis("guide-yearly-temperature");
    analysis.name = example.name;
    const { features } = analysis;
    const configuration = features.config.fixedConfiguration;
    const timetable = { gtfs_year: 2027, gtfs_file_date: "2026-11-04", valid_from: "2026-12-13", valid_to: "2027-12-11" };
    features.gtfs_provenance = {
      version: 1,
      source: "recorded",
      shifts: { morning: [timetable], evening: [timetable] },
    };
    for (const shift of configuration.shifts) {
      shift.shiftName = example[shift.shiftId];
    }
    for (const row of configuration.investment.rows) {
      row.name = example[row.id];
      row.modelName = "E12";
    }
    configuration.battery.sizingShiftNames = [example.evening];
    features.meta.shiftNames = configuration.shifts.map(shift => shift.shiftName);
    const scenarios = temperatureFixture.scenarios.map(({ scenario }, i) => ({ ...scenario, label: example.clusters[i] }));
    expect(scenarios).toHaveLength(8);
    expect(scenarios.reduce((days, scenario) => days + scenario.occurrences, 0)).toBe(365);
    features.scenarios = scenarios;
    features.results = buildYearlyAnalysisResults({
      scenarios,
      outcomes: temperatureFixture.scenarios.map(({ predictionRuns }, i) => buildYearlyScenarioOutcome({
        scenario: scenarios[i], shiftIds: configuration.shiftIds, predictionRuns,
      })),
      fixedConfiguration: configuration,
      nominalDailyDistanceKmByShiftId: temperatureFixture.distances,
    });

    const hvacRuns = temperatureFixture.scenarios.flatMap(({ scenario, predictionRuns }) =>
      predictionRuns.map(run => ({
        run_id: run.id,
        temperature_c: scenario.temperature,
        assumptions: {
          policy_id: "annual-pvgis-local-cap10-v1",
          solar_used: true,
          agency_timezone: "Europe/Zurich",
          ghi_trip_weighted_mean_wm2: Math.round(125 + 6 * scenario.temperature),
          cluster_occurrences: scenario.occurrences,
        },
        components: {
          total_hvac_in_trip_electrical_kwh: run.summary.total_auxiliary_kwh * 0.60 - 5,
          total_hvac_terminal_electrical_kwh: 5,
        },
      })),
    );
    await page.setViewportSize({ width: 1700, height: 1260 });
    await mountResults(page, analysis, { appLanguage: lang, hvacPayload: { runs: hvacRuns } });
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await expect(page.locator('[data-role="annual-fleet-dashboard"]')).toBeVisible();
    await page.getByRole("tab", { name: example.morning, exact: true }).click();
    const chart = page.locator('[data-role="ya-eff-chart-2"]');
    const legend = page.locator('[data-role="ya-eff-chart-2-legend"]');
    await expect(legend).toContainText(translations[lang]["yearly_analysis.q05_q95_range"]);
    await expect(chart.locator('rect[fill="#6fbeec"]')).toHaveCount(8);
    await expect(page.locator('[data-role="analysis-gtfs"] summary')).toContainText("2027");
    await expect(page.locator('.hvac-assumptions__body')).toContainText(translations[lang]["hvac.annual_note"]);
    const daily = page.getByRole("button", { name: translations[lang]["yearly_analysis.energy_unit_day"], exact: true });
    const yearly = page.getByRole("button", { name: translations[lang]["yearly_analysis.energy_unit_year"], exact: true });
    const coldBar = chart.locator('rect[fill="#6fbeec"]').first();
    const coldKpis = features.results.shiftResults[0].scenarioResults[0].kpis;
    const coldRange = coldKpis.energyUncertainty.daily_kwh;
    const coldDays = scenarios[0].occurrences;
    await expect(yearly).toHaveAttribute("aria-pressed", "true");
    await daily.click();
    await expect(daily).toHaveAttribute("aria-pressed", "true");
    await coldBar.hover();
    await expect(chart).toContainText(`245.0 ${translations[lang]["yearly_analysis.energy_unit_day"]}`);
    await expect(chart).toContainText(coldRange.q05.toFixed(1));
    await expect(chart).toContainText(coldRange.q95.toFixed(1));

    await yearly.click();
    await expect(yearly).toHaveAttribute("aria-pressed", "true");
    await coldBar.hover();
    const formatted = value => new RegExp(String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, "['’]"));
    await expect(chart).toContainText(formatted(245 * coldDays));
    await expect(chart).toContainText(formatted(coldRange.q05 * coldDays));
    await expect(chart).toContainText(formatted(coldRange.q95 * coldDays));

    await yearly.blur();
    await page.mouse.move(0, 0);
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.querySelector(".ya-results-main").scrollTop = 0;
    });
    const pageSection = page.locator("section.yearly-analysis-results");
    const methodNote = page.locator('[data-role="ya-energy-uncertainty-note"]');
    await expect(methodNote).toBeInViewport({ ratio: 1 });
    await expect(page.locator('[data-role="ya-energy-uncertainty-availability"]')).toBeHidden();
    const { x, y, width } = await pageSection.boundingBox();
    const note = await methodNote.boundingBox();
    await page.screenshot({
      path: `guide/images/${lang}/yearly-temperature.png`,
      animations: "disabled",
      clip: { x, y, width, height: Math.ceil(note.y + note.height + 12 - y) },
    });
  });
}

const currentFleetLca = (url, original, analysis) => {
  const saved = analysis.features.assessment_assumptions?.tco ?? {};
  const requested = JSON.parse(url.searchParams.get('annual_km_by_shift') ?? 'null') ?? saved.annualKmByShift;
  let raw = structuredClone(original);
  for (const [shiftId, km] of Object.entries(requested ?? {})) raw = lcaForShiftDistance(raw, shiftId, km);
  raw.vehicles.forEach(vehicle => {
    vehicle.lifetime_bus = Number(url.searchParams.get('lifetime_bus') ?? saved.bodyLife ?? 12);
    vehicle.lifetime_battery = Number(url.searchParams.get('lifetime_battery') ?? saved.batteryLife ?? 8);
    vehicle.lifetime_diesel_bus = Number(url.searchParams.get('lifetime_diesel_bus') ?? saved.dieselLife ?? 12);
    vehicle.diesel_consumption_l_per_km = Number(url.searchParams.get('diesel_consumption_l_per_km') ?? saved.dieselConsumption ?? .4318);
    const technical = analysis.features.results.shiftResults.find(shift => shift.shiftId === vehicle.shift_id);
    vehicle.dc_kwh = technical.yearlyTotals.totalEnergyKwh / technical.yearlyTotals.distanceKm * vehicle.annual_km;
    vehicle.actual_dc_consumption_kwh_per_100km = vehicle.dc_kwh / vehicle.annual_km * 100;
    vehicle.battery_capacity_kwh = vehicle.shift_id === 'morning' ? 400 : 600;
    vehicle.bus_length_m = 12;
  });
  const dc = raw.vehicles.reduce((sum, vehicle) => sum + vehicle.dc_kwh, 0);
  raw.energy_boundary = { ...raw.energy_boundary, dc_kwh: dc, grid_kwh: dc / .94, charging_losses_kwh: dc / .94 - dc };
  return raw;
};

test("current fleet-dashboard analyses retain the General JSON export", async ({ page }) => {
  const analysis = currentFleetAnalysis();
  await mountResults(page, analysis, { lcaResponse: (url, original) => currentFleetLca(url, original, analysis) });

  await expect(page.locator('[data-role="annual-fleet-dashboard"]')).toBeVisible();
  const downloadButton = page.getByRole("button", { name: "Download all results (JSON)" });
  await expect(downloadButton).toBeVisible();
  const { exported } = await downloadAllResults(page);
  expect(exported.schemaVersion).toBe(4);
  expect(exported.analysis).toMatchObject({ id: analysis.id, name: analysis.name });
  expect(exported.general.economics.electric.initial).toBe(1250000);
  expect(exported.general.activity.distanceKm).toBe(36500);
  expect(exported.general.environment.result.annual_km).toBe(36500);
  expect(exported.groups.map(group => group.batteryPacks)).toEqual([8, 12]);
  expect(exported.provenance.gtfs).toEqual(analysis.features.gtfs_provenance);
  expect(exported.provenance.weather).toEqual(analysis.features.config.weather_reference);
  expect(exported.shifts.map(({ shiftId }) => shiftId)).toEqual(["morning", "evening"]);

  await page.locator('[data-tco-scope]').selectOption('morning');
  await page.locator('[data-tco-assumptions] > summary').click();
  await page.locator('input[type="number"][data-tco-input="energyPrice"]').fill('.45');
  await page.locator('input[type="number"][data-tco-input="km:morning"]').fill('43800');
  await page.locator('input[type="number"][data-tco-input="km:morning"]').blur();
  await expect(page.locator('[data-save-status]')).toHaveText('Changes saved');
  await page.getByRole('tab', { name: 'Emissions', exact: true }).click();
  await expect(page.locator('[data-lca-export]')).toBeEnabled();
  const lcaDownloadPromise = page.waitForEvent('download');
  await page.locator('[data-lca-export]').click();
  const lcaExport = JSON.parse(readFileSync(await (await lcaDownloadPromise).path(), 'utf8'));
  const edited = (await downloadAllResults(page)).exported;
  expect(edited.assumptions.energyPrice).toBe(.45);
  expect(edited.general.scope.kind).toBe('fleet');
  expect(edited.general.activity.distanceKm).toBe(58400);
  expect(edited.technicalBaseline.activity.distanceKm).toBe(36500);
  expect(edited.shifts[0].assessedActivity.distanceKm).toBe(43800);
  expect(edited.shifts[0].technicalResults.yearlyTotals.distanceKm).toBe(21900);
  expect(edited.general.environment.result.annual_km).toBe(58400);
  expect(edited.general.environment.result.energy_boundary.dc_kwh).toBeCloseTo(edited.general.activity.busEnergyDcKwh, 6);
  expect(edited.groups[0].representativeBus.environment.result).toEqual(lcaExport);
  expect(Number((await page.locator('[data-role="fleet-tco"]').textContent()).replace(/['’]/g, '')))
    .toBeCloseTo(edited.groups[0].representativeBus.economics.electric.perKm, 3);

  await page.getByRole("tab", { name: "Morning service" }).click();
  await expect(downloadButton).toBeHidden();
  const resultViewTablist = page.locator('[data-role="ya-result-view-tabs"]');
  const efficiencySection = page.locator('[data-panel="efficiency"]');
  const yearlySummary = page.locator('[data-role="ya-shift-yearly-summary"]');
  await expect(resultViewTablist).toBeHidden();
  await expect(efficiencySection).toBeVisible();
  await expect(efficiencySection.locator(":scope > .ya-scope-section-title")).toHaveCount(0);
  await expect(efficiencySection.locator(":scope > .ya-surface-disclosure")).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  );
  expect(await efficiencySection.getAttribute("role")).toBeNull();
  expect(await efficiencySection.getAttribute("aria-labelledby")).toBeNull();
  await expect(yearlySummary.locator("table")).toHaveCount(0);
  await expect(yearlySummary.locator(".ya-shift-yearly-summary__metric")).toHaveCount(3);
  await expect(yearlySummary.locator("dd strong")).toHaveText([
    /36['’,]500 kWh/,
    /21['’,]900 km/,
    "1.667 kWh/km",
  ]);
  const currentShiftPresentation = await page.evaluate(() => {
    const summary = document.querySelector('[data-role="ya-shift-yearly-summary"]');
    const gtfs = document.querySelector('[data-role="analysis-gtfs"]');
    const summaryStyle = getComputedStyle(summary);
    const gtfsStyle = getComputedStyle(gtfs);
    return {
      summaryBackground: summaryStyle.backgroundColor,
      gtfsBackground: gtfsStyle.backgroundColor,
      summaryBorder: summaryStyle.borderColor,
      gtfsBorder: gtfsStyle.borderColor,
      summaryRadius: summaryStyle.borderRadius,
      gtfsRadius: gtfsStyle.borderRadius,
      summaryShadow: summaryStyle.boxShadow,
      gtfsShadow: gtfsStyle.boxShadow,
    };
  });
  expect(currentShiftPresentation.summaryBackground).toBe("rgb(255, 255, 255)");
  expect(currentShiftPresentation.summaryBackground).toBe(currentShiftPresentation.gtfsBackground);
  expect(currentShiftPresentation.summaryBorder).toBe(currentShiftPresentation.gtfsBorder);
  expect(currentShiftPresentation.summaryRadius).toBe(currentShiftPresentation.gtfsRadius);
  expect(currentShiftPresentation.summaryShadow).toBe(currentShiftPresentation.gtfsShadow);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("tab", { name: "General" }).click();
  await expect(downloadButton).toBeVisible();
});

test("current fleet dashboard restores Costs and Emissions charts after visiting shifts", async ({ page }) => {
  const analysis = currentFleetAnalysis("fleet-dashboard-scope-navigation");
  await mountResults(page, analysis, { lcaResponse: (url, original) => currentFleetLca(url, original, analysis) });

  const general = page.getByRole("tab", { name: "General", exact: true });
  const costs = page.getByRole("tab", { name: "Costs", exact: true });
  const emissions = page.getByRole("tab", { name: "Emissions", exact: true });
  const dashboard = page.locator('[data-role="annual-fleet-dashboard"]');
  const shiftSummary = page.locator('[data-role="ya-shift-yearly-summary"]');
  const phaseChart = page.locator('[data-annual-lca] [data-role="ya-lca-phases"]');
  const expectCostsCharts = async () => {
    await expect(page.locator("[data-cost-annual] svg")).toBeVisible();
    await expect(page.locator("[data-cost-cumulative] svg")).toBeVisible();
  };
  const expectEmissionsChart = async () => {
    await expect(phaseChart.locator(".ya-lca-phase-bar__label")).toHaveText([
      /^ELETTRA: .+ t CO₂-eq$/,
      /^Diesel: .+ t CO₂-eq$/,
    ]);
    await expect(phaseChart.locator(".ya-lca-phase-bar__segment:visible").first()).toBeVisible();
  };

  await expect(general).toHaveAttribute("aria-selected", "true");
  await expect(dashboard).toBeVisible();
  await expectCostsCharts();
  await emissions.click();
  await expectEmissionsChart();

  await page.getByRole("tab", { name: "Morning service", exact: true }).click();
  await expect(shiftSummary).toBeVisible();
  await expect(dashboard).toBeHidden();
  await general.click();
  await expectEmissionsChart();
  await costs.click();
  await expectCostsCharts();

  await page.getByRole("tab", { name: "Evening service", exact: true }).click();
  await expect(shiftSummary).toBeVisible();
  await expect(dashboard).toBeHidden();
  await general.click();
  await expectCostsCharts();
  await emissions.click();
  await expectEmissionsChart();
});

test("General, shifts, controls and export share one set of yearly economic assumptions", async ({ page }) => {
  const conflictingBackendCosts = {
    assumptions: {
      yearly_electric_kwh: 54750,
      yearly_distance_km: 36500,
      energy_price_per_kwh: 0.24,
      fuel_cost_per_l: 1.91,
      diesel_comparator_consumption_l_per_km: 0.5518,
      diesel_comparator_maint_cost_per_km_chf: 0.50,
      electric_maint_cost_per_km_chf: 0.2846,
      interest_rate: 0.04,
      diesel_heating_maintenance_factor: 0.15,
    },
    ebus: { opex_items: [] },
    diesel_comparator: { opex_items: [] },
    scenarios: [],
  };
  await mountResults(page, multishiftAnalysis, {
    yearlyCosts: conflictingBackendCosts,
    busSpecs: { bus_length_m: 18 },
  });

  const scopeTabs = page.locator('[data-role="ya-result-scope-tabs"]');
  await scopeTabs.getByRole("tab", { name: "Morning service" }).click();
  await page
    .locator('[data-role="ya-result-view-tabs"]')
    .getByRole("tab", { name: "Costs" })
    .click();

  const electricMaintenance = page.locator('[data-role="ya-var-elec-maint"]');
  const dieselMaintenance = page.locator('[data-role="ya-var-diesel-maint"]');
  const dieselEfficiency = page.locator('[data-role="ya-var-diesel-eff"]');
  await expect(electricMaintenance).toHaveValue("0.4");
  await expect(dieselMaintenance).toHaveValue("0.45");
  await expect(dieselEfficiency).toHaveValue("0.55");
  await expect(page.locator('[data-role="ya-var-diesel-eff-value"]')).toHaveText("0.552");

  await scopeTabs.getByRole("tab", { name: "General" }).click();
  const initial = (await downloadAllResults(page)).exported;
  const initialScopes = [
    initial.general.costs.operatingCosts,
    ...initial.shifts.map((shift) => shift.costs),
  ];
  for (const costs of initialScopes) {
    expect(costs.assumptions).toMatchObject({
      energyPrice_CHFPerKwh: 0.24,
      fuelPrice_CHFPerL: 1.91,
      dieselComparator_efficiency_LPerKm: 0.5518,
      dieselComparator_maintenanceCost_CHFPerKm: 0.45,
      electricMaintenanceCost_CHFPerKm: 0.40,
      annualizationRate: 0.04,
    });
  }
  expect(initial.general.costs.operatingReconciliation).toMatchObject({
    status: "consistent",
    shiftCount: 2,
    issue: null,
  });
  expect(initial.general.costs.capitalAnnualization).toMatchObject({
    electricBus: { lifetime_years: 12 },
    battery: { lifetime_years: 8, replacementYears: [8] },
    chargingInfrastructure: { lifetime_years: 15 },
    dieselBus: { lifetime_years: 12, replacementYears: [] },
  });
  for (const shift of initial.shifts) {
    expect(shift.costs.capitalAnnualization).toMatchObject({
      electricBus: { lifetime_years: 12 },
      battery: { lifetime_years: 8, replacementYears: [8] },
      chargingInfrastructure: { lifetime_years: 15 },
      dieselBus: { lifetime_years: 12, replacementYears: [] },
    });
  }
  expect(
    initial.general.costs.operatingReconciliation.metrics
      .dieselHeatingFuelOpexChf.general,
  ).toBeGreaterThan(0);
  const shiftElectricAnnualizedCapex = initial.shifts.reduce(
    (sum, shift) => sum +
      shift.costs.capitalAllocation.electric.allocatedAnnualizedCAPEX_CHF,
    0,
  );
  const shiftDieselAnnualizedCapex = initial.shifts.reduce(
    (sum, shift) => sum +
      shift.costs.capitalAllocation.diesel.allocatedAnnualizedCAPEX_CHF,
    0,
  );
  expect(Math.abs(
    initial.general.costs.capitalComparison.electric.annualizedCAPEX_CHF -
      shiftElectricAnnualizedCapex,
  )).toBeLessThanOrEqual(initial.shifts.length);
  expect(Math.abs(
    initial.general.costs.capitalComparison.diesel.annualizedCAPEX_CHF -
      shiftDieselAnnualizedCapex,
  )).toBeLessThanOrEqual(initial.shifts.length);
  const generalTrend = initial.general.costs.capitalComparison.projectedCostTrend;
  for (const [index, point] of generalTrend.entries()) {
    const shiftPoints = initial.shifts.map((shift) =>
      shift.costs.projectedCostTrend[index]);
    expect(shiftPoints.every(Boolean)).toBe(true);
    expect(shiftPoints.every((entry) => entry.year === point.year)).toBe(true);
    const electricDelta = Math.abs(
      point.electric_CHF -
        shiftPoints.reduce((sum, entry) => sum + entry.electric_CHF, 0));
    const dieselDelta = Math.abs(
      point.diesel_CHF -
        shiftPoints.reduce((sum, entry) => sum + entry.diesel_CHF, 0));
    expect(
      electricDelta,
      `electric curve mismatch at year ${point.year}: General ${point.electric_CHF}, shifts ${shiftPoints.map((entry) => entry.electric_CHF).join(" + ")}`,
    ).toBeLessThanOrEqual(initial.shifts.length);
    expect(
      dieselDelta,
      `diesel curve mismatch at year ${point.year}`,
    ).toBeLessThanOrEqual(initial.shifts.length);
  }

  await scopeTabs.getByRole("tab", { name: "Morning service" }).click();
  await electricMaintenance.evaluate((element) => {
    element.value = "0.43";
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await dieselMaintenance.evaluate((element) => {
    element.value = "0.52";
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(page.locator('[data-role="ya-var-elec-maint-value"]')).toHaveText("0.430");
  await expect(page.locator('[data-role="ya-var-diesel-maint-value"]')).toHaveText("0.520");
  await page.waitForTimeout(400);

  await scopeTabs.getByRole("tab", { name: "General" }).click();
  const overridden = (await downloadAllResults(page)).exported;
  for (const costs of [
    overridden.general.costs.operatingCosts,
    ...overridden.shifts.map((shift) => shift.costs),
  ]) {
    expect(costs.assumptions).toMatchObject({
      dieselComparator_maintenanceCost_CHFPerKm: 0.52,
      electricMaintenanceCost_CHFPerKm: 0.43,
    });
  }
  expect(overridden.general.costs.operatingReconciliation.status).toBe("consistent");

  await scopeTabs.getByRole("tab", { name: "Morning service" }).click();
  await page.locator('[data-role="ya-var-reset-all"]').click();
  await expect(electricMaintenance).toHaveValue("0.4");
  await expect(dieselMaintenance).toHaveValue("0.45");
  await page.waitForTimeout(400);

  await scopeTabs.getByRole("tab", { name: "General" }).click();
  const reset = (await downloadAllResults(page)).exported;
  for (const costs of [
    reset.general.costs.operatingCosts,
    ...reset.shifts.map((shift) => shift.costs),
  ]) {
    expect(costs.assumptions).toMatchObject({
      dieselComparator_maintenanceCost_CHFPerKm: 0.45,
      electricMaintenanceCost_CHFPerKm: 0.40,
    });
  }
  expect(reset.general.costs.operatingReconciliation.status).toBe("consistent");
});

for (const mode of ["joint", "charging_only", "battery_only"]) {
  test(`${mode} multi-shift OPEX reconciles General with every shift`, async ({ page }) => {
    const source = structuredClone(multishiftAnalysis);
    source.id = `reconciliation-${mode}`;
    source.features.config.mode = mode;
    source.features.config.fixedConfiguration.mode = mode;
    await mountResults(page, source);

    const exported = (await downloadAllResults(page)).exported;
    expect(exported.general.costs.operatingReconciliation).toMatchObject({
      status: "consistent",
      shiftCount: 2,
      issue: null,
    });
  });
}

test("the two-shift TPL JOINT case reconciles OPEX and component CAPEX", async ({ page }) => {
  await page.goto("./");
  const values = await page.evaluate(async () => {
    const resultsModule = await import(
      "/elettra/src/pages/Simulation/YearlyAnalysis/yearly-analysis-results.js"
    );
    const scopeModule = await import(
      "/elettra/src/utils/yearly-analysis-cost-scope.js"
    );
    const operatingModule = await import(
      "/elettra/src/utils/yearly-analysis-operating-costs.js"
    );
    const shifts = [
      { distanceKm: 100824.6998180805, totalEnergyKwh: 170037.46275370274 },
      { distanceKm: 68039.72394037398, totalEnergyKwh: 117545.61315404146 },
    ];
    const totals = shifts.reduce((sum, shift) => ({
      distanceKm: sum.distanceKm + shift.distanceKm,
      totalEnergyKwh: sum.totalEnergyKwh + shift.totalEnergyKwh,
    }), { distanceKm: 0, totalEnergyKwh: 0 });
    const bus = {
      bus_length_m: 18,
      cost: 800000,
      battery_pack_cost: 6000,
      bus_lifetime: 12,
      battery_pack_lifetime: 8,
    };
    const raw = {
      assumptions: {
        energy_price_per_kwh: 0.20,
        fuel_cost_per_l: 1.85,
        diesel_comparator_consumption_l_per_km: 0.5518,
        diesel_comparator_maint_cost_per_km_chf: 0.50,
        electric_maint_cost_per_km_chf: 0.2846,
        interest_rate: 0.03,
        diesel_heating_maintenance_factor: 0.10,
      },
      scenarios: [],
    };
    const unitGeneral = resultsModule.mapBackendCostsToLocal(
      raw,
      totals.distanceKm,
      totals.totalEnergyKwh,
      bus,
      { optimizedPacks: 10, overrides: {} },
    );
    const general = scopeModule.applyGeneralFleetCapital(
      unitGeneral,
      {
        dataAvailable: true,
        source: "optimization_per_bus_summary",
        scope: "general",
        shiftId: null,
        vehicleCount: 2,
        fleetVehicleCount: 2,
        issue: null,
      },
      { infrastructureInvestmentChf: 300000 },
    );
    const shiftCosts = shifts.map((yearlyTotals) =>
      resultsModule.computeYearlyCosts(
        { results: { optimizedPacks: 10, yearlyTotals, scenarioResults: [] } },
        bus,
        {},
        { resolvedAssumptions: unitGeneral.assumptions },
      ));
    return {
      electricOpex: general.electric.totalOpex,
      dieselOpex: general.diesel.totalOpex,
      operatingSaving: general.diesel.totalOpex - general.electric.totalOpex,
      totalAnnualSaving: general.annualSaving,
      breakEvenYear: general.breakEvenYear,
      capitalComponents: general.capitalComponents,
      reconciliation: operatingModule.reconcileYearlyOperatingCosts(
        general,
        shiftCosts,
      ),
    };
  });

  expect(Math.round(values.electricOpex)).toBe(128734);
  expect(Math.round(values.dieselOpex)).toBe(248371);
  expect(Math.round(values.operatingSaving)).toBe(119637);
  expect(Math.round(values.totalAnnualSaving)).toBe(17135);
  expect(values.capitalComponents.electricBus.lifetimeYears).toBe(12);
  expect(values.capitalComponents.battery.lifetimeYears).toBe(8);
  expect(values.capitalComponents.chargingInfrastructure.lifetimeYears).toBe(15);
  expect(values.capitalComponents.dieselBus.lifetimeYears).toBe(12);
  expect(Math.round(
    values.capitalComponents.electricBus.annualizedCostChfPerYear +
      values.capitalComponents.battery.annualizedCostChfPerYear +
      values.capitalComponents.chargingInfrastructure.annualizedCostChfPerYear,
  )).toBe(202964);
  expect(values.breakEvenYear).toBeGreaterThanOrEqual(11);
  expect(values.breakEvenYear).toBeLessThanOrEqual(11.2);
  expect(values.reconciliation.status).toBe("consistent");
});

test("annual-distance sensitivity remains isolated to the selected shift", async ({ page }) => {
  const lcaRequests = [];
  await mountResults(page, multishiftAnalysis, { lcaRequests });

  const scopeTabs = page.locator('[data-role="ya-result-scope-tabs"]');
  const resultTabs = page.locator('[data-role="ya-result-view-tabs"]');
  const distanceSlider = page.locator('[data-role="ya-env-yearly-distance"]');
  const activityMetric = page
    .locator('[data-role="ya-lca-energy-summary"] .result-metric')
    .last();

  await scopeTabs.getByRole("tab", { name: "Morning service" }).click();
  await resultTabs.getByRole("tab", { name: "Emissions" }).click();
  await expect(distanceSlider).toBeVisible();
  await expect(distanceSlider).toHaveValue("21900");

  await distanceSlider.evaluate((element) => {
    element.value = "40000";
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect.poll(() => lcaRequests.at(-1)).toEqual({
    shiftId: "morning",
    annualKm: 40000,
  });
  await expect(distanceSlider).toHaveValue("40000");
  await expect(activityMetric).toContainText(/40.000 km/);

  await scopeTabs.getByRole("tab", { name: "Evening service" }).click();
  await expect(distanceSlider).toBeVisible();
  await expect(distanceSlider).toHaveValue("14600");
  await expect.poll(() => lcaRequests.at(-1)).toEqual({
    shiftId: null,
    annualKm: null,
  });
  await expect(activityMetric).toContainText(/14.600 km/);

  await scopeTabs.getByRole("tab", { name: "Morning service" }).click();
  await expect.poll(() => lcaRequests.at(-1)).toEqual({
    shiftId: "morning",
    annualKm: 40000,
  });
  await expect(distanceSlider).toHaveValue("40000");

  await page.locator('[data-role="ya-env-yearly-distance-reset"]').click();
  await expect.poll(() => lcaRequests.at(-1)).toEqual({
    shiftId: null,
    annualKm: null,
  });
  await expect(distanceSlider).toHaveValue("21900");
  await expect(activityMetric).toContainText(/21.900 km/);
});

test("historical single-shift results expose General and the configured shift", async ({ page }) => {
  const legacy = {
    id: "legacy",
    name: "Historical annual analysis",
    features: {
      config: {
        mode: "battery_only",
        bus_model_id: "bus-1",
        shift_ids: ["legacy-shift"],
        min_soc: 0.2,
        max_soc: 0.9,
      },
      meta: { shiftNames: ["Legacy shift"], sizingTemp: -5 },
      results: {
        optimizedPacks: 10,
        baseFeasible: true,
        yearlyTotals: { totalEnergyKwh: 36500, distanceKm: 21900 },
        scenarioResults: [scenario("legacy-cold", "Historical cold", 100, 60)],
      },
    },
  };
  await mountResults(page, legacy);
  const scopeTabs = page.locator('[data-role="ya-result-scope-tabs"]').getByRole("tab");
  const resultViewTabs = page.locator('[data-role="ya-result-view-tabs"]').getByRole("tab");
  await expect(scopeTabs).toHaveCount(2);
  await expect(scopeTabs).toHaveText(["General", "Legacy shift"]);
  await expect(page.getByRole("tab", { name: "General" })).toHaveAttribute("aria-selected", "true");
  const generalConfiguration = page.locator('[data-role="ya-deployed-configuration"]');
  await expect(generalConfiguration).toBeVisible();
  await expect(generalConfiguration).toContainText("Reference bus");
  await expect(generalConfiguration).toContainText("10 packs");
  await expect(generalConfiguration).toContainText("Legacy shift");
  await expect(generalConfiguration).toContainText(
    "Shared charging infrastructure details are unavailable",
  );
  await expect(page.locator('[data-panel="efficiency"]')).toBeHidden();
  await expect(page.locator('[data-panel="costs"]')).toBeHidden();
  await expect(page.locator('[data-panel="emissions"]')).toBeHidden();
  await page.getByRole("tab", { name: "Legacy shift" }).click();
  await expect(page.getByRole("tab", { name: "Legacy shift" })).toHaveAttribute("aria-selected", "true");
  await expect(resultViewTabs).toHaveText(["Efficiency", "Costs", "Emissions"]);
  await expect(page.locator('[data-panel="efficiency"]')).toBeVisible();
  await expect(page.locator('[data-panel="costs"]')).toBeHidden();
  await expect(page.locator('[data-panel="emissions"]')).toBeHidden();
  await expect(page.locator("#yearly-result-scope-content")).toContainText("Historical cold");
  await expect(page.locator('[data-role="ya-energy-uncertainty-availability"]')).toBeVisible();
  await expect(page.locator('[data-role="ya-eff-chart-1-legend"]')).not.toContainText("Q05-Q95");

  await resultViewTabs.getByText("Costs", { exact: true }).click();
  await expect(page.locator('[data-panel="efficiency"]')).toBeHidden();
  await expect(page.locator('[data-panel="costs"]')).toBeVisible();
  await expect(page.locator("#yearly-result-scope-content")).toContainText("Vehicle block costs");

  await resultViewTabs.getByText("Emissions", { exact: true }).click();
  await expect(page.locator('[data-panel="costs"]')).toBeHidden();
  await expect(page.locator('[data-panel="emissions"]')).toBeVisible();
  await expect(page.locator("#yearly-result-scope-content")).toContainText("Annual emissions");

  await page.getByRole("tab", { name: "General" }).click();
  const exported = (await downloadAllResults(page)).exported;
  expect(exported.shifts[0].efficiency.scenarios[0].energyUncertainty).toBeUndefined();
  expect(exported.shifts[0].efficiency.scenarios[0].yearlyUncertainty).toBeUndefined();
  expect(exported.general.costs.operatingReconciliation).toMatchObject({
    status: "consistent",
    shiftCount: 1,
    issue: null,
  });
});

test("historical bands replay once per cluster and stay bound to downloaded shifts", async ({ page }) => {
  const legacy = structuredClone(multishiftAnalysis);
  legacy.id = "legacy-uncertainty";
  const cold = (scope, index, energy, distance) => ({
    ...scenario(`cold-${index}`, `Cold cluster ${index}`, energy, distance),
    occurrences: index === 1 ? 100 : 265,
    ...(scope === "general" ? { predRunIds: [`morning-${index}`, `evening-${index}`] }
      : { predRunId: `${scope}-${index}` }),
  });
  legacy.features.results.scenarioResults = [1, 2].map(index => cold("general", index, 150, 100));
  legacy.features.results.shiftResults.forEach((shift, position) => {
    shift.scenarioResults = [1, 2].map(index => cold(shift.shiftId, index, [100, 50][position], [60, 40][position]));
  });
  const requests = [];
  const method = "independent-trip-q95-conditional-v1";
  const mc = (daily_kwh) => ({
    method, daily_kwh, scenario_daily_kwh: { q05: 135, q50: 153, q95: 166 },
    scenario_prediction_run_ids: ["evening-1", "morning-1"],
    seed: 17, samples: 100000, scenario_seed: 21, scenario_samples: 200000,
  });
  await mountResults(page, legacy, { energyUncertainty: (runId) => {
    requests.push(runId);
    return runId === "morning-1" ? { by_prediction_run: {
      "evening-1": mc({ q05: 43, q50: 52, q95: 55 }),
      "morning-1": mc({ q05: 88, q50: 102, q95: 115 }),
    } } : null;
  } });

  await page.getByRole("tab", { name: "Morning service" }).click();
  await expect(page.locator('[data-role="ya-energy-uncertainty-note"]')).toBeVisible();
  await expect(page.locator('[data-role="ya-energy-uncertainty-availability"]')).toBeVisible();
  await expect(page.locator('[data-role="ya-eff-chart-1-legend"]')).toContainText("Q05-Q95");
  await page.getByRole("tab", { name: "General" }).click();
  const { exported } = await downloadAllResults(page);
  expect(requests.sort()).toEqual(["morning-1", "morning-2"]);
  const [general, unavailable] = exported.general.efficiency.scenarios;
  expect(general.energyUncertainty).toMatchObject({ method, seed: 21, samples: 200000 });
  expect(general.yearlyUncertainty).toEqual({ q05: 13500, q50: 15300, q95: 16600 });
  expect(unavailable.yearlyUncertainty).toBeUndefined();
  expect(exported.shifts.map(shift => shift.efficiency.scenarios[0].energyUncertainty.daily_kwh.q50)).toEqual([102, 52]);
});

test("historical General recovers its physical configuration from the source feasibility", async ({ page }) => {
  const legacy = structuredClone(multishiftAnalysis);
  legacy.id = "legacy-source-configuration";
  legacy.optimization_run_id = sourceFeasibilityRun.id;
  delete legacy.features.config.fixedConfiguration;

  await mountResults(page, legacy, { optimizationRun: sourceFeasibilityRun });

  const generalConfiguration = page.locator('[data-role="ya-deployed-configuration"]');
  await expect(generalConfiguration).toBeVisible();
  await expect(generalConfiguration).toContainText("12 packs");
  await expect(generalConfiguration).toContainText("600.0 kWh");
  await expect(generalConfiguration).toContainText("Depot");
  await expect(generalConfiguration).toContainText("2");
  await expect(generalConfiguration).toContainText("300 kW");
  await expect(generalConfiguration).not.toContainText(
    "Shared charging infrastructure details are unavailable",
  );
  await expect(page.locator('[data-panel="efficiency"]')).toBeHidden();
  await expect(page.locator('[data-panel="costs"]')).toBeHidden();
  await expect(page.locator('[data-panel="emissions"]')).toBeHidden();
});

test("General keeps fixed battery-only charging infrastructure visible without optimizer output", async ({ page }) => {
  const batteryOnly = structuredClone(multishiftAnalysis);
  batteryOnly.id = "battery-only-fixed-infrastructure";
  batteryOnly.features.config.mode = "battery_only";
  batteryOnly.features.config.fixedConfiguration.mode = "battery_only";
  batteryOnly.features.config.fixedConfiguration.infrastructure = {
    decision: "fixed",
    dataAvailable: true,
    resultAvailable: false,
    stations: [{
      stopId: "depot",
      stopName: "Fixed depot",
      status: "fixed",
      selected: true,
      slots: 3,
      powerPerSlotKw: 150,
      totalPowerKw: 450,
    }],
  };

  await mountResults(page, batteryOnly);

  const generalConfiguration = page.locator('[data-role="ya-deployed-configuration"]');
  await expect(generalConfiguration).toContainText("Fixed depot");
  await expect(generalConfiguration).toContainText("450 kW");
  await expect(generalConfiguration).not.toContainText(
    "Shared charging infrastructure details are unavailable",
  );
});

test("historical multi-shift results are reconstructed by shift ID", async ({ page }) => {
  const legacy = structuredClone(multishiftAnalysis);
  legacy.id = "legacy-multi";
  legacy.name = "Historical two-shift analysis";
  delete legacy.features.config.fixedConfiguration;
  legacy.features.scenarios = [{
    scenarioId: "cold",
    label: "Historical cold",
    temperature: -5,
    occurrences: 365,
  }];
  delete legacy.features.results.shiftResults;
  legacy.features.results.scenarioResults = [
    scenario("aggregate-cold", "Historical cold", 150, 100),
  ];

  const reversedRuns = [
    predictionRun({ id: "evening-cold", shiftId: "evening", temperature: -5, energy: 50, distance: 40 }),
    predictionRun({ id: "morning-cold", shiftId: "morning", temperature: -5, energy: 100, distance: 60 }),
  ];
  await mountResults(page, legacy, { predictionRuns: reversedRuns });

  await expect(page.getByRole("tab")).toHaveText([
    "General",
    "Morning service",
    "Evening service",
  ]);
  await page.getByRole("tab", { name: "Morning service" }).click();
  const shiftReference = page.locator('[data-role="ya-shift-reference"]');
  await expect(shiftReference).toContainText(/36['’,]500 kWh/);
  await expect(shiftReference).toContainText(/21['’,]900 km/);

  await page.getByRole("tab", { name: "Evening service" }).click();
  await expect(shiftReference).toContainText(/18['’,]250 kWh/);
  await expect(shiftReference).toContainText(/14['’,]600 km/);
  await expect(shiftReference).not.toContainText(/36['’,]500 kWh/);
});

test("historical multi-shift tabs remain visible when one shift is incomplete", async ({ page }) => {
  const legacy = structuredClone(multishiftAnalysis);
  legacy.id = "legacy-partial";
  delete legacy.features.config.fixedConfiguration;
  legacy.features.scenarios = [{
    scenarioId: "cold",
    label: "Cold",
    temperature: -5,
    occurrences: 365,
  }];
  delete legacy.features.results.shiftResults;

  await mountResults(page, legacy, {
    predictionRuns: [
      predictionRun({ id: "morning-only", shiftId: "morning", temperature: -5, energy: 100, distance: 60 }),
    ],
  });

  await expect(page.getByRole("tab")).toHaveCount(3);
  const eveningTab = page.getByRole("tab", { name: "Evening service" });
  await expect(eveningTab).toHaveAttribute("data-status", "failed");
  await eveningTab.click();
  const shiftReference = page.locator('[data-role="ya-shift-reference"]');
  await expect(shiftReference).not.toContainText("Failed");
  await expect(shiftReference.locator("dd strong")).toHaveText(["0 kWh", "0 km", "—"]);
  await expect(page.locator('[data-action="download-json"]')).toBeHidden();

  await page.getByRole("tab", { name: "Morning service" }).click();
  await expect(shiftReference).not.toContainText("Complete");
  await expect(shiftReference.locator("dd strong")).toHaveText([
    /36['’,]500 kWh/,
    /21['’,]900 km/,
    "1.667 kWh/km",
  ]);
});

test("shift tab labels keep backend HTML inert without duplicating shift context", async ({ page }) => {
  const unsafe = structuredClone(multishiftAnalysis);
  unsafe.id = "unsafe";
  const payload = '<img src=x onerror="window.__yearlyScopeInjected=true">';
  unsafe.features.results.shiftResults[0].shiftName = payload;
  unsafe.features.config.fixedConfiguration.shifts[0].shiftName = payload;
  unsafe.features.config.fixedConfiguration.shifts[0].operation.chargingSessions[0].stationName = payload;
  unsafe.features.config.fixedConfiguration.infrastructure.resultAvailable = false;
  delete unsafe.features.config.fixedConfiguration.shifts[1].operation.chargingSessions;

  await mountResults(page, unsafe);
  await expect(page.locator("#yearly-result-scope-content")).toContainText(
    "Shared charging infrastructure details are unavailable",
  );
  const unsafeTab = page.getByRole("tab", { name: payload });
  await expect(unsafeTab).toHaveCount(1);
  await unsafeTab.click();
  await expect(page.locator("#yearly-result-scope-content")).not.toContainText(payload);
  await expect(page.locator("img")).toHaveCount(0);
  expect(await page.evaluate(() => window.__yearlyScopeInjected)).toBeUndefined();
  await page.getByRole("tab", { name: "Evening service" }).click();
  await expect(page.locator("#yearly-result-scope-content")).not.toContainText(
    "Reference charging-plan details are unavailable",
  );
});

for(const recorded of [true,false]) {
  test(`GTFS provenance distinguishes ${recorded?'recorded mixed editions':'historical current blocks'} in annual results`,async({page})=>{
    const old={gtfs_year:2025,gtfs_file_date:'2025-10-02',valid_from:'2024-12-15',valid_to:'2025-12-13'};
    const latest={gtfs_year:2027,gtfs_file_date:'2026-11-04',valid_from:'2026-12-13',valid_to:'2027-12-11'};
    const current={gtfs_year:2026,gtfs_file_date:'2025-09-27',valid_from:'2025-12-14',valid_to:'2026-12-12'};
    const snapshot={version:1,source:'recorded',shifts:{morning:[old],evening:[latest]}};
    const analysis=structuredClone(multishiftAnalysis);
    if(recorded)analysis.features.gtfs_provenance=snapshot;
    await mountResults(page, analysis, {currentGtfs:[current]});
    const panel=page.locator('[data-role="analysis-gtfs"]');
    await expect(panel).toBeVisible();
    await expect(panel.locator('.gtfs-disclosure__label')).toHaveCSS('color', 'rgb(28, 28, 28)');
    const rows=panel.locator('[data-role="gtfs-metadata"]');
    await expect(rows).toHaveCount(recorded ? 2 : 1);
    await expect(rows.first()).toBeHidden();
    await expect(panel.locator('summary')).toContainText(recorded ? 'Multiple GTFS datasets' : '2026 · file 27/09/2025');
    await expect(panel.locator('details')).not.toHaveAttribute('open', '');
    await panel.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(rows.first()).toBeVisible();
    await expect(panel.locator('.gtfs-metadata__source')).toHaveCount(0);
    if(recorded) {
      await expect(rows.nth(0)).toContainText('2025 ·');
      await expect(rows.nth(1)).toContainText('2027 ·');
      await expect(rows.nth(1)).toContainText('13/12/2026–11/12/2027');
    } else {
      await expect(rows.nth(0)).toContainText('2026 ·');
      await expect(rows).toHaveCount(1);
    }
  });
}


test('shared recorded GTFS version uses one compact header disclosure',async({page})=>{
    const dataset={gtfs_year:2027,gtfs_file_date:'2026-11-04',valid_from:'2026-12-13',valid_to:'2027-12-11'};
    const snapshot={version:1,source:'recorded',shifts:{morning:[dataset],evening:[dataset]}};
    const analysis=structuredClone(multishiftAnalysis);analysis.features.gtfs_provenance=snapshot;
    await mountResults(page, analysis, {currentGtfs:[dataset]});
    const panel=page.locator('[data-role="analysis-gtfs"]');
    await expect(page.locator('.page-header [data-role="analysis-gtfs"]')).toBeVisible();
    await expect(panel.locator('summary')).toContainText('2027 · file 04/11/2026');
    await expect(panel.locator('summary')).not.toContainText('Current block data');
    await expect(panel.locator('[data-role="gtfs-metadata"]')).toHaveCount(1);
    await expect(panel.locator('[data-role="gtfs-metadata"]')).toBeHidden();
    await expect(panel.locator('details')).not.toHaveAttribute('open', '');
    await panel.locator('summary').click();
    await expect(panel.locator('[data-role="gtfs-metadata"]')).toBeVisible();
    await expect(panel).toContainText('13/12/2026–11/12/2027');
    await expect(panel.locator('.gtfs-metadata__source')).toHaveCount(0);
    await panel.locator('summary').click();
    await expect(panel.locator('[data-role="gtfs-metadata"]')).toBeHidden();
});

const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
const storeAnalysis = (payload, analysis) => {
  Object.assign(analysis, structuredClone(payload));
  return { json: analysis };
};
const openAnnualAssumptions = async page => {
  const panel = page.locator('[data-tco-assumptions]');
  if (!await panel.evaluate(element => element.open)) await panel.locator(':scope > summary').click();
};

test('annual export follows the latest edit during a slow save and restores it on reopening', async ({ page }) => {
  const analysis = currentFleetAnalysis('save-round-trip');
  const gate = deferred(), writes = [];
  const options = {
    lcaResponse: (url, raw) => currentFleetLca(url, raw, analysis),
    saveAnalysis: async payload => {
      writes.push(structuredClone(payload));
      if (writes.length === 1) await gate.promise;
      return storeAnalysis(payload, analysis);
    },
  };
  try {
    await mountResults(page, analysis, options);
    expect((await downloadAllResults(page)).exported.persistence.status).toBe('loaded');
    await openAnnualAssumptions(page);
    const price = page.locator('input[type="number"][data-tco-input="energyPrice"]');
    await price.fill('.31'); await price.blur();
    await expect.poll(() => writes.length).toBe(1);
    await price.fill('.47');
    const mileage = page.locator('input[type="number"][data-tco-input="km:morning"]');
    await mileage.fill('43800'); await mileage.blur();
    const pending = (await downloadAllResults(page)).exported;
    expect(pending.assumptions.energyPrice).toBe(.47);
    expect(pending.general.activity.distanceKm).toBe(58400);
    expect(pending.persistence).toMatchObject({ status: 'pending', hasUnsavedChanges: true });
    gate.resolve();
    await expect(page.locator('[data-save-status]')).toHaveText('Changes saved');
    await expect.poll(() => analysis.features.assessment_assumptions?.tco?.energyPrice).toBe(.47);
    expect(writes).toHaveLength(2);
    await page.getByRole('tab', { name: 'Emissions', exact: true }).click();
    await expect(page.locator('[data-lca-export]')).toBeEnabled();
    const saved = (await downloadAllResults(page)).exported;
    expect(saved.persistence).toMatchObject({ status: 'saved', hasUnsavedChanges: false });
    await mountResults(page, analysis, options);
    const reopened = (await downloadAllResults(page)).exported;
    expect(reopened.persistence).toMatchObject({ status: 'loaded', hasUnsavedChanges: false });
    expect(reopened.assumptions).toEqual(saved.assumptions);
    expect(reopened.general.activity).toEqual(saved.general.activity);
    expect(reopened.general.economics).toEqual(saved.general.economics);
    expect(reopened.general.environment.result).toEqual(saved.general.environment.result);
  } finally { gate.resolve(); }
});

test('invalid and failed annual saves stay explicit in JSON; closing waits for a successful retry', async ({ page }) => {
  const analysis = currentFleetAnalysis('save-failure');
  const gate = deferred(); let failSave = true, writes = 0;
  try {
    await mountResults(page, analysis, {
      lcaResponse: (url, raw) => currentFleetLca(url, raw, analysis),
      saveAnalysis: async payload => {
        writes++;
        if (failSave) return { status: 503, json: { detail: 'Save unavailable' } };
        await gate.promise;
        return storeAnalysis(payload, analysis);
      },
    });
    await page.evaluate(() => {
      window.annualCloseRequests = 0;
      document.addEventListener('partial:request', event => {
        if (event.detail.slug !== 'yearly-analysis-runs') return;
        window.annualCloseRequests++; event.stopImmediatePropagation();
      }, true);
    });
    await openAnnualAssumptions(page);
    const price = page.locator('input[type="number"][data-tco-input="energyPrice"]');
    await price.fill('');
    const invalid = (await downloadAllResults(page)).exported;
    expect(invalid.persistence).toMatchObject({ status: 'invalid', hasUnsavedChanges: true });
    expect(invalid.assumptions.energyPrice).toBe(.2);
    expect(writes).toBe(0);
    await price.fill('.45'); await price.blur();
    await expect(page.locator('[data-save-status]')).toHaveText('Could not save changes');
    const failed = (await downloadAllResults(page)).exported;
    expect(failed.persistence).toMatchObject({ status: 'error', hasUnsavedChanges: true, error: 'Save unavailable' });
    expect(failed.assumptions.energyPrice).toBe(.45);
    await page.locator('[data-action="back"]').first().click();
    await expect.poll(() => writes).toBe(2);
    expect(await page.evaluate(() => window.annualCloseRequests)).toBe(0);
    failSave = false;
    await page.locator('[data-autosave-retry]').click();
    await expect(page.locator('[data-save-status]')).toHaveText('Saving…');
    await page.locator('[data-action="back"]').first().click();
    await page.locator('[data-action="back"]').first().click();
    expect(await page.evaluate(() => window.annualCloseRequests)).toBe(0);
    gate.resolve();
    await expect.poll(() => page.evaluate(() => window.annualCloseRequests)).toBe(1);
    expect(analysis.features.assessment_assumptions.tco.energyPrice).toBe(.45);
  } finally { gate.resolve(); }
});

test('annual LCA exports ignore late responses and preserve previous data through failure and retry', async ({ page }) => {
  const analysis = currentFleetAnalysis('lca-races');
  const oldGate = deferred(), failedGate = deferred();
  let firstStarted = false, failNext = true;
  try {
    await mountResults(page, analysis, {
      saveAnalysis: async payload => storeAnalysis(payload, analysis),
      lcaResponse: async (url, raw) => {
        const mileage = JSON.parse(url.searchParams.get('annual_km_by_shift') ?? 'null');
        if (mileage?.morning === 43800) { firstStarted = true; await oldGate.promise; }
        if (mileage?.morning === 87600 && failNext) {
          await failedGate.promise;
          failNext = false;
          return { status: 'incomplete', reason: 'Preview unavailable', vehicles: [], indicators: {} };
        }
        return currentFleetLca(url, raw, analysis);
      },
    });
    await page.getByRole('tab', { name: 'Emissions', exact: true }).click();
    await openAnnualAssumptions(page);
    const mileage = page.locator('input[type="number"][data-tco-input="km:morning"]');
    await mileage.fill('43800'); await mileage.blur();
    await expect.poll(() => firstStarted).toBe(true);
    const updating = (await downloadAllResults(page)).exported;
    expect(updating.general.environment).toMatchObject({ status: 'loading', isStale: true, result: null });
    expect(updating.general.environment.previousResult.annual_km).toBe(36500);
    await expect(page.locator('[data-lca-export]')).toBeDisabled();
    await mileage.fill('65700'); await mileage.blur();
    await expect(page.locator('[data-lca-export]')).toBeEnabled();
    expect((await downloadAllResults(page)).exported.general.environment.result.annual_km).toBe(80300);
    const lateResponse = page.waitForResponse(response => {
      const mapping = new URL(response.url()).searchParams.get('annual_km_by_shift');
      return mapping && JSON.parse(mapping).morning === 43800;
    });
    oldGate.resolve(); await (await lateResponse).finished();
    expect((await downloadAllResults(page)).exported.general.environment.result.annual_km).toBe(80300);
    await mileage.fill('87600'); await mileage.blur();
    await expect(page.locator('[data-lca-export]')).toBeDisabled();
    failedGate.resolve();
    await expect(page.locator('[data-lca-retry]')).toBeVisible();
    const failed = (await downloadAllResults(page)).exported;
    expect(failed.general.environment).toMatchObject({ status: 'error', isStale: true, result: null });
    expect(failed.general.environment.previousResult.annual_km).toBe(80300);
    expect(failed.general.activity.distanceKm).toBe(102200);
    await page.locator('[data-lca-retry]').click();
    await expect(page.locator('[data-lca-export]')).toBeEnabled();
    const recovered = (await downloadAllResults(page)).exported;
    expect(recovered.general.environment.status).toBe('complete');
    expect(recovered.general.environment.previousResult).toBeNull();
    expect(recovered.general.environment.result.annual_km).toBe(102200);
  } finally { oldGate.resolve(); failedGate.resolve(); }
});

test('reopening saved mileage refreshes incompatible LCA once and rejects wrong-energy responses', async ({ page }) => {
  const analysis = currentFleetAnalysis('incompatible-lca');
  analysis.features.assessment_assumptions = { tco: { energyPrice: .45,
    annualKmByGroup: { morning: 43800, evening: 14600 }, annualKmByShift: { morning: 43800, evening: 14600 } } };
  let previews = 0;
  await mountResults(page, analysis, { lcaResponse: (url, raw) => {
    const requested = url.searchParams.has('annual_km_by_shift');
    if (!requested) return currentFleetLca(url, raw, { ...analysis, features: { ...analysis.features, assessment_assumptions: {} } });
    const response = currentFleetLca(url, raw, analysis);
    if (++previews === 1) {
      response.vehicles[0].dc_kwh += 10;
      response.energy_boundary.dc_kwh += 10;
      response.energy_boundary.grid_kwh = response.energy_boundary.dc_kwh / .94;
      response.energy_boundary.charging_losses_kwh = response.energy_boundary.grid_kwh - response.energy_boundary.dc_kwh;
    }
    return response;
  } });
  await page.getByRole('tab', { name: 'Emissions', exact: true }).click();
  await expect(page.locator('[data-lca-retry]')).toBeVisible();
  expect(previews).toBe(1);
  const failed = (await downloadAllResults(page)).exported;
  expect(failed.assumptions.energyPrice).toBe(.45);
  expect(failed.general.activity.distanceKm).toBe(58400);
  expect(failed.general.environment.result).toBeNull();
  expect(failed.general.environment.error).toContain('do not match');
  await page.locator('[data-lca-retry]').click();
  await expect(page.locator('[data-lca-export]')).toBeEnabled();
  expect(previews).toBe(2);
  const recovered = (await downloadAllResults(page)).exported;
  expect(recovered.general.environment.result.annual_km).toBe(58400);
  expect(recovered.general.environment.result.energy_boundary.dc_kwh).toBeCloseTo(recovered.general.activity.busEnergyDcKwh, 6);
});

test('historical JSON labels its legacy state and never assigns loading fleet emissions to each shift', async ({ page }) => {
  await page.route('**/api/v1/**', route => route.fulfill({ json: { version: 'legacy-export-test' } }));
  await page.goto('./');
  const exported = await page.evaluate(async ({ features, rawLca }) => {
    const { buildCompleteYearlyExportPayload } = await import('/elettra/src/pages/Simulation/YearlyAnalysis/yearly-analysis-results.js');
    return buildCompleteYearlyExportPayload({ features, busModelData: { bus_length_m: 12 },
      generalEmissionsState: { status: 'loading', rawLca },
      generalCostState: { status: 'error', error: 'Costs unavailable', costsData: null },
    });
  }, { features: multishiftAnalysis.features, rawLca: multiShiftLca() });
  expect(exported.schemaVersion).toBe(3);
  expect(exported.exportState).toMatchObject({ model: 'legacy', environment: { status: 'loading' }, costs: { status: 'error' } });
  expect(exported.general.emissions).toBeNull();
  expect(exported.shifts.every(shift => shift.emissions === null)).toBe(true);
  expect(exported.general.costs.operatingReconciliation.status).toBe('unavailable');
});

installIdentityAgencyFixture(test);
