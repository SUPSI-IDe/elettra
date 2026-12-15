import { installIdentityAgencyFixture } from "../../test-support/identity-agency-fixture.js";
import { test, expect } from '@playwright/test';

test('annual exports preserve the unrounded SOC window and recorded SOH assumptions', async ({ page }) => {
  await fixture(page);
  await page.goto('./');
  const header = await page.evaluate(async () => {
    const { buildExportPayload } = await import('/elettra/src/pages/Simulation/YearlyAnalysis/yearly-analysis-results.js');
    const assumptions = { state_of_health: .7, battery_soc_policy: 'constant_initial_usable',
      min_soc: .9-.5/.7, max_soc: .9, session_connection_minutes: 1, layover_reduction_minutes: 2 };
    return buildExportPayload({ config: { min_soc: assumptions.min_soc, max_soc: .9,
      operating_assumptions: assumptions } }, {}, {}, {}, {}, 'soh-export').header;
  });
  expect(header.socRange.min).toBe(.9-.5/.7);
  expect(header.operatingAssumptions).toMatchObject({ state_of_health: .7,
    battery_soc_policy: 'constant_initial_usable', session_connection_minutes: 1, layover_reduction_minutes: 2 });
});

const model = { id: 'model', user_id: 'user', name: '500 kWh bus', specs: {
  min_battery_packs: 10, max_battery_packs: 10, battery_pack_size_kwh: 50,
  battery_pack_cost_chf: 6000,
} };
const gtfsDataset = { gtfs_year: 2026, gtfs_file_date: '2026-10-01',
  valid_from: '2026-01-01', valid_to: '2026-12-31' };
const shift = { id: 'shift', name: 'Battery policy block', bus_id: 'bus', structure: [],
  gtfs_datasets: [gtfsDataset], compatible_weekdays: ['monday'] };
const prediction = { id: 'prediction', shift_id: 'shift', bus_model_id: 'model', status: 'completed',
  model_name: 'saved-model', prediction_stack: 'vecto-g2', external_temp_celsius: -5,
  occupancy_percent: 100, auxiliary_heating_type: 'default',
  contextual_parameters: { num_battery_packs: 10, quantiles: [0.05, 0.25, 0.5, 0.95] },
};

