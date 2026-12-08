import { expect, test } from "@playwright/test";

test("feasibility efficiency loading uses the shared popup visual language", async ({
  page,
}) => {
  let releaseOptimizationRun;
  const optimizationRunReady = new Promise((resolve) => {
    releaseOptimizationRun = resolve;
  });

  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/api/v1/simulation/optimization-runs/loading-popup-run")) {
      await optimizationRunReady;
      await route.fulfill({
        json: {
          id: "loading-popup-run",
          name: "Loading popup regression",
          mode: "battery_only",
          status: "failed",
          input_params: { shift_ids: [], mode: "battery_only" },
          prediction_run_ids: [],
          results: { status: "failed" },
        },
      });
      return;
    }
    await route.fulfill({
      status: 404,
      json: { detail: "Unexpected test request" },
    });
  });

  await page.goto("./");
  await page.evaluate(async () => {
    const template = await fetch(
      "/elettra/src/pages/Simulation/Runs/simulation-results.html",
    ).then((response) => response.text());
    document.body.innerHTML = template;
    const { initializeSimulationResults } = await import(
      "/elettra/src/pages/Simulation/Runs/simulation-results.js"
    );
    window.__cleanupLoadingPopupTest = initializeSimulationResults(document, {
      runId: "loading-popup-run",
    });
  });

  const panel = page.locator('[data-role="efficiency-table"]');
  const popup = panel.getByRole("status");
  await expect(panel).toHaveAttribute("aria-busy", "true");
  await expect(panel).toHaveClass(/efficiency-panel--loading/);
  await expect(popup.getByRole("heading", { name: "Loading data" })).toBeVisible();
  await expect(popup.locator("p")).toHaveText("Loading in progress…");
  await expect(popup.locator(".efficiency-loading-popup__spinner")).toBeVisible();
  await expect(popup.getByRole("button")).toHaveCount(0);
  await expect(popup).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(popup).toHaveCSS("border-radius", "10px");
  await expect(popup).toHaveCSS("box-shadow", /^(?!none$).+/);

  releaseOptimizationRun();
  await expect(panel).toHaveAttribute("aria-busy", "false");
  await expect(popup).toHaveCount(0);
  await expect(panel).not.toHaveClass(/efficiency-panel--loading/);

  await page.evaluate(() => window.__cleanupLoadingPopupTest?.());
});

test("feasibility results render every supported heating type", async ({ page }) => {
  await page.route("**/api/v1/simulation/prediction-default", (route) => route.fulfill({
    json: { prediction_stack: "vecto-g3", model_name: "test-current-model" },
  }));
  await page.goto("./");

  const heatingLabels = await page.evaluate(async () => {
    const template = await fetch(
      "/elettra/src/pages/Simulation/Runs/simulation-results.html",
    ).then((response) => response.text());
    const { initializeSimulationResults } = await import(
      "/elettra/src/pages/Simulation/Runs/simulation-results.js"
    );
    const results = {};

    for (const heatingType of ["default", "diesel", "electric"]) {
      document.body.innerHTML = template;
      const cleanup = initializeSimulationResults(document, { heatingType });
      const fields = [...document.querySelectorAll("[data-role='general-info'] .sim-data-field")];
      const heatingField = fields.find(
        (field) =>
          field.querySelector(".sim-data-field-label")?.textContent.trim() ===
          "Auxiliary heating type",
      );
      results[heatingType] = heatingField
        ?.querySelector(".sim-data-field-value")
        ?.textContent.trim();
      cleanup?.();
    }

    return results;
  });

  expect(heatingLabels).toEqual({
    default: "Heat pump",
    diesel: "Diesel",
    electric: "Electric",
  });
});

