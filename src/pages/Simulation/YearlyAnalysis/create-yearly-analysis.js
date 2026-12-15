import { loadCurrentPredictionModel, loadSavedSizingModelEvidence } from "../shared/saved-prediction-model.js";
import { summarizePredictionModels } from "../../../utils/prediction-model-provenance.js";
import "../evaluation-dialogs.css";
import "./create-yearly-analysis.css";
import { createYearlyDialogs } from "./yearly-dialogs";
import { t, I18N_CHANGE_EVENT } from "../../../i18n";
import { setLocalizedText } from "../../../i18n/localized-text.js";
import { fetchAllBusModels, fetchBusModelById } from "../../../api";
import {
  createYearlyPredictionRuns,
  fetchAllOptimizationRuns,
  fetchOptimizationRun,
  fetchPredictionRun,
  fetchPvgisTmy,
  fetchWeatherTemperatureClusters,
  fetchYearlyWeatherReference,
  createWeatherTemperatureClusters,
  createYearlyAnalysis,
  updateYearlyAnalysis,
} from "../../../api/simulation";
import { fetchShiftById } from "../../../api/shifts";
import { isAuthenticated, resolveUserId } from "../../../api/session";
import { triggerPartialLoad } from "../../../events";
import { textContent, resolveBusModelDisplayName } from "../../../ui-helpers";
import {
  DEFAULT_PREDICTION_QUANTILES,
} from "../../../config/simulation-defaults";
import {
  MODE_LABELS,
  MODE_LABEL_KEYS,
} from "./yearly-analysis-store";
import { extractShiftDistanceKm } from "../../../utils/shift-distance";
import { resolveFeasibilityDemandBasis } from "../../../utils/feasibility-demand-basis.js";
import { evaluationStatus } from "../../../utils/paired-feasibility.js";
import { getOptimizationRunDisplayName } from "../../../utils/optimization-run";
import {
  buildFixedYearlyConfiguration,
  buildYearlyPredictionGroups,
  buildYearlyAnalysisResults,
  buildYearlyScenarioOutcome,
  normalizeYearlyScenarios,
} from "../../../utils/yearly-analysis-model";

const text = (v) => (v === null || v === undefined ? "" : String(v));

const modeLabel = (mode) => {
  const key = MODE_LABEL_KEYS[mode];
  return key ? t(key) : MODE_LABELS[mode] ?? mode ?? "—";
};