async function fixture(page, { input = {}, result = false, hvacUnavailable = false, gtfsUnavailable = false } = {}) {
  const submissions = [];
  const saved = { id: 'saved', name: 'Battery policy evaluation', status: 'completed', mode: 'battery_only',
    bus_model_id: 'model', created_at: '2026-01-01T12:00:00Z', prediction_run_ids: ['prediction'],
    input_params: { mode: 'battery_only', shift_ids: ['shift'], bus_model_id: 'model',
      prediction_run_ids: ['prediction'], min_soc: 0.4, max_soc: 0.9,
      gtfs_provenance: { version: 1, shifts: { shift: [gtfsDataset] } }, ...input },
    results: { solver_status: 'optimal', electrification_feasible: true,
      electrification_summary: { status: 'feasible', num_buses: 1, num_infeasible_buses: 0, infeasible_buses: [] },
      battery_results: { shift: { shift_id: 'shift', optimized_packs: 10, max_physical_packs: 10,
        optimized_kwh: 500, max_physical_kwh: 500, selected_nominal_kwh: 500,
        physical_feasible: true, feasibility_status: 'feasible' } },
      per_bus_summary: [{ shift_id: 'shift', total_charged_kwh: 0, num_charging_sessions: 0, charging_sessions: [] }],
    },
  };
  await page.addInitScript(() => {
    localStorage.setItem('access_token', 'local-browser-test');
    localStorage.setItem('elettra_lang', 'en');
  });
  await page.route('**/auth/me', route => route.fulfill({ json: { role: "analyst", company_id: "test-agency", id: 'user', email: 'local@example.invalid' } }));
  // Every API request, including writes, is fulfilled locally. Nothing reaches staging.
  await page.route('**/api/v1/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    let data = [];
    if (path.endsWith('/version')) data = { version: 'test' };
    else if (path.endsWith('/bus-models/')) data = [model];
    else if (path.endsWith('/bus-models/model')) data = model;
    else if (path.endsWith('/buses/')) data = [{ id: 'bus', user_id: 'user', bus_model_id: 'model' }];
    else if (path.endsWith('/shifts/')) data = [{ ...shift, ...(gtfsUnavailable ? { gtfs_datasets: undefined } : {}) }];
    else if (path.includes('/shifts/')) data = { ...shift, ...(gtfsUnavailable ? { gtfs_datasets: undefined } : {}) };
    else if (path.endsWith('/prediction-runs/') && request.method() === 'POST') data = { prediction_run_ids: ['prediction'] };
    else if (path.endsWith('/prediction-runs/')) data = [prediction];
    else if (path.includes('/prediction-runs/')) data = prediction;
    else if (path.endsWith('/optimization-runs/') && request.method() === 'POST') {
      submissions.push(request.postDataJSON());
      data = { optimization_run_id: 'pending', basis_run_ids: { mean: 'pending', aggregate_q95: 'pending-q95' } };
    } else if (path.endsWith('/optimization-runs/')) data = [saved];
    else if (path.endsWith('/optimization-runs/saved/auxiliary-assumptions')) data = hvacUnavailable ? { runs: [] } : {
      schema_version: '1', runs: [{ run_id: 'prediction', temperature_c: -5,
        assumptions: { policy_id: 'feasibility-temperature-ghi-v1', solar_used: true,
          ghi_reference_wm2: 50 },
        components: { total_hvac_electrical_kwh: 5 } }],
    };
    else if (path.endsWith('/optimization-runs/saved')) data = saved;
    else if (path.includes('/optimization-runs/pending')) data = { id: 'pending', status: 'pending' };
    else if (path.endsWith('/economic/defaults')) data = {};
    return route.fulfill({ json: data });
  });
  if (result) {
    await page.goto('./');
    await page.evaluate(async () => {
      const template = await fetch('/elettra/src/pages/Simulation/Runs/simulation-results.html').then(r => r.text());
      document.body.innerHTML = template;
      const { initializeSimulationResults } = await import('/elettra/src/pages/Simulation/Runs/simulation-results.js');
      window.__cleanupBatteryPolicy = initializeSimulationResults(document, { runId: 'saved' });
    });
  }
  return { submissions, saved };
}

async function openNew(page) {
  await page.goto('./#add-simulation');
  await page.locator('#simulation-service-weekday').selectOption('monday');
  await page.locator('#simulation-name').fill('Battery policy browser regression');
  await page.getByRole('checkbox', { name: 'Select vehicle block', exact: true }).check();
  await page.locator('#var-optimization-mode').selectOption('battery_only');
}