test("loaded feasibility results use mean for the decision and keep quantiles in energy adequacy", async ({
  page,
}) => {
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;

    if (path.endsWith("/api/v1/simulation/optimization-runs/test-run")) {
      await route.fulfill({
        json: {
          id: "test-run",
          name: "Heating regression",
          mode: "battery_only",
          status: "completed",
          input_params: {
            shift_ids: ["test-shift"],
            mode: "battery_only",
            min_soc: 0.2,
            max_soc: 0.9,
            state_of_health: 1,
            quantile_consumption: "mean",
          },
          prediction_run_ids: ["test-prediction"],
          results: {
            solver_status: "optimal",
            electrification_feasible: true,
            electrification_summary: {
              status: "feasible",
              num_buses: 1,
              num_infeasible_buses: 0,
              infeasible_buses: [],
            },
            battery_results: {
              "test-shift": {
                shift_id: "test-shift",
                optimized_packs: 12,
                max_physical_packs: 16,
                optimized_kwh: 600,
                max_physical_kwh: 800,
                physical_feasible: true,
                feasibility_status: "feasible",
              },
            },
            per_bus_summary: [{
              shift_id: "test-shift",
              min_soc_kwh: 120,
              max_soc_kwh: 540,
              total_charged_kwh: 0,
              num_charging_sessions: 0,
              charging_sessions: [],
            }],
          },
        },
      });
      return;
    }

    if (path.endsWith("/api/v1/simulation/prediction-runs/test-prediction")) {
      await route.fulfill({
        json: {
          id: "test-prediction",
          status: "completed",
          shift_id: "test-shift",
          external_temp_celsius: -5,
          auxiliary_heating_type: "diesel",
          occupancy_percent: 100,
          contextual_parameters: {
            num_battery_packs: 12,
            battery_capacity_kwh: 600,
            total_weight_kg: 19800,
          },
          summary: {
            total_distance_km: 200,
            total_consumption_kwh: 411.6,
            consumption_per_km_kwh: 2.058,
            total_drivetrain_kwh: 300,
            total_auxiliary_kwh: 111.6,
            quantiles: { q05: 258.1, q50: 424.1, q95: 538.7 },
            consumption_per_km_kwh_quantiles: {
              q05: 1.2905,
              q50: 2.1205,
              q95: 2.6935,
            },
            drivetrain_quantiles: { q05: 185, q50: 310, q95: 400 },
          },
        },
      });
      return;
    }

    if (path.endsWith("/api/v1/user/shifts/test-shift/info")) {
      await route.fulfill({
        json: {
          id: "test-shift",
          name: "Test shift",
          structure: [],
        },
      });
      return;
    }

    if (path.endsWith("/api/v1/user/shifts/test-shift/yearly-distance")) {
      await route.fulfill({
        json: { daily_distance_km: 200, yearly_distance_km: 73_000 },
      });
      return;
    }

    if (path.endsWith("/api/v1/economic/defaults")) {
      await route.fulfill({ json: {} });
      return;
    }

    await route.fulfill({ status: 404, json: { detail: "Unexpected test request" } });
  });

  await page.goto("./");
  await page.evaluate(async () => {
    const template = await fetch(
      "/elettra/src/pages/Simulation/Runs/simulation-results.html",
    ).then((response) => response.text());
    document.body.innerHTML = template;
    const { initializeSimulationResults } = await import(
      "/elettra/src/pages/Simulation/Runs/simulation-results.js"
    );
    window.__cleanupSimulationResults = initializeSimulationResults(document, {
      runId: "test-run",
    });
  });

  await page
    .locator('[data-action="select-result-scope"][data-shift-id="test-shift"]')
    .click();

  const energyAdequacy = page.locator(
    '[data-role="feasibility-shift-energy-adequacy"]',
  );
  await expect(energyAdequacy.locator(".efficiency-sensitivity-card__chips")).toContainText(
    "Heating type: Diesel",
  );
  await expect(energyAdequacy).toHaveAttribute("data-feasibility", "feasible");
  await expect(energyAdequacy).toContainText("Vehicle block energy adequacy");
  await expect(page.locator('[data-role="feasibility-shift-sensitivity"]')).toHaveCount(0);
  const adequacyGrid = energyAdequacy.locator(".efficiency-adequacy-grid");
  await expect(adequacyGrid).toContainText(
    "Q05 demand",
  );
  await expect(adequacyGrid).toContainText(
    "Mean demand — decision basis",
  );
  await expect(adequacyGrid).toContainText(
    "Q50 demand",
  );
  await expect(adequacyGrid).toContainText(
    "Q95 demand",
  );
  await expect(adequacyGrid).toContainText(
    "Operational energy margin — mean basis",
  );
  await expect(adequacyGrid).toContainText("8.4 kWh (2.0%)");
  await expect(adequacyGrid.locator('[data-role="battery-adequacy-q50"]')).toContainText(
    "above available operational energy",
  );

  const adequacyText = await adequacyGrid.innerText();
  expect(adequacyText.indexOf("Q05 demand")).toBeLessThan(
    adequacyText.indexOf("Mean demand — decision basis"),
  );
  expect(adequacyText.indexOf("Mean demand — decision basis")).toBeLessThan(
    adequacyText.indexOf("Q50 demand"),
  );
  expect(adequacyText.indexOf("Q50 demand")).toBeLessThan(
    adequacyText.indexOf("Q95 demand"),
  );

  const efficiencyTable = page.locator("[data-role='efficiency-table']");
  const consumption = page.locator('[data-role="feasibility-shift-predicted-consumption"] strong');
  await expect(consumption).toHaveText('412');
  await page.locator('details.feasibility-more-information > summary').click();
  const sizingEffect = page.locator('[data-role="feasibility-sizing-effect"]');
  await expect(sizingEffect).toBeVisible();
  await expect(sizingEffect.locator('[data-sizing-configuration="selected"]')).toContainText('12');
  await expect(sizingEffect.locator('[data-role="sizing-effect-decision-basis"]')).toContainText('Mean');
  await expect(sizingEffect.locator('[data-role="sizing-effect-decision-consumption"]')).toHaveText('411.6');
  await expect(sizingEffect.locator('[data-role="sizing-effect-decision-specific"]')).toHaveText('2.058');
  await expect(sizingEffect.locator('[data-role="sizing-effect-decision-drivetrain"]')).toHaveText('300.0');
  await expect(sizingEffect.locator('[data-role="sizing-effect-decision-auxiliary"]')).toHaveText('111.6');
  await expect(adequacyGrid.locator('[data-role="battery-adequacy-q50"]')).toContainText('424.1');
  await expect(adequacyGrid.locator('[data-role="battery-adequacy-q95"]')).toContainText('538.7');
  await expect(efficiencyTable).not.toContainText(
    "Feasible — Q50-based demand scenario",
  );
  await expect(efficiencyTable).not.toContainText(
    "HEATING_LABELS is not defined",
  );

  await page.evaluate(() => window.__cleanupSimulationResults?.());
});