const toFiniteNumber = (v) => {
  if (v === "" || (typeof v === "string" && v.trim() === "")) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const formatScenarioValue = (value, decimals = 1) => {
  const numeric = toFiniteNumber(value);
  return numeric != null ? numeric.toFixed(decimals) : "—";
};

const temperatureToColor = (temperature, minTemperature, maxTemperature) => {
  const value = toFiniteNumber(temperature);
  if (value == null) return "hsl(220 78% 55%)";

  const min = toFiniteNumber(minTemperature);
  const max = toFiniteNumber(maxTemperature);
  const ratio = min != null && max != null && max > min ? (value - min) / (max - min) : 0.5;
  const clamped = Math.max(0, Math.min(1, ratio));
  const hue = 220 - (220 * clamped);
  return `hsl(${hue} 78% 55%)`;
};

// ── Extract info from an optimization run ────────────────────────────

const resolveElectrificationFeasible = (run = {}) => {
  if (run?.results?.integrity_audit?.yearly_eligible !== true) return false;
  const d = run?.results?.electrification_feasible;
  if (d === true) return true;
  if (d === false) return false;
  const s = run?.results?.electrification_summary;
  if (s?.status === "feasible") return true;
  if (s?.status === "infeasible") return false;
  return null;
};

const resolveOptimizedPacks = (batteryResults = {}) => {
  const values = Object.values(batteryResults ?? {})
    .map((r) => toFiniteNumber(r?.optimized_packs))
    .filter((v) => v != null);
  return values.length ? Math.max(...values) : null;
};

const resolveShiftIds = (run = {}) => {
  const ids =
    run?.input_params?.shift_ids ??
    run?.shift_ids ??
    [];
  return (Array.isArray(ids) ? ids : []).map((id) => text(id)).filter(Boolean);
};

const resolveBusModelId = (run = {}) =>
  text(
    run?.input_params?.bus_model_id ??
      run?.inputParams?.bus_model_id ??
      run?.bus_model_id ??
      run?.busModelId ??
      ""
  ).trim();

const basisLabelKeys = {
  mean: "yearly_analysis.basis_mean",
  aggregate_q95: "yearly_analysis.basis_q95",
  q50: "simulation.feasibility_basis_q50",
  configured: "simulation.feasibility_basis_configured",
};

const scenarioHelpKeys = {
  mean: "yearly_analysis.basis_mean_help",
  aggregate_q95: "yearly_analysis.basis_q95_help",
};

const sizingIssue = (run) => {
  if (!["completed", "done"].includes(run?.status)) return "yearly_analysis.basis_unavailable";
  if (resolveElectrificationFeasible(run) && resolveOptimizedPacks(run.results?.battery_results) != null) return null;
  const infeasible = run.results?.electrification_feasible === false
    && evaluationStatus({ ...run, basis_summaries: null }).state === "completed";
  return infeasible ? "yearly_analysis.basis_infeasible" : "yearly_analysis.basis_unavailable";
};

const loadDesign = (summary) => summary?.input_params && summary?.results
  ? Promise.resolve(summary)
  : fetchOptimizationRun(summary.id);

// ── Main initializer ─────────────────────────────────────────────────

export const initializeCreateYearlyAnalysis = async (root = document, options = {}) => {
  const section = root.querySelector("section.create-yearly-analysis");
  if (!section) return null;

  const cleanups = [];
  const form = section.querySelector("form");
  const nameInput = section.querySelector("#ya-analysis-name");
  const baseSelect = section.querySelector('[data-role="base-run-select"]');
  const basisSelect = section.querySelector('[data-role="sizing-basis-select"]');
  const scenarioHelp = section.querySelector("#ya-scenario-help");
  const configSummary = section.querySelector('[data-role="config-summary"]');
  const configSummaryBody = section.querySelector(
    '[data-role="config-summary-body"]'
  );
  const scenariosTbody = section.querySelector('[data-role="scenarios-body"]');
  const totalOccEl = section.querySelector('[data-role="total-occurrences"]');
  const occWarning = section.querySelector('[data-role="occurrences-warning"]');
  const occupancySelect = section.querySelector('[data-role="occupancy-select"]');
  const occupancyNote = section.querySelector('[data-role="occupancy-note"]');
  const feedbackEl = section.querySelector('[data-role="feedback"]');
  const dialogs = createYearlyDialogs(section);
  cleanups.push(() => dialogs.dispose());
  const prefill = options.prefill ?? {};
  const copiedScenarios = options.copyWithCurrentModel ? prefill.scenarios : null;
  const submitBtn = form?.querySelector('[type="submit"]');
  let submitting = false;
  submitBtn.disabled = true;
  if (nameInput && prefill.name) nameInput.value = text(prefill.name);

  let evaluations = [];
  let designs = new Map();
  let selectedRun = null;
  const resolvedNames = {};
  let modelsById = {};
  const shiftMap = new Map();
  const runDetailPromises = new Map();
  const modelDetailPromises = new Map();
  let runSelectionVersion = 0;
  let scenarioRows = [];
  let weatherReference = null;
  let weatherRequestVersion = 0;
  const weatherReferenceNote = section.querySelector('[data-role="weather-reference"]');

  const setFeedback = (msg, tone = "error") => {
    if (!feedbackEl) return;
    setLocalizedText(feedbackEl, msg);
    if (msg) { feedbackEl.dataset.tone = tone; feedbackEl.hidden = false; }
    else { feedbackEl.hidden = true; }
  };
  const showProgress = dialogs.showProgress;
  const hideProgress = dialogs.closeProgress;

  const loadModelDetail = async (modelId) => {
    const id = text(modelId).trim();
    if (!id) return null;
    const cached = modelsById[id];
    if (cached?.specs) return cached;
    if (!modelDetailPromises.has(id)) {
      modelDetailPromises.set(
        id,
        fetchBusModelById(id)
          .then((detail) => {
            const merged = { ...(cached ?? {}), ...(detail ?? {}) };
            modelsById[id] = merged;
            return merged;
          })
          .catch((error) => {
            modelDetailPromises.delete(id);
            throw error;
          })
      );
    }
    return modelDetailPromises.get(id);
  };

  const hydrateRunForSelection = async (run) => {
    const id = text(run?.id).trim();
    if (!id) throw new Error(t("yearly_analysis.select_feasibility"));
    if (runDetailPromises.has(id)) return runDetailPromises.get(id);

    const pending = (async () => {
      const shiftIds = resolveShiftIds(run);
      const busModelId = resolveBusModelId(run);
      const predictionIds = run?.input_params?.prediction_run_ids ?? [];
      const firstPredictionId = Array.isArray(predictionIds)
        ? predictionIds[0]
        : null;

      const [busModel, prediction] = await Promise.all([
        loadModelDetail(busModelId),
        firstPredictionId
          ? fetchPredictionRun(firstPredictionId).catch(() => null)
          : Promise.resolve(null),
        ...shiftIds.map(async (shiftId) => {
          if (shiftMap.has(shiftId)) return shiftMap.get(shiftId);
          try {
            const shift = await fetchShiftById(shiftId);
            shiftMap.set(shiftId, shift);
            return shift;
          } catch {
            return null;
          }
        }),
      ]);

      const shiftNamesById = Object.fromEntries(
        shiftIds.map((shiftId) => [
          shiftId,
          text(shiftMap.get(shiftId)?.name ?? "").trim() || shiftId,
        ])
      );
      const shiftNames = shiftIds.map((shiftId) => shiftNamesById[shiftId]);
      const shiftLabel = shiftNames.length
        ? shiftNames.join(", ")
        : shiftIds.map((shiftId) => shiftId.slice(0, 8)).join(", ");
      const modelLabel = busModel
        ? resolveBusModelDisplayName(busModel) || busModelId.slice(0, 8)
        : busModelId.slice(0, 8);
      const modelSpecs =
        typeof busModel?.specs === "string"
          ? JSON.parse(busModel.specs)
          : busModel?.specs;
      const packSizeKwh = toFiniteNumber(modelSpecs?.battery_pack_size_kwh);
      const predParams = prediction
        ? {
            external_temp_celsius: toFiniteNumber(
              prediction.external_temp_celsius
            ),
            occupancy_percent: toFiniteNumber(prediction.occupancy_percent),
            auxiliary_heating_type:
              text(prediction.auxiliary_heating_type).trim() || null,
            model_name: text(prediction.model_name).trim() || null,
            quantiles: prediction?.contextual_parameters?.quantiles ?? null,
          }
        : {};

      resolvedNames[id] = {
        busModelSnapshot: modelSpecs ?? null,
        shiftLabel,
        shiftNames,
        shiftNamesById,
        modelLabel,
        packSizeKwh,
        predParams,
        sizingTemp: predParams.external_temp_celsius ?? null,
      };
      return run;
    })().catch((error) => {
      runDetailPromises.delete(id);
      throw error;
    });

    runDetailPromises.set(id, pending);
    return pending;
  };

  // ── Scenarios tracking ──────────────────────────────────────────

  const updateTotalOcc = () => {
    const total = scenarioRows.reduce(
      (sum, row) => sum + Math.max(0, Number(row?.occurrences) || 0),
      0
    );
    const hasScenarios = scenarioRows.length > 0;
    const hasInvalidTotal = hasScenarios && total !== 365;
    if (totalOccEl) {
      totalOccEl.textContent = hasScenarios ? String(total) : "—";
      totalOccEl.classList.toggle("ya-total-warn", hasInvalidTotal);
    }
    if (occWarning) occWarning.hidden = !hasInvalidTotal;
  };

  const readScenarios = () =>
    scenarioRows.map((row) => ({
      ...(row.scenarioId ? { scenarioId: row.scenarioId } : {}),
      label: text(row?.label).trim(),
      temperature: Number(row?.temperature ?? 0),
      occurrences: Math.max(0, Number(row?.occurrences ?? 0)),
    }));

  const renderScenariosPlaceholder = (msg) => {
    if (!scenariosTbody) return;
    scenarioRows = [];
    scenariosTbody.replaceChildren();
    const cell = scenariosTbody.insertRow().insertCell();
    cell.colSpan = 3;
    cell.className = "ya-scenarios-placeholder";
    setLocalizedText(cell, msg);
    updateTotalOcc();
  };

  const renderClusterScenarios = (clusters, { preserveOrder = false } = {}) => {
    if (!scenariosTbody || !Array.isArray(clusters) || !clusters.length) return;
    const ordered = preserveOrder ? clusters : [...clusters].sort((a, b) => a.temperature - b.temperature);
    scenarioRows = ordered.map((cluster, index) => ({
        ...(cluster.scenarioId ? { scenarioId: cluster.scenarioId } : {}),
        label: text(cluster.label || t("yearly_analysis.cluster_label", { index: index + 1 })).trim(),
        temperature: Number.isFinite(cluster.temperature) ? cluster.temperature : 0,
        occurrences: Number.isFinite(cluster.occurrences) ? cluster.occurrences : 0,
      }));
    const temperatures = scenarioRows.map((scenario) => scenario.temperature);
    const minTemperature = temperatures.length ? Math.min(...temperatures) : null;
    const maxTemperature = temperatures.length ? Math.max(...temperatures) : null;

    scenariosTbody.innerHTML = scenarioRows.map((scenario) => {
      const temperatureColor = temperatureToColor(scenario.temperature, minTemperature, maxTemperature);
      return `<tr>
        <td class="ya-scenarios-color-cell">
          <span
            class="ya-scenarios-swatch"
            style="background-color: ${temperatureColor};"
            title="${textContent(`${formatScenarioValue(scenario.temperature, 1)} °C`)}"
            aria-label="${textContent(t("yearly_analysis.temperature_degrees_celsius", { value: formatScenarioValue(scenario.temperature, 1) }))}"
          ></span>
        </td>
        <td class="ya-scenarios-number">${formatScenarioValue(scenario.temperature, 1)}</td>
        <td class="ya-scenarios-number">${formatScenarioValue(scenario.occurrences, 0)}</td>
      </tr>`;
    }).join("");
    updateTotalOcc();
  };

  const translateScenarioRows = () => {
    for (const [index, swatch] of [...scenariosTbody.querySelectorAll(".ya-scenarios-swatch")].entries()) {
      const value = formatScenarioValue(scenarioRows[index].temperature, 1);
      swatch.setAttribute("aria-label", t("yearly_analysis.temperature_degrees_celsius", { value }));
    }
  };
  document.addEventListener(I18N_CHANGE_EVENT, translateScenarioRows);
  cleanups.push(() => document.removeEventListener(I18N_CHANGE_EVENT, translateScenarioRows));

  const parseClusters = (payload) => {
    if (!payload) return [];
    const raw = payload.clusters ?? (Array.isArray(payload) ? payload : []);
    if (!Array.isArray(raw)) return [];
    return raw.map((c, i) => {
      const temp = toFiniteNumber(c.centroid_daily_avg_temp ?? c.centroid ?? c.centroid_temperature ?? c.temperature);
      const occ = toFiniteNumber(c.occurrences ?? c.count ?? c.n_days);
      return {
        label: text(c.label || c.name || t("yearly_analysis.cluster_label", { index: i + 1 })),
        temperature: temp != null ? Math.round(temp * 10) / 10 : 0,
        occurrences: occ != null ? Math.round(occ) : 0,
      };
    });
  };

  const loadClustersForRun = async (run) => {
    const version = ++weatherRequestVersion;
    weatherReference = null;
    if (weatherReferenceNote) weatherReferenceNote.hidden = true;
    const sids = resolveShiftIds(run);
    if (!sids.length) {
      renderScenariosPlaceholder(() => t("yearly_analysis.no_shifts_for_clusters"));
      return;
    }
    renderScenariosPlaceholder(() => t("yearly_analysis.loading_temperature_clusters"));
    try {
      const reference = copiedScenarios && prefill.weatherSeriesId
        ? {
            ...prefill.weatherReference,
            weather_temperature_series_id: prefill.weatherSeriesId,
          }
        : await fetchYearlyWeatherReference(run.id);
      if (version !== weatherRequestVersion) return;
      if (copiedScenarios?.length) {
        weatherReference = { ...reference, runId: text(run.id) };
        if (weatherReferenceNote && reference.depot_name) {
          setLocalizedText(weatherReferenceNote, () => t("yearly_analysis.weather_reference", { depot: reference.depot_name }));
          weatherReferenceNote.hidden = false;
        }
        renderClusterScenarios(copiedScenarios, { preserveOrder: true });
        return;
      }
      const loc = {lat: reference.latitude, lon: reference.longitude};
      let payload = await fetchWeatherTemperatureClusters({ latitude: loc.lat, longitude: loc.lon });
      if (version !== weatherRequestVersion) return;

      if (!payload) {
        renderScenariosPlaceholder(() => t("yearly_analysis.creating_temperature_clusters"));
        await fetchPvgisTmy({ latitude: loc.lat, longitude: loc.lon });
        await createWeatherTemperatureClusters({ latitude: loc.lat, longitude: loc.lon });
        payload = await fetchWeatherTemperatureClusters({ latitude: loc.lat, longitude: loc.lon });
      }

      if (!payload) {
        renderScenariosPlaceholder(() => t("yearly_analysis.no_weather_cluster_data"));
        return;
      }
      if (version !== weatherRequestVersion) return;
      const clusters = parseClusters(payload);
      if (!clusters.length) {
        renderScenariosPlaceholder(() => t("yearly_analysis.no_clusters_returned"));
        return;
      }
      weatherReference = {...reference, runId: text(run.id)};
      if (weatherReferenceNote) {
        setLocalizedText(weatherReferenceNote, () => t('yearly_analysis.weather_reference', {depot: reference.depot_name}));
        weatherReferenceNote.hidden = false;
      }
      renderClusterScenarios(clusters);
    } catch (err) {
      if (version !== weatherRequestVersion) return;
      renderScenariosPlaceholder(() => t("yearly_analysis.failed_load_clusters", { message: err?.message ?? t("buses.unknown") }));
    }
  };

  updateTotalOcc();

  // ── Base run selection ──────────────────────────────────────────

  const setOccupancyFromRun = (run) => {
    if (!occupancySelect) return;
    const id = text(run?.id);
    const meta = resolvedNames[id] ?? {};
    const feasOcc = toFiniteNumber(meta.predParams?.occupancy_percent) ?? 50;

    const copiedOccupancy = prefill.occupancyPercent == null ? null : toFiniteNumber(prefill.occupancyPercent);
    const occupancy = options.copyWithCurrentModel ? (copiedOccupancy ?? feasOcc) : feasOcc;
    let matchOption = [...occupancySelect.options].find((o) => Number(o.value) === occupancy);
    if (!matchOption && options.copyWithCurrentModel && copiedOccupancy != null) {
      matchOption = new Option(`${copiedOccupancy}%`, String(copiedOccupancy));
      occupancySelect.add(matchOption);
    }
    if (matchOption) {
      occupancySelect.value = matchOption.value;
    } else {
      occupancySelect.value = "50";
    }

    if (occupancyNote) {
      setLocalizedText(occupancyNote, () => t("yearly_analysis.default_occupancy_note", { occupancy: feasOcc }));
      occupancyNote.hidden = false;
    }
  };

  const renderConfigSummary = (run) => {
    if (!configSummary || !configSummaryBody || !run) {
      if (configSummary) configSummary.hidden = true;
      if (configSummaryBody) configSummaryBody.innerHTML = "";
      return;
    }
    const id = text(run.id);
    const ip = run.input_params ?? {};
    const meta = resolvedNames[id] ?? {};
    const fixedConfiguration = buildFixedYearlyConfiguration(run, {
      shiftNamesById: meta.shiftNamesById ?? {},
      packSizeKwh: meta.packSizeKwh,
    });
    const selectedSizes = [...new Set(fixedConfiguration.shifts.map(s => s.battery?.selectedPacks).filter(v => v != null))];
    const packs = selectedSizes.join(" / ");
    const kwh = fixedConfiguration.battery.uniform ? fixedConfiguration.battery.nominalKwh : null;
    const mode = ip.mode ?? "—";
    const shiftLabel = meta.shiftLabel ?? "—";
    const sizingTemp = meta.sizingTemp;

    const cell = (value, highlight = false) =>
      `<td${highlight ? ' class="ya-config-table__highlight"' : ""}>${textContent(String(value))}</td>`;

    configSummaryBody.innerHTML = `<tr>
      ${cell(shiftLabel)}
      ${cell(modeLabel(mode))}
      ${cell(sizingTemp != null ? `${sizingTemp} °C` : "—", true)}
      ${cell(packs ?? "—", true)}
      ${cell(kwh != null ? `${Math.round(kwh)} kWh` : "—", true)}
    </tr>`;
    configSummary.hidden = false;

    setLocalizedText(configSummaryBody.rows[0].cells[1], () => modeLabel(mode));
    setOccupancyFromRun(run);
  };

  const resetSelection = () => {
    selectedRun = null;
    scenarioHelp.hidden = true;
    scenarioHelp.textContent = "";
    delete scenarioHelp.dataset.i18n;
    submitBtn.disabled = true;
    weatherRequestVersion++;
    weatherReference = null;
    if (weatherReferenceNote) weatherReferenceNote.hidden = true;
    if (occupancyNote) occupancyNote.hidden = true;
    renderConfigSummary(null);
    renderScenariosPlaceholder(() => t("yearly_analysis.select_evaluation_for_scenarios"));
    return ++runSelectionVersion;
  };

  const handleBasisChange = async () => {
    const version = resetSelection();
    const design = designs.get(basisSelect.value);
    if (!design || sizingIssue(design)) return;
    const helpKey = scenarioHelpKeys[basisSelect.value];
    if (helpKey) {
      scenarioHelp.dataset.i18n = helpKey;
      scenarioHelp.textContent = t(helpKey);
      scenarioHelp.hidden = false;
    }
    setFeedback(() => t("yearly_analysis.loading_evaluations"), "info");
    try {
      const run = await hydrateRunForSelection(design);
      if (options.copyWithCurrentModel) {
        const current = await loadCurrentPredictionModel();
        const evidence = current ? await loadSavedSizingModelEvidence(run) : [];
        if (summarizePredictionModels(evidence, current) !== "current") {
          throw new Error(t("simulation.prediction_model_annual_sizing_failed"));
        }
      }
      if (version !== runSelectionVersion) return;
      setFeedback("");
      renderConfigSummary(run);
      await loadClustersForRun(run);
      if (version !== runSelectionVersion || weatherReference?.runId !== text(run.id)) return;
      selectedRun = run;
      submitBtn.disabled = false;
    } catch (error) {
      if (version === runSelectionVersion) setFeedback(() => error?.message ?? t("yearly_analysis.failed_load_simulations"));
    }
  };

  const translatedOption = (key, {selected = false} = {}) => {
    const option = new Option(t(key), "", selected, selected);
    option.dataset.i18n = key;
    return option;
  };

  const loadEvaluation = async (preferredRunId) => {
    const version = resetSelection();
    designs = new Map();
    basisSelect.replaceChildren(translatedOption("yearly_analysis.loading_evaluations"));
    basisSelect.disabled = true;
    const summary = evaluations.find((item) => text(item.id) === baseSelect.value);
    if (!summary) return;
    try {
      const primary = await loadDesign(summary);
      if (version !== runSelectionVersion) return;
      const primaryBasis = resolveFeasibilityDemandBasis(primary.input_params);
      const records = new Map([[primaryBasis, primary]]);
      const companionId = primary.input_params?.basis_run_ids?.aggregate_q95;
      if (companionId && companionId !== primary.id) {
        const companion = await fetchOptimizationRun(companionId).catch(() => null);
        if (version !== runSelectionVersion) return;
        if (companion?.id === companionId && resolveFeasibilityDemandBasis(companion.input_params) === "aggregate_q95") {
          records.set("aggregate_q95", companion);
        }
      }
      designs = records;
      basisSelect.replaceChildren();
      const keys = [...new Set(["mean", "aggregate_q95", primaryBasis])];
      let chosen = "";
      for (const key of keys) {
        const design = designs.get(key);
        const issue = sizingIssue(design);
        const option = new Option("", key);
        setLocalizedText(option, () => issue ? `${t(basisLabelKeys[key])} — ${t(issue)}` : t(basisLabelKeys[key]));
        option.disabled = Boolean(issue);
        basisSelect.add(option);
        if (!issue && !chosen && (!preferredRunId || text(design.id) === preferredRunId)) chosen = key;
      }
      basisSelect.disabled = ![...basisSelect.options].some((item) => !item.disabled);
      if (!chosen) {
        const placeholder = translatedOption("yearly_analysis.select_basis");
        placeholder.disabled = true;
        basisSelect.prepend(placeholder);
        basisSelect.value = "";
        setFeedback(() => t("yearly_analysis.select_feasibility"));
        return;
      }
      basisSelect.value = chosen;
      await handleBasisChange();
    } catch (error) {
      if (version !== runSelectionVersion) return;
      basisSelect.replaceChildren(translatedOption("yearly_analysis.basis_unavailable"));
      setFeedback(() => error?.message ?? t("yearly_analysis.failed_load_simulations"));
    }
  };

  const handleEvaluationChange = () => loadEvaluation();
  baseSelect.addEventListener("change", handleEvaluationChange);
  basisSelect.addEventListener("change", handleBasisChange);
  cleanups.push(() => {
    runSelectionVersion++;
    weatherRequestVersion++;
    baseSelect.removeEventListener("change", handleEvaluationChange);
    basisSelect.removeEventListener("change", handleBasisChange);
  });

  section.querySelectorAll('[data-action="cancel"]').forEach((btn) => {
    const h = () => triggerPartialLoad("yearly-analysis-runs");
    btn.addEventListener("click", h);
    cleanups.push(() => btn.removeEventListener("click", h));
  });

  // ── Submit ──────────────────────────────────────────────────────

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting || submitBtn?.disabled) return;
    setFeedback("");

    const analysisName = text(nameInput?.value).trim();
    if (!analysisName) { alert(t("yearly_analysis.enter_name")); nameInput?.focus(); return; }

    const baseRun = selectedRun;
    if (!baseRun) return;

    const ip = baseRun.input_params ?? {};
    const shiftIds = resolveShiftIds(baseRun);
    if (!shiftIds.length) { alert(t("yearly_analysis.no_shift_ids")); return; }

    const busModelId = text(ip.bus_model_id ?? "").trim();
    if (!busModelId) { alert(t("yearly_analysis.no_bus_model")); return; }

    const saveMeta = resolvedNames[text(baseRun.id)] ?? {};
    const fixedConfiguration = buildFixedYearlyConfiguration(baseRun, {
      shiftNamesById: saveMeta.shiftNamesById ?? {},
      packSizeKwh: saveMeta.packSizeKwh,
    });
    const commonPacks = fixedConfiguration.battery.packs;
    if (commonPacks == null) { alert(t("yearly_analysis.no_optimized_pack_count")); return; }
    const predictionGroups = buildYearlyPredictionGroups(fixedConfiguration);

    if (weatherReference?.runId !== text(baseRun.id)) {
      setFeedback(() => t('yearly_analysis.loading_temperature_clusters'));
      return;
    }
    const scenarios = normalizeYearlyScenarios(readScenarios());
    for (let i = 0; i < scenarios.length; i++) {
      const sc = scenarios[i];
      if (!sc.label) { alert(t("yearly_analysis.scenario_label_required", { index: i + 1 })); return; }
      if (!Number.isFinite(sc.temperature)) { alert(t("yearly_analysis.scenario_temperature_invalid", { index: i + 1 })); return; }
      if (sc.occurrences < 0) { alert(t("yearly_analysis.scenario_occurrences_negative", { index: i + 1 })); return; }
    }
    const totalOcc = scenarios.reduce((s, sc) => s + sc.occurrences, 0);
    if (totalOcc === 0) { alert(t("yearly_analysis.total_occurrences_zero")); return; }

    if (submitting) return;
    submitting = true;
    const confirmed = await dialogs.confirm({
      name: analysisName, shiftCount: shiftIds.length,
      scenarioCount: scenarios.length, depot: weatherReference.depot_name,
    });
    if (!confirmed) { submitting = false; return; }

    const chosenOccupancy = toFiniteNumber(occupancySelect?.value) ?? 50;

    const pp = saveMeta.predParams ?? {};
    const quantiles = options.copyWithCurrentModel ? prefill.quantiles ?? pp.quantiles : pp.quantiles;
    const basePredParams = {
      occupancy_percent: chosenOccupancy,
      auxiliary_heating_type: (options.copyWithCurrentModel ? prefill.heatingType : null) ?? pp.auxiliary_heating_type ?? "default",
      quantiles: Array.isArray(quantiles) && quantiles.length ? quantiles : DEFAULT_PREDICTION_QUANTILES,
    };

    if (submitBtn) submitBtn.disabled = true;

    try {
      // 1) Build analysis metadata
      const features = {
        config: {
          shift_ids: shiftIds,
          bus_model_id: busModelId,
          bus_model_snapshot: saveMeta.busModelSnapshot ?? null,
          mode: ip.mode ?? "battery_only",
          min_soc: fixedConfiguration.soc.minFraction,
          max_soc: fixedConfiguration.soc.maxFraction,
          state_of_health: fixedConfiguration.operatingAssumptions.state_of_health,
          operating_assumptions: fixedConfiguration.operatingAssumptions,
          occupancy_percent: basePredParams.occupancy_percent,
          auxiliary_heating_type: basePredParams.auxiliary_heating_type,
          quantiles: basePredParams.quantiles,
          fixedConfiguration,
          weather_reference: weatherReference,
        },
        scenarios,
        meta: {
          shiftNames: saveMeta.shiftNames ?? [],
          shifts: fixedConfiguration.shifts.map(({ shiftId, shiftName }) => ({
            shiftId,
            shiftName,
          })),
          busModelName: saveMeta.modelLabel ?? busModelId,
          modeLabel: modeLabel(ip.mode),
          sizingTemp: saveMeta.sizingTemp,
        },
      };

      const totalPredictions = scenarios.length * shiftIds.length;

      // 2) Create the yearly analysis record on the backend FIRST
      showProgress(() => t("yearly_analysis.creating_analysis"), 0, totalPredictions);
      const analysis = await createYearlyAnalysis({
        name: analysisName,
        optimization_run_id: text(baseRun.id) || null,
        weather_temperature_series_id: weatherReference.weather_temperature_series_id,
        ...(options.copyWithCurrentModel ? {
          weather_cluster_k: prefill.weatherClusterK ?? undefined,
          weather_cluster_start_time: prefill.weatherClusterStartTime ?? undefined,
          weather_cluster_end_time: prefill.weatherClusterEndTime ?? undefined,
        } : {}),
        features,
      });

      const analysisId = text(analysis.id);

      // 3) Submit every weather scenario together, retaining each duty's battery.
      const outcomes = [];
      const reportPredictions = ({ completed = 0, total = totalPredictions } = {}) => {
        showProgress(() => t("yearly_analysis.combined_prediction_progress", {
          completed, total, scenarios: scenarios.length,
        }), completed, total);
      };
      reportPredictions();
      try {
        const forecasts = await createYearlyPredictionRuns({
          yearly_analysis_id: analysisId, bus_model_id: busModelId,
          scenarios, predictionGroups, prediction_params: basePredParams,
          onProgress: reportPredictions,
        });
        for (const { scenario, predictionRuns } of forecasts) {
          outcomes.push(buildYearlyScenarioOutcome({ scenario, shiftIds, predictionRuns }));
        }
      } catch (err) {
        for (const scenario of scenarios) {
          outcomes.push(buildYearlyScenarioOutcome({
            scenario, shiftIds, failure: err?.message ?? t("yearly_analysis.prediction_failed"),
          }));
        }
      }

      showProgress(() => t("yearly_analysis.saving_results"), totalPredictions, totalPredictions);

      // 4) Resolve nominal shift distance (reference/planned distance)
      const nominalDailyDistanceKmByShiftId = {};
      for (const sid of shiftIds) {
        const shift = shiftMap.get(sid);
        nominalDailyDistanceKmByShiftId[sid] = shift
          ? extractShiftDistanceKm(shift)
          : null;
      }

      // 5) Update the analysis with computed results
      const annualResults = buildYearlyAnalysisResults({
        scenarios,
        outcomes,
        fixedConfiguration,
        nominalDailyDistanceKmByShiftId,
      });

      await updateYearlyAnalysis(analysisId, {
        features: {
          ...features,
          results: {
            ...annualResults,
            baseOptimizationRunId: text(baseRun.id),
            // Backward-compatible field consumed by the v0.4 results page.
            optimizedPacks: commonPacks,
            baseFeasible: resolveElectrificationFeasible(baseRun),
          },
          status: annualResults.status,
        },
      });

      triggerPartialLoad("yearly-analysis-results", { analysisId });
    } catch (err) {
      hideProgress();
      setFeedback(() => err?.message ?? t("yearly_analysis.failed"));
    } finally {
      hideProgress();
      submitting = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  };

  if (form) { form.addEventListener("submit", handleSubmit); cleanups.push(() => form.removeEventListener("submit", handleSubmit)); }

  // ── Load feasible simulations ───────────────────────────────────

  if (isAuthenticated()) {
    try {
      // Both endpoints are paginated server-side now — page through them
      // with their dedicated helpers instead of requesting limit=1000.
      const currentUserId = text(await resolveUserId().catch(() => "")).trim();
      if (!currentUserId) {
        throw new Error("Unable to resolve current user.");
      }
      const [allRuns, models] = await Promise.all([
        fetchAllOptimizationRuns(),
        fetchAllBusModels({ userId: currentUserId }),
      ]);

      const userModels =
        currentUserId && Array.isArray(models)
          ? models.filter((m) => text(m?.user_id) === currentUserId)
          : (models ?? []);
      modelsById = Object.fromEntries(
        userModels.filter((model) => model?.id).map((model) => [text(model.id), model])
      );

      // The normal list returns one entry per evaluation, including paired designs.
      evaluations = allRuns.filter((run) => {
        if (run.user_id && currentUserId !== text(run.user_id)) return false;
        const variants = run.basis_summaries ? Object.values(run.basis_summaries) : [run];
        return variants.some((variant) => ["completed", "done"].includes(variant?.status)
          && variant.electrification_feasible === true && variant.yearly_eligible !== false);
      });
      const preferredId = text(prefill.optimizationRunId);
      let primaryId = preferredId;
      if (preferredId && !evaluations.some((run) => text(run.id) === preferredId)) {
        const saved = await fetchOptimizationRun(preferredId);
        primaryId = text(saved.input_params?.basis_source_run_id ?? saved.input_params?.basis_run_ids?.mean ?? preferredId);
      }
      if (options.copyWithCurrentModel) {
        evaluations = evaluations.filter((item) => text(item.id) === primaryId);
        baseSelect.disabled = true;
        if (!evaluations.length) setFeedback(() => t("simulation.prediction_model_annual_sizing_failed"));
      }
      const placeholderKey = evaluations.length
        ? "yearly_analysis.select_evaluation_placeholder" : "yearly_analysis.no_feasible_evaluations";
      const placeholder = translatedOption(placeholderKey, {selected: true});
      placeholder.disabled = true;
      baseSelect.replaceChildren(placeholder);
      for (const run of evaluations) {
        const bus = modelsById[resolveBusModelId(run)];
        const label = [
          getOptimizationRunDisplayName(run) || text(run.id).slice(0, 8),
          run.created_at && new Date(run.created_at).toLocaleDateString(),
          bus && resolveBusModelDisplayName(bus),
        ].filter(Boolean).join(" · ");
        baseSelect.add(new Option(label, text(run.id)));
      }
      if (primaryId && evaluations.some((run) => text(run.id) === primaryId)) {
        baseSelect.value = primaryId;
        await loadEvaluation(preferredId);
        const occupancy = text(prefill.occupancyPercent).trim();
        if (selectedRun && [...occupancySelect.options].some((item) => item.value === occupancy)) {
          occupancySelect.value = occupancy;
        }
      }
    } catch (err) {
      setFeedback(() => err?.message ?? t("yearly_analysis.failed_load_simulations"));
    }
  }

  return () => cleanups.forEach((h) => h());
};