async function submit(page) {
  await page.getByRole('button', { name: 'Start evaluation', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start evaluation', exact: true }).click();
}

test('simple capacity form previews both references, limits and warning boundary', async ({ page }) => {
  const { submissions } = await fixture(page);
  await openNew(page);
  for (const [id, value] of Object.entries({ 'state-of-health': '70', 'battery-policy': 'residual_soc',
    'usable-capacity': '50', 'max-residual-usage': '85',
    'session-connection-minutes': '1', 'layover-reduction-minutes': '0' })) {
    await expect(page.locator(`#var-${id}`)).toHaveValue(value);
  }
  await expect(page.locator('#var-min-soc, #var-max-soc, #var-allowed-min-soc, #var-allowed-max-soc')).toHaveCount(0);
  await expect(page.locator('#var-max-residual-usage')).toBeHidden();
  await expect(page.locator('#var-session-connection-minutes')).toBeHidden();
  await expect(page.locator('#var-layover-reduction-minutes')).toBeHidden();
  const preview = page.locator('[data-role="battery-preview"]');
  const details = page.locator('[data-role="battery-effective-info"]');
  const warning = page.locator('[data-role="battery-low-warning"]');
  const error = page.locator('[data-role="battery-policy-error"]');
  await expect(preview).toContainText('175 kWh');
  await expect(details).toBeHidden();
  await page.locator('#var-battery-policy').selectOption('constant_initial_usable');
  await expect(page.locator('#var-max-residual-usage')).toBeVisible();
  await expect(preview).toContainText('250 kWh');
  await expect(warning).toBeVisible();
  await page.locator('button[aria-describedby="battery-preview-help"]').click();
  await expect(details).toBeVisible();
  await expect(details).toContainText('18.57–90%');
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await page.locator('#var-state-of-health').fill('60');
  await expect(preview).toContainText('250 kWh');
  await expect(details).toContainText('10–93.33%');
  await page.locator('#var-state-of-health').fill('58');
  await expect(error).toBeVisible();
  await expect(error).toHaveText('At 58% SOH, using 50% of initial capacity requires 86.21% of residual capacity, above the 85% limit. With these settings, you can use at most 49.3% of initial capacity.');
  expect(await page.locator('#var-usable-capacity').evaluate(input => input.validationMessage)).toBe(await error.textContent());
  await page.getByRole('button', { name: 'Start evaluation', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  expect(submissions).toHaveLength(0);
  await page.locator('#var-max-residual-usage').fill('90');
  await expect(error).toBeHidden();
  await expect(preview).toContainText('250 kWh');
  await page.locator('#var-battery-policy').selectOption('residual_soc');
  await page.locator('#var-usable-capacity').fill('70');
  await expect(warning).toBeHidden();
  await page.locator('#var-usable-capacity').fill('70.001');
  await expect(warning).toBeVisible();
});

test('submission derives API SOC bounds from capacity, preserving timing and energy', async ({ page }) => {
  const { submissions } = await fixture(page);
  await openNew(page);
  await page.locator('#var-battery-policy').selectOption('constant_initial_usable');
  await page.locator('[data-role="charging-time-options"] summary').click();
  for (const [id, value] of Object.entries({ 'state-of-health': '60', 'usable-capacity': '50',
    'max-residual-usage': '85', 'session-connection-minutes': '3', 'layover-reduction-minutes': '4' })) {
    await page.locator(`#var-${id}`).fill(value);
  }
  await submit(page);
  await expect.poll(() => submissions.length).toBe(1);
  expect(submissions[0]).toMatchObject({ battery_soc_policy: 'constant_initial_usable', state_of_health: 0.6,
    min_soc: 0.4, max_soc: 0.9, allowed_max_soc: 0.95,
    session_connection_minutes: 3, layover_reduction_minutes: 4 });
  expect(submissions[0].allowed_min_soc).toBeCloseTo(.1, 12);
  expect(submissions[0].max_soc-submissions[0].min_soc).toBeCloseTo(.5, 12);
});

for (const language of ['en', 'it', 'de', 'fr']) {
  test(`capacity error explains the numeric limit and correction in ${language}`, async ({ page }) => {
    await fixture(page);
    await page.goto('./');
    await page.evaluate(language => localStorage.setItem('elettra_lang', language), language);
    await page.goto('./#add-simulation');
    await page.locator('#var-battery-policy').selectOption('constant_initial_usable');
    await page.locator('#var-state-of-health').fill('58');
    const error = page.locator('[data-role="battery-policy-error"]');
    const decimal = language === 'en' ? '.' : ',';
    const initial = { en: 'initial capacity', it: 'capacità iniziale', de: 'Anfangskapazität', fr: 'capacité initiale' }[language];
    await expect(error).toContainText(initial);
    for (const number of ['58%', '50%', `86${decimal}21%`, '85%', `49${decimal}3%`]) await expect(error).toContainText(number);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.locator('#var-max-residual-usage').fill('80');
    await expect(error).toContainText(`46${decimal}4%`);
    await page.locator('#var-usable-capacity').fill('46.4');
    await expect(error).toBeHidden();
    await page.locator('#var-usable-capacity').fill('46.40001');
    await expect(error).toContainText(`80${decimal}00002%`);
    await page.locator('#var-state-of-health').fill('0');
    await expect(error).toBeVisible();
    await expect(error).not.toContainText(/NaN|Infinity|46[.,]4/);
    await page.locator('#var-state-of-health').fill('');
    await expect(error).not.toContainText(/NaN|Infinity/);
    await page.locator('#var-state-of-health').fill('70');
    await expect(error).toBeHidden();
    await page.locator('#var-max-residual-usage').fill('85');
    await page.locator('#var-usable-capacity').fill('50');
    await page.locator('#var-state-of-health').fill('58.7');
    await expect(error).toContainText(`49${decimal}895%`);
    await page.locator('#var-usable-capacity').fill('49.895');
    await expect(error).toBeHidden();
  });

  test(`battery fields and timing align with accessible help in ${language}`, async ({ page, isMobile }) => {
    await fixture(page);
    await page.goto('./');
    await page.evaluate(language => localStorage.setItem('elettra_lang', language), language);
    await page.goto('./#add-simulation');
    await page.locator('#var-battery-policy').selectOption('constant_initial_usable');
    const panel = page.locator('[data-role="battery-policy-fields"]');
    await panel.scrollIntoViewIfNeeded();
    const rectangles = await page.locator('#var-state-of-health, #var-usable-capacity, #var-battery-policy').evaluateAll(xs => xs.map(x => ({y:x.getBoundingClientRect().y,height:x.getBoundingClientRect().height})));
    expect(new Set(rectangles.map(r => r.height)).size).toBe(1);
    if (!isMobile) expect(Math.max(...rectangles.map(r=>r.y))-Math.min(...rectangles.map(r=>r.y))).toBeLessThan(1);
    await page.locator('[data-role="charging-time-options"] summary').click();
    const times = await page.locator('.charging-time-fields input').evaluateAll(xs=>xs.map(x=>({y:x.getBoundingClientRect().y,height:x.getBoundingClientRect().height})));
    expect(times[0].height).toBe(times[1].height);
    if (!isMobile) expect(Math.abs(times[0].y-times[1].y)).toBeLessThan(1);
    const help = page.locator('button[aria-describedby="var-usable-capacity-help"]');
    await help.focus();
    await expect(page.locator('#var-usable-capacity-help')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#var-usable-capacity-help')).toBeHidden();
    await help.blur();
    await help.click();
    await expect(page.locator('#var-usable-capacity-help')).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    const box = await page.locator('#var-usable-capacity-help').boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x+box.width).toBeLessThanOrEqual(page.viewportSize().width);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y+box.height).toBeLessThanOrEqual(page.viewportSize().height);
  });
}

test('duplicating a historical evaluation preserves SOH 100% and explicit zero timing', async ({ page }) => {
  const { submissions } = await fixture(page, { input: { min_soc: .2, max_soc: .85, state_of_health: 1, session_connection_minutes: 0,
    layover_reduction_minutes: 0 } });
  await page.goto('./#simulation-runs');
  await page.locator('[data-row-action="duplicate"]').click();
  await expect(page.locator('#simulation-name')).toHaveValue(/_copy$/);
  await expect(page.locator('#var-state-of-health')).toHaveValue('100');
  await expect(page.locator('#var-battery-policy')).toHaveValue('residual_soc');
  await expect(page.locator('#var-session-connection-minutes')).toBeVisible();
  await expect(page.locator('#var-session-connection-minutes')).toHaveValue('0');
  await expect(page.locator('#var-layover-reduction-minutes')).toHaveValue('0');
  await submit(page);
  await expect.poll(() => submissions.length).toBe(1);
  expect(submissions[0]).toMatchObject({ state_of_health: 1, battery_soc_policy: 'residual_soc',
    min_soc: .2, max_soc: .85, session_connection_minutes: 0, layover_reduction_minutes: 0 });
});

for (const policy of ['residual_soc', 'constant_initial_usable']) {
  test(`${policy} results show residual and usable energy without consumption analysis`, async ({ page }) => {
    const { saved } = await fixture(page, { result: true, input: { state_of_health: 0.7, battery_soc_policy: policy,
      allowed_min_soc: 0.1, allowed_max_soc: 0.95, session_connection_minutes: 1, layover_reduction_minutes: 0 } });
    expect(saved.results.consumption_analysis).toBeUndefined();
    const assumptions = page.locator('[data-role="battery-assumptions"]');
    await expect(assumptions).toBeVisible();
    await expect(assumptions).not.toHaveAttribute('open', '');
    await expect(assumptions.locator('[data-role="result-soh"]')).toHaveText('70%');
    const capacity = assumptions.locator('[data-role="battery-capacity-summary"]');
    await expect(capacity).toBeHidden();
    await assumptions.locator(':scope > summary').click();
    await expect(assumptions).toHaveAttribute('open', '');
    await expect(capacity).toBeVisible();
    await expect(capacity).toContainText('Initial capacity: 500 kWh');
    await expect(capacity).toContainText('Residual capacity: 350 kWh');
    await expect(capacity).toContainText(`Usable energy: ${policy === 'residual_soc' ? 175 : 250} kWh`);
    await expect(capacity.locator(':scope > p')).toHaveCount(3);
    await expect(capacity.locator('strong')).toHaveCount(0);
    const capacityLines = await capacity.locator(':scope > p').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().y));
    expect(new Set(capacityLines).size).toBe(3);
    await expect(assumptions.locator('[data-role="effective-soc-window"]')).toHaveText(policy === 'residual_soc' ? '40%–90%' : '18.57%–90%');
    await expect(assumptions.locator('.battery-assumptions__body > p strong')).toHaveCount(0);
    await expect(assumptions.locator('details > summary strong')).toHaveText('Operating Conditions');
    await expect(assumptions.locator('[data-role="battery-limits-help"]')).toContainText('minimum SOC decreases first');
    await expect(assumptions.locator('[data-role="battery-connection-help"], [data-role="battery-layover-help"]')).toHaveCount(0);
    if (policy === 'constant_initial_usable') await expect(assumptions.locator('[data-role="result-low-soc-warning"]')).toBeVisible();
    else await expect(assumptions.locator('[data-role="result-low-soc-warning"]')).toHaveCount(0);
    if (policy === 'residual_soc') {
      const informationBar = page.locator('[data-role="results-information-bar"]');
      const toggles = informationBar.locator('.results-information-toggle');
      await expect(toggles).toHaveCount(4);
      await expect(toggles.nth(0)).toContainText('SOH');
      await expect(toggles.nth(1)).toContainText('Technical times');
      await expect(toggles.nth(2)).toHaveText('HVAC assumptions');
      await expect(toggles.nth(3)).not.toContainText('Details');
      const titleFontSizes = await informationBar.locator('.battery-assumptions__title, .technical-times-assumptions__title, .hvac-assumptions__title, .gtfs-disclosure__label').evaluateAll(elements => elements.map(element => getComputedStyle(element).fontSize));
      expect(titleFontSizes).toEqual(Array(4).fill('16px'));
      const rectangles = await toggles.evaluateAll(elements => elements.map(element => {
        const { y, height, width } = element.getBoundingClientRect();
        return { y, height, width };
      }));
      if (page.viewportSize().width <= 700) {
        expect(Math.abs(rectangles[0].y - rectangles[1].y)).toBeLessThan(1);
        expect(Math.abs(rectangles[2].y - rectangles[3].y)).toBeLessThan(1);
        expect(rectangles[2].y).toBeGreaterThan(rectangles[0].y + rectangles[0].height);
      } else {
        expect(Math.max(...rectangles.map(({ y }) => y)) - Math.min(...rectangles.map(({ y }) => y))).toBeLessThan(1);
      }
      expect(Math.abs(rectangles[0].height - rectangles[1].height)).toBeLessThan(1);
      expect(Math.abs(rectangles[2].height - rectangles[3].height)).toBeLessThan(1);
      expect(Math.max(...rectangles.map(({ width }) => width)) - Math.min(...rectangles.map(({ width }) => width))).toBeLessThan(1);

      const contentStyles = [await capacity.evaluate(element => {
        const style = getComputedStyle(element);
        return { color: style.color, fontSize: style.fontSize };
      })];
      const technicalTimes = informationBar.locator('[data-role="technical-times-assumptions"]');
      await technicalTimes.locator(':scope > summary').click();
      await expect(technicalTimes).toHaveAttribute('open', '');
      const panelBounds = await technicalTimes.locator('.results-information-content').boundingBox();
      const barBounds = await informationBar.boundingBox();
      expect(Math.abs(panelBounds.width - barBounds.width)).toBeLessThan(1);
      expect(panelBounds.y).toBeGreaterThanOrEqual(Math.max(...rectangles.map(rect => rect.y + rect.height)));
      await expect(assumptions).not.toHaveAttribute('open', '');
      await expect(technicalTimes.locator('[data-role="technical-times-operating-conditions"] strong')).toHaveText('Operating Conditions');
      await expect(technicalTimes.locator('[data-role="battery-connection-help"]')).toContainText('Combined time for connecting and disconnecting');
      await expect(technicalTimes.locator('[data-role="battery-layover-help"]')).toContainText('Conservative, deterministic delay allowance');
      await expect(technicalTimes.locator('[data-role="battery-limits-help"]')).toHaveCount(0);
      contentStyles.push(await technicalTimes.locator('.technical-times-assumptions__body > p').first().evaluate(element => {
        const style = getComputedStyle(element);
        return { color: style.color, fontSize: style.fontSize };
      }));
      const hvac = informationBar.locator('.hvac-assumptions');
      await hvac.locator(':scope > summary').click();
      await expect(hvac).toHaveAttribute('open', '');
      await expect(technicalTimes).not.toHaveAttribute('open', '');
      contentStyles.push(await hvac.locator('.hvac-assumptions__body > p').first().evaluate(element => {
        const style = getComputedStyle(element);
        return { color: style.color, fontSize: style.fontSize };
      }));
      const gtfs = informationBar.locator('.gtfs-disclosure');
      await expect(gtfs).not.toContainText('Recorded when the analysis was created');
      await gtfs.locator(':scope > summary').click();
      await expect(gtfs).toHaveAttribute('open', '');
      await expect(hvac).not.toHaveAttribute('open', '');
      contentStyles.push(await gtfs.locator('.gtfs-metadata > span').first().evaluate(element => {
        const style = getComputedStyle(element);
        return { color: style.color, fontSize: style.fontSize };
      }));
      expect(contentStyles).toEqual(Array(4).fill({ color: 'rgb(28, 28, 28)', fontSize: '14px' }));
    }
  });
}

test('missing HVAC and GTFS remain inside readable information cards', async ({ page }) => {
  await fixture(page, { result: true, hvacUnavailable: true,
    gtfsUnavailable: true,
    input: { gtfs_provenance: { version: 1, shifts: { shift: null } } } });
  const bar = page.locator('[data-role="results-information-bar"]');
  const hvac = bar.locator('.hvac-assumptions');
  await expect(hvac.locator('summary')).toContainText('HVAC assumptions are unavailable.');
  await expect(bar.locator('.gtfs-disclosure > summary')).toContainText('GTFS information unavailable');
  await expect(bar.locator('.results-information-toggle')).toHaveCount(4);
  for (const card of await bar.locator('.results-information-toggle').all()) {
    const bounds = await card.boundingBox();
    expect(bounds.width).toBeGreaterThan(140);
    expect(bounds.height).toBeLessThan(180);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.viewportSize().width);
  }
  await hvac.locator('summary').click();
  await expect(hvac.locator('.results-information-content')).toBeVisible();
});


test('optional timing defaults are submitted while collapsed and invalid edits reopen the section', async ({page}) => {
  const {submissions} = await fixture(page);
  await openNew(page);
  const options = page.locator('[data-role="charging-time-options"]');
  await expect(options).not.toHaveAttribute('open', '');
  await options.locator('summary').click();
  await page.locator('#var-session-connection-minutes').fill('-1');
  await options.locator('summary').click();
  await page.getByRole('button', {name:'Start evaluation',exact:true}).click();
  await expect(page.locator('#var-session-connection-minutes')).toBeVisible();
  await expect(page.locator('#evaluation-field-problem')).toBeVisible();
  expect(submissions).toHaveLength(0);
  await page.locator('#var-session-connection-minutes').fill('1');
  await options.locator('summary').click();
  await submit(page);
  await expect.poll(()=>submissions.length).toBe(1);
  expect(submissions[0]).toMatchObject({session_connection_minutes:1,layover_reduction_minutes:0});
});

installIdentityAgencyFixture(test);

test('language changes preserve a configured feasibility evaluation', async ({page}) => {
  await fixture(page);
  await openNew(page);
  await page.locator('#var-state-of-health').fill('68');
  const checkbox = page.locator('[data-id="shift"] input[type=checkbox]');
  await expect(checkbox).toBeChecked();
  const reads = [];
  page.on('request', request => {
    if (request.url().includes('/api/v1/')) reads.push(request.url());
  });
  await page.locator('.language-select').selectOption('it');
  await expect(page.locator('html')).toHaveAttribute('lang', 'it');
  await expect(page.locator('#simulation-name')).toHaveValue('Battery policy browser regression');
  await expect(page.locator('#var-state-of-health')).toHaveValue('68');
  await expect(page.locator('#var-optimization-mode')).toHaveValue('battery_only');
  await expect(checkbox).toBeChecked();
  await expect(checkbox).not.toHaveAttribute('aria-label', 'Select vehicle block');
  expect(reads).toEqual([]);
});
