import { bindInfoTooltips } from '../../../utils/info-tooltips';
import { resolveBatteryPolicy, batteryEnergy, historicalBatteryParams, NEW_BATTERY_DEFAULTS, batteryUsageControls, batteryParamsFromUsage, BatteryUsageLimitError } from '../../../utils/battery-policy';
import { datasetKey, datasetLabel, dateLabel, shiftDatasetKey,
  analysisDatasetCatalog, NO_GTFS_DATASET, UNKNOWN_GTFS_DATASET, MIXED_GTFS_DATASETS } from "../../../utils/gtfs-datasets.js";
import "../evaluation-dialogs.css";
import { formatChf } from "../../../utils/number-format";
import { retainedEvaluationSettings } from '../../../utils/evaluation-duplication';
import { compatibleWeekdays, copiedStudyWeekday, runsOnWeekday } from '../../../utils/feasibility-weekdays.js';
import { defaultCostModel, renderCostCards, readCostModel, syncCostCards } from './infrastructure-costs';
import { setLocalizedText } from "../../../i18n/localized-text.js";
import { t, getCurrentLang, I18N_CHANGE_EVENT } from "../../../i18n";
import "./add-simulation.css";
import { createEvaluationProgress } from "./evaluation-progress";
import {
  fetchAllBusModels,
  fetchAllBuses,
  fetchBusModelById,
  fetchAllShifts,
} from "../../../api";
import {
  createOptimizationRun,
  fetchChargingStopCandidates,
  waitForOptimizationCompletion,
} from "../../../api/simulation";
import { isAuthenticated, resolveUserId } from "../../../api/session";
import { getCurrentUserId } from "../../../store";
import { triggerPartialLoad } from "../../../events";
import {
  textContent,
  toText,
  resolveBusModelDisplayName,
  resolveBusModelLabelI18nKey,
} from "../../../ui-helpers";
import {
  extractShiftDistanceKm,
  extractShiftYearlyDistanceKm,
  formatDistanceKm,
  resolveShiftDailyDistanceKm,
  resolveShiftYearlyDistanceKm,
} from "../../../utils/shift-distance";
import { saveRunIds } from "./simulation-runs";
import {
  DEFAULT_PREDICTION_QUANTILES,
} from "../../../config/simulation-defaults";
import { normalizeOptimizationRunName } from "../../../utils/optimization-run";
import { createChargingStopCandidateLoader } from "./charging-stop-candidates";
import { createLazyShiftDistanceLoader } from "./lazy-shift-distances";
import { batteryPackLimits, batteryPackValidation, defaultBatteryPacks } from "../../../utils/battery-pack-limits";

const text = (value) =>
  value === null || value === undefined ? "" : String(value);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUUID = (value) => UUID_RE.test(value);

const findRowById = (tbody, id) =>
  Array.from(tbody?.querySelectorAll("tr[data-id]") ?? []).find(
    (row) => row.dataset.id === text(id)
  );

const normalizeAuxiliaryHeatingTypeForForm = (value) => {
  const heatingType = text(value).trim().toLowerCase();
  if (!heatingType || heatingType === "default" || heatingType === "hp") {
    return "default";
  }
  if (heatingType === "diesel" || heatingType === "ebus-dh") {
    return "diesel";
  }
  return "default";
};

const shiftNameCollator = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
});

const compareShiftsByName = (left, right) => {
  const leftName = text(left?.name).trim();
  const rightName = text(right?.name).trim();
  const byName = shiftNameCollator.compare(leftName, rightName);
  if (byName !== 0) return byName;

  return shiftNameCollator.compare(text(left?.id), text(right?.id));
};

const localizedShiftBusModel = (shift, fallback = "") =>
  shift?._resolved_bus_model_i18n_key
    ? t(shift._resolved_bus_model_i18n_key)
    : text(shift?._resolved_bus_model ?? fallback);

const compareShiftTexts = (left, right) =>
  shiftNameCollator.compare(text(left).trim(), text(right).trim());

const formatShiftDistanceValue = (distanceKm) =>
  text(formatDistanceKm(distanceKm)).replace(/\s*km$/i, "");

const DEFAULT_SHIFT_SORT = {
  key: "name",
  direction: "asc",
};

const setFeedback = (section, message, tone = "error") => {
  const el = section.querySelector('[data-role="feedback"]');
  if (!el) return;
  if (message) {
    setLocalizedText(el, message);
    el.dataset.tone = tone;
    el.hidden = false;
  } else {
    setLocalizedText(el, "");
    el.hidden = true;
  }
};

const sortShifts = (shifts = [], sortState = DEFAULT_SHIFT_SORT) => {
  const directionMultiplier = sortState.direction === "desc" ? -1 : 1;

  return [...shifts].sort((left, right) => {
    let comparison = 0;

    switch (sortState.key) {
      case "bus_model":
        comparison = compareShiftTexts(
          localizedShiftBusModel(left),
          localizedShiftBusModel(right)
        );
        break;
      case "distance": {
        const leftDistance = Number(left?._resolved_daily_distance_km ?? -1);
        const rightDistance = Number(right?._resolved_daily_distance_km ?? -1);
        comparison = leftDistance - rightDistance;
        break;
      }
      case "yearly_distance": {
        const leftDistance = Number(left?._resolved_yearly_distance_km ?? -1);
        const rightDistance = Number(right?._resolved_yearly_distance_km ?? -1);
        comparison = leftDistance - rightDistance;
        break;
      }
      case "name":
      default:
        comparison = compareShiftTexts(left?.name, right?.name);
        break;
    }

    if (comparison !== 0) {
      return comparison * directionMultiplier;
    }

    return compareShiftsByName(left, right);
  });
};

const updateSortHeaders = (table, sortState) => {
  table?.querySelectorAll("thead th[data-sort-key]").forEach((header) => {
    const key = text(header.dataset.sortKey).trim();
    const isActive = key === sortState.key;
    const arrow = header.querySelector(".sort-arrow");

    header.setAttribute(
      "aria-sort",
      isActive
        ? sortState.direction === "asc"
          ? "ascending"
          : "descending"
        : "none"
    );

    if (arrow) {
      arrow.textContent =
        !isActive ? "↕" : sortState.direction === "asc" ? "↑" : "↓";
    }
  });
};

export const renderShiftRows = (tbody, shifts = [], { selectedIds = new Set(), emptyMessage = t("simulation.no_shifts_in_table") } = {}) => {
  if (!tbody) return;
  if (!shifts.length) {
    tbody.innerHTML = `<tr><td colspan="5">${textContent(emptyMessage)}</td></tr>`;
    return;
  }

  tbody.innerHTML = shifts
    .map((shift) => {
      const shiftId = text(shift?.id);
      const pending = Number(shift.pending_elevation_profiles) || 0;
      const profileNotice = pending > 0
        ? `<small class="helper-text" data-role="pending-elevation">${textContent(t("simulation.pending_elevation", { count: pending }))}</small>`
        : "";
      const busModelName = localizedShiftBusModel(shift, "—");
      const dailyDistanceLabel = text(
        shift._resolved_daily_distance_label ?? formatShiftDistanceValue(null)
      );
      const yearlyDistanceLabel = text(
        shift._resolved_yearly_distance_label ?? formatShiftDistanceValue(null)
      );
      return `
        <tr data-id="${textContent(shiftId)}">
          <td class="checkbox">
            <input type="checkbox" data-i18n-aria-label="simulation.select_shift" aria-label="${textContent(t("simulation.select_shift") || "Select vehicle block")}" ${
              selectedIds.has(shiftId) ? "checked" : ""
            } />
          </td>
          <td>${textContent(shift?.name ?? "")}${profileNotice}</td>
          <td>${textContent(busModelName)}</td>
          <td class="distance" data-role="shift-distance">${textContent(dailyDistanceLabel)}</td>
          <td class="distance" data-role="shift-yearly-distance">${textContent(yearlyDistanceLabel)}</td>
        </tr>`;
    })
    .join("");
};

// ── Charging-stations table rendering ────────────────────────────────

const COLUMN_DEFS = {
  battery_only: [
    { key: "num_slots", label: "simulation.cs_num_plugs", fallback: "Plugs", min: 0, step: 1, defaultVal: 1 },
    { key: "max_power_per_slot_kw", label: "simulation.cs_power_per_plug", fallback: "kW / plug", min: 0, step: 10, defaultVal: 150 },
  ],
  charging_only: [
    { key: "num_slots", label: "simulation.cs_num_plugs", fallback: "Max plugs", min: 1, step: 1, defaultVal: 1 },
    { key: "max_power_per_slot_kw", label: "simulation.cs_power_per_plug", fallback: "kW / plug", min: 0, step: 10, defaultVal: 450 },
  ],
  joint: [
    { key: "num_slots", label: "simulation.cs_num_plugs", fallback: "Max plugs", min: 1, step: 1, defaultVal: 1 },
    { key: "max_power_per_slot_kw", label: "simulation.cs_power_per_plug", fallback: "kW / plug", min: 0, step: 10, defaultVal: 450 },
  ],
};
for (const cols of Object.values(COLUMN_DEFS)) cols.push({
  key:'max_total_power_kw', label:'simulation.depot_site_power', fallback:'Site limit (kW DC)', min:0, step:10, defaultVal:300,
});

const syncSelectAllCheckbox = (thead, tbody) => {
  const selectAll = thead?.querySelector('[data-role="select-all-stops"]');
  if (!selectAll) return;
  const boxes = tbody?.querySelectorAll('input[type="checkbox"]') ?? [];
  const total = boxes.length;
  let checked = 0;
  boxes.forEach((cb) => {
    if (cb.checked) checked += 1;
  });
  selectAll.checked = total > 0 && checked === total;
  selectAll.indeterminate = checked > 0 && checked < total;
};

const toFiniteNumber = (value) => {
  if (value === "" || (typeof value === "string" && value.trim() === "")) {
    return null;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
};

const renderStopsTable = (thead, tbody, stops, mode) => {
  if (!thead || !tbody) return;
  const cols = COLUMN_DEFS[mode] ?? [];
  const isConfigurable = cols.length > 0;

  thead.innerHTML = `<tr>
    ${isConfigurable ? `<th class="checkbox"><input type="checkbox" data-role="select-all-stops" data-i18n-aria-label="simulation.select_all_stops" aria-label="${textContent(t("simulation.select_all_stops") || "Select all stops")}" /></th>` : ""}
    <th data-i18n="simulation.cs_stop_name">${t("simulation.cs_stop_name") || "Stop"}</th>
    ${cols.map((c) => `<th data-i18n="${c.label}">${t(c.label) || c.fallback}</th>`).join("")}
  </tr>`;

  if (!stops.length) {
    tbody.innerHTML = "";
    return;
  }

  tbody.innerHTML = stops
    .map((stop) => {
      const defaultSlots = stop.isDepot ? (stop.depotBusCount || 2) : 1;
      return `<tr data-stop-id="${textContent(stop.stop_id)}">
        ${isConfigurable ? `<td class="checkbox"><input type="checkbox" ${stop.isCustom ? "checked" : ""} data-i18n-aria-label="simulation.select_stop" aria-label="${textContent(t("simulation.select_stop") || "Select stop")}" /></td>` : ""}
        <td class="stop-name" title="${textContent(stop.stop_id)}">${textContent(stop.stop_name || stop.stop_id)}</td>
        ${cols
          .map(
            (c) =>
              `<td><input type="number" data-field="${c.key}" min="${c.min}" step="${c.key === 'num_slots' ? c.step : 'any'}" ${c.key === 'max_power_per_slot_kw' ? `data-i18n-placeholder="simulation.cs_no_plug_limit" placeholder="${textContent(t('simulation.cs_no_plug_limit'))}"` : ''} value="${c.key === 'num_slots' ? defaultSlots : c.key === 'max_total_power_kw' ? defaultSlots * (stop.isDepot ? 150 : 450) : c.key === 'max_power_per_slot_kw' ? (stop.isDepot ? 150 : 450) : c.defaultVal}" /></td>`
          )
          .join("")}
      </tr>`;
    })
    .join("");

  if (isConfigurable) syncSelectAllCheckbox(thead, tbody);
};

const collectChargingStations = (tbody, mode) => {
  if (!tbody) return [];
  const cols = COLUMN_DEFS[mode] ?? COLUMN_DEFS.battery_only;
  const rows = tbody.querySelectorAll("tr[data-stop-id]");
  const stations = [];

  for (const row of rows) {
    const cb = row.querySelector('input[type="checkbox"]');
    if (!cb?.checked) continue;

    const stopId = row.dataset.stopId;
    if (!stopId || !isUUID(stopId)) continue;

    const values = {};
    for (const col of cols) {
      const input = row.querySelector(`input[data-field="${col.key}"]`);
      values[col.key] = input ? (col.key === 'max_power_per_slot_kw' && input.value === '' ? null : Number(input.value)) : col.defaultVal;
    }

    const station = { stop_id: stopId };

    station.num_slots = values.num_slots;
    station.max_total_power_kw = values.max_total_power_kw;
    station.max_power_per_slot_kw = values.max_power_per_slot_kw;
    const card = [...tbody.closest('section.add-simulation').querySelectorAll('[data-cost-stop-id]')]
      .find(card => card.dataset.costStopId === stopId);
    station.cost_model = card ? readCostModel(card) : defaultCostModel('pantograph');
    if (!station.cost_model && row.dataset.sourceStation) {
      const original = JSON.parse(row.dataset.sourceStation);
      if (original.slot_costs_chf != null) station.slot_costs_chf = original.slot_costs_chf;
      if (mode !== 'battery_only' && original.num_slots == null) delete station.num_slots;
    }

    stations.push(station);
  }
  return stations;
};

const applyChargingStationPrefill = ({
  tbody,
  thead,
  mode,
  chargingStations = [],
} = {}) => {
  if (!tbody) return;

  const cols = COLUMN_DEFS[mode] ?? COLUMN_DEFS.battery_only;
  const savedByStopId = new Map(
    (Array.isArray(chargingStations) ? chargingStations : [])
      .filter((station) => text(station?.stop_id).trim())
      .map((station) => [text(station.stop_id).trim(), station])
  );

  const rows = tbody.querySelectorAll("tr[data-stop-id]");
  rows.forEach((row) => {
    const checkbox = row.querySelector('input[type="checkbox"]');
    if (checkbox) checkbox.checked = false;
  });

  rows.forEach((row) => {
    const stopId = text(row.dataset.stopId).trim();
    const station = savedByStopId.get(stopId);
    const checkbox = row.querySelector('input[type="checkbox"]');
    if (!station || !checkbox) return;

    checkbox.checked = true;
    row.dataset.sourceStation = JSON.stringify(station);
    if (!station.cost_model && station.slot_costs_chf?.length) {
      // Marginal slot prices have a fixed length; do not silently invent prices.
      row.querySelector('[data-field="num_slots"]').readOnly = true;
    }

    const slotValues = {
      num_slots: toFiniteNumber(station?.num_slots ?? station?.slots ?? station?.slot_costs_chf?.length),
      max_power_per_slot_kw: station.max_power_per_slot_kw ?? station.power_per_slot_kw ?? null,
      max_total_power_kw: toFiniteNumber(station?.max_total_power_kw),
    };

    cols.forEach((col) => {
      const input = row.querySelector(`input[data-field="${col.key}"]`);
      if (!input) return;
      const nextValue = slotValues[col.key];
      if (nextValue != null) {
        input.value = String(nextValue);
      } else if (col.key === 'max_power_per_slot_kw') {
        input.value = '';
      }
    });
  });

  syncSelectAllCheckbox(thead, tbody);
};

// ── Main initializer ─────────────────────────────────────────────────

export const initializeAddSimulation = async (
  root = document,
  options = {}
) => {
  const section = root.querySelector("section.add-simulation");
  if (!section) return null;

  const cleanupHandlers = [];
  const annualCopy = options.annualCopy;
  const copyStep = section.querySelector('[data-role="current-model-copy-step"]');
  if (annualCopy && copyStep) copyStep.hidden = false;
  const copiedSettings = retainedEvaluationSettings(options.prefill?.inputParams);
  let duplicationError = false;
  let duplicationErrorMessage = "";
  let disposed = false;
  cleanupHandlers.push(bindInfoTooltips(section, '.form-info'));
  let submitting = false;
  const completionController = new AbortController();
  const dailyCycleControl = section.querySelector('#var-daily-cycle');
  const peakControl = section.querySelector('#var-depot-peak-shaving');
  const updatePeakControl = () => { peakControl.disabled = !dailyCycleControl.checked; };
  dailyCycleControl.addEventListener('change', updatePeakControl);
  cleanupHandlers.push(() => dailyCycleControl.removeEventListener('change', updatePeakControl));
  const form = section.querySelector("form");
  const shiftTable = section.querySelector(".shift-table");
  const shiftTbody = section.querySelector(
    'tbody[data-role="shift-selection-body"]'
  );
  const shiftFilter = section.querySelector("#sim-shift-filter");
  const gtfsSelect = section.querySelector("#simulation-gtfs-dataset");
  const gtfsSummary = section.querySelector("#simulation-gtfs-summary");
  const gtfsMixedWarning = section.querySelector('[data-role="gtfs-mixed-warning"]');
  const weekdaySelect = section.querySelector("#simulation-service-weekday");
  const copiedWeekdayHelp = section.querySelector("#simulation-copy-weekday-help");
  const unverifiedWeekdays = section.querySelector('[data-role="unverified-weekdays"]');
  let copiedWeekdays = [];
  let selectedGtfsKey = "";
  let gtfsCatalog = [];
  const selectFilteredShifts = section.querySelector('[data-role="select-filtered-shifts"]');
  const modeSelect = section.querySelector("#var-optimization-mode");
  const busModelOverride = section.querySelector("#var-bus-model-override");
  const nameInput = section.querySelector("#simulation-name");
  const nameFeedback = section.querySelector('[data-role="name-feedback"]');

  const progress = createEvaluationProgress(section);
  const hideProgress = () => progress.close();
  cleanupHandlers.push(() => progress.dispose());

  const confirmation = section.querySelector('[data-role="evaluation-confirm"]');
  let resolveConfirmation = null;
  const settleConfirmation = () => {
    resolveConfirmation?.(!disposed && confirmation.returnValue === "start");
    resolveConfirmation = null;
  };
  const cancelConfirmation = () => confirmation.close("cancel");
  const startConfirmation = () => confirmation.close("start");
  const confirmationCancel = confirmation.querySelector('[data-role="evaluation-confirm-cancel"]');
  const confirmationStart = confirmation.querySelector('[data-role="evaluation-confirm-start"]');
  confirmation.addEventListener("close", settleConfirmation);
  confirmationCancel.addEventListener("click", cancelConfirmation);
  confirmationStart.addEventListener("click", startConfirmation);
  cleanupHandlers.push(() => {
    confirmation.close("cancel");
    settleConfirmation();
    confirmation.removeEventListener("close", settleConfirmation);
    confirmationCancel.removeEventListener("click", cancelConfirmation);
    confirmationStart.removeEventListener("click", startConfirmation);
  });
  const confirmEvaluation = (name, count) => new Promise((resolve) => {
    confirmation.querySelector('[data-role="evaluation-confirm-name"]').textContent = name;
    confirmation.querySelector('[data-role="evaluation-confirm-count"]').textContent = count;
    confirmation.querySelector('[data-role="evaluation-confirm-mode"]').textContent = modeSelect.selectedOptions[0].textContent;
    confirmation.returnValue = "";
    resolveConfirmation = resolve;
    confirmation.showModal();
  });

  const batteryCostGroup = section.querySelector(
    '[data-role="battery-cost-group"]'
  );
  const stopsHint = section.querySelector('[data-role="stops-hint"]');
  const stopsWrapper = section.querySelector(
    '[data-role="stops-table-wrapper"]'
  );
  const stopsThead = section.querySelector('[data-role="stops-thead"]');
  const stopsTbody = section.querySelector('[data-role="stops-tbody"]');

  let allShifts = [];
  let allUserModels = [];
  const fixedGroup = section.querySelector('[data-role="fixed-battery-group"]');
  const fixedPacks = section.querySelector('#var-fixed-battery-packs');
  const fixedPacksHelp = section.querySelector('#fixed-battery-help');
  const fixedPacksFeedback = section.querySelector('#fixed-battery-feedback');
  const modelDetailsRequests = new Map();
  let loadingBusModelId = null;
  let fixedPacksTouched = false;
  let fixedPacksModelId = null;
  let fixedPacksDefaultPending = true;

  const syncFixedBatteryField = ({ showError = false } = {}) => {
    const active = modeSelect.value === 'charging_only';
    const model = allUserModels.find(m => String(m.id) === busModelOverride.value);
    const loading = loadingBusModelId === busModelOverride.value;
    const limits = batteryPackLimits(model?.specs);
    if (fixedPacksModelId !== busModelOverride.value) {
      fixedPacksModelId = busModelOverride.value;
      fixedPacksDefaultPending = true;
      fixedPacksTouched = false;
      fixedPacks.value = '';
    }
    if (fixedPacksDefaultPending && limits && !loading) {
      fixedPacks.value = String(defaultBatteryPacks(limits));
      fixedPacksDefaultPending = false;
    }
    const params = { model: resolveBusModelDisplayName(model), ...limits };
    fixedGroup.hidden = !active;
    fixedPacks.required = active;
    fixedPacks.disabled = !active || loading || !limits;
    for (const key of ['min', 'max']) {
      if (limits) fixedPacks.setAttribute(key, String(limits[key]));
      else fixedPacks.removeAttribute(key);
    }
    fixedPacksHelp.textContent = !model ? t('simulation.fixed_battery_select_model')
      : loading ? t('simulation.fixed_battery_loading')
      : t(limits ? 'simulation.fixed_battery_range' : 'simulation.fixed_battery_unavailable', params);
    const issue = loading ? 'loading' : batteryPackValidation(fixedPacks.value, limits);
    const message = active && issue ? t(`simulation.fixed_battery_${issue}`, params) : '';
    fixedPacks.setCustomValidity(message);
    const visible = Boolean(message && (showError || fixedPacksTouched || fixedPacks.value !== ''));
    fixedPacksFeedback.textContent = visible ? message : '';
    fixedPacksFeedback.hidden = !visible;
    fixedPacks.setAttribute('aria-invalid', String(visible));
    return !active || !issue;
  };
  const handleFixedPacksInput = () => {
    fixedPacksTouched = true;
    syncFixedBatteryField();
  };
  for (const event of ['input', 'change', 'blur']) {
    fixedPacks.addEventListener(event, handleFixedPacksInput);
    cleanupHandlers.push(() => fixedPacks.removeEventListener(event, handleFixedPacksInput));
  }
  const refreshFixedPacksTranslation = () => syncFixedBatteryField();
  document.addEventListener(I18N_CHANGE_EVENT, refreshFixedPacksTranslation);
  cleanupHandlers.push(() => document.removeEventListener(I18N_CHANGE_EVENT, refreshFixedPacksTranslation));
  let currentStops = [];
  let currentStopsKey = "";
  let activeCandidateRequest = null;
  const candidateLoader = createChargingStopCandidateLoader(
    fetchChargingStopCandidates
  );
  const costOptions = section.querySelector('[data-role="cost-options"]');
  const costCards = section.querySelector('[data-role="station-cost-cards"]');
  const stationEdits = new Map();
  const captureStationEdits = () => {
    for (const row of stopsTbody.querySelectorAll('[data-stop-id]')) {
      const card=[...costCards.querySelectorAll('[data-cost-stop-id]')].find(c=>c.dataset.costStopId===row.dataset.stopId);
      stationEdits.set(row.dataset.stopId,{checked:row.querySelector('[type="checkbox"]').checked,
        values:Object.fromEntries([...row.querySelectorAll('[data-field]')].map(i=>[i.dataset.field,i.value])),
        cost_model:card ? readCostModel(card) : undefined,
        sourceStation:row.dataset.sourceStation ? JSON.parse(row.dataset.sourceStation) : undefined});
    }
  };
  const updateCostCards = (event) => {
    if (event?.target?.matches('[data-cost-field]')) event.target.dataset.costEdited = 'true';
    syncCostCards(costCards, stopsTbody);
  };
  costCards.addEventListener('input', updateCostCards);
  cleanupHandlers.push(()=>costCards.removeEventListener('input', updateCostCards));
  const updatePackCost = async () => {
    const id=busModelOverride.value;
    const model=allUserModels.find(m=>String(m.id)===id);
    const needsDetails = model && (!model.specs || !batteryPackLimits(model.specs));
    loadingBusModelId = needsDetails ? id : null;
    syncFixedBatteryField();
    if (needsDetails) {
      let request = modelDetailsRequests.get(id);
      if (!request) {
        request = fetchBusModelById(id);
        modelDetailsRequests.set(id, request);
      }
      try { Object.assign(model, await request); } catch { /* Keep missing specifications explicit. */ }
      finally { if (modelDetailsRequests.get(id) === request) modelDetailsRequests.delete(id); }
    }
    if (disposed || busModelOverride.value !== id) return;
    loadingBusModelId = null;
    syncFixedBatteryField();
    updateBatteryPreview();
    const value=model?.specs?.battery_pack_cost_chf;
    setLocalizedText(section.querySelector('[data-role="bus-pack-cost"]'), () => value == null ? t('simulation.cost_bus_pack_missing') : formatChf(value));
  };
  busModelOverride.addEventListener('change',updatePackCost);
  cleanupHandlers.push(()=>busModelOverride.removeEventListener('change',updatePackCost));
  let selectedShiftIds = new Set();
  let sortState = { ...DEFAULT_SHIFT_SORT };
  const batteryKeys = ['state_of_health', 'usable_capacity_fraction', 'max_residual_usage_fraction'];
  let copiedBatteryParams = null;
  const readBatteryControls = () => ({
    ...Object.fromEntries(batteryKeys.map(key => [key, form.elements[key].value.trim() === '' ? NaN : Number(form.elements[key].value) / 100])),
    battery_soc_policy: form.elements.battery_soc_policy.value,
    session_connection_minutes: Number(form.elements.session_connection_minutes.value),
    layover_reduction_minutes: Number(form.elements.layover_reduction_minutes.value),
  });
  const fillBatteryParams = (values, preserve = false) => {
    copiedBatteryParams = preserve ? values : null;
    const controls = batteryUsageControls(values);
    section.querySelector('[data-role="charging-time-options"]').open = preserve &&
      (controls.session_connection_minutes !== 1 || controls.layover_reduction_minutes !== 0);
    for (const key of batteryKeys) form.elements[key].value = String(Number((controls[key] * 100).toPrecision(12)));
    for (const key of ['battery_soc_policy', 'session_connection_minutes', 'layover_reduction_minutes']) form.elements[key].value = String(controls[key]);
  };
  function updateBatteryPreview() {
    const controls = readBatteryControls();
    const constant = controls.battery_soc_policy === 'constant_initial_usable';
    section.querySelector('[data-role="battery-expansion"]').hidden = !constant;
    form.elements.max_residual_usage_fraction.disabled = !constant;
    const preview = section.querySelector('[data-role="battery-preview"]');
    const details = section.querySelector('[data-role="battery-effective-info"]');
    const error = section.querySelector('[data-role="battery-policy-error"]');
    const warning = section.querySelector('[data-role="battery-low-warning"]');
    form.elements.usable_capacity_fraction.setCustomValidity('');
    try {
      const values = batteryParamsFromUsage(controls, copiedBatteryParams);
      const policy = resolveBatteryPolicy(values);
      error.hidden = true;
      warning.hidden = !policy.low_soc_warning;
      const fmt = n => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(n);
      const residualUsage = policy.max_soc - policy.min_soc;
      let content = `${t('simulation.battery_residual_usage')}: ${fmt(residualUsage * 100)}%`;
      details.textContent = `${t('simulation.battery_effective_window')}: ${fmt(policy.min_soc * 100)}–${fmt(policy.max_soc * 100)}%. ${policy.preferred_max_soc_exceeded ? t('simulation.battery_raised_max') : ''} ${policy.low_soc_warning ? t('simulation.battery_low_warning') : ''}`;
      const model = allUserModels.find(m => String(m.id) === busModelOverride.value);
      const limits = batteryPackLimits(model?.specs);
      const count = modeSelect.value === 'charging_only' ? Number(fixedPacks.value) : limits?.max;
      const capacity = Number(model?.specs?.battery_pack_size_kwh) * count;
      if (Number.isFinite(capacity) && capacity > 0) {
        const energy = batteryEnergy(capacity, policy);
        content = `${t('simulation.battery_residual')}: ${fmt(energy.residual_capacity_kwh)} kWh · ${t('simulation.battery_usable')}: ${fmt(energy.usable_capacity_kwh)} kWh`;
      }
      preview.textContent = content;
      return values;
    } catch (cause) {
      preview.textContent = '';
      details.textContent = '';
      warning.hidden = true;
      let message = t('simulation.battery_usage_invalid');
      if (cause instanceof BatteryUsageLimitError) {
        // Keep the usual message short, but expose small differences at the limit.
        let digits = 2;
        while (digits < 12 && (cause.requiredResidualUsage * 100).toFixed(digits) === (cause.maximumResidualUsage * 100).toFixed(digits)) digits++;
        const fmt = new Intl.NumberFormat(getCurrentLang(), { maximumFractionDigits: digits });
        // Do not round a suggested maximum up to a value that is still invalid.
        const precise = new Intl.NumberFormat(getCurrentLang(), { maximumFractionDigits: 12 });
        message = t('simulation.battery_usage_exceeds_limit', Object.fromEntries(
          ['stateOfHealth', 'requestedInitialUsage', 'requiredResidualUsage', 'maximumResidualUsage', 'maximumInitialUsage']
            .map(key => [key, (key === 'requiredResidualUsage' ? fmt : precise).format(cause[key] * 100)])
        ));
      }
      error.textContent = message;
      error.hidden = false;
      form.elements.usable_capacity_fraction.setCustomValidity(message);
      return null;
    }
  }
  fillBatteryParams(options.prefill ? historicalBatteryParams(options.prefill.inputParams ?? {}) : NEW_BATTERY_DEFAULTS, Boolean(options.prefill));
  updateBatteryPreview();
  for (const event of ['input', 'change']) {
    form.addEventListener(event, updateBatteryPreview);
    cleanupHandlers.push(() => form.removeEventListener(event, updateBatteryPreview));
  }
  document.addEventListener(I18N_CHANGE_EVENT, updateBatteryPreview);
  cleanupHandlers.push(() => document.removeEventListener(I18N_CHANGE_EVENT, updateBatteryPreview));

  const setNameFeedback = (message) => {
    if (!nameFeedback) return;
    if (message) {
      setLocalizedText(nameFeedback, message);
      nameFeedback.dataset.tone = "error";
      nameFeedback.hidden = false;
    } else {
      setLocalizedText(nameFeedback, "");
      nameFeedback.hidden = true;
      delete nameFeedback.dataset.tone;
    }
  };

  const clearNameValidation = () => {
    if (nameInput) {
      nameInput.removeAttribute("aria-invalid");
    }
    setNameFeedback("");
  };

  const setNameValidationError = (message) => {
    if (nameInput) {
      nameInput.setAttribute("aria-invalid", "true");
    }
    setNameFeedback(message);
  };

  const updateShiftDistanceDisplay = (
    shift,
    dailyDistanceKm,
    yearlyDistanceKm
  ) => {
    if (disposed) return;

    shift._resolved_daily_distance_km = dailyDistanceKm;
    shift._resolved_daily_distance_label = formatShiftDistanceValue(
      dailyDistanceKm
    );
    shift._resolved_yearly_distance_km = yearlyDistanceKm;
    shift._resolved_yearly_distance_label = formatShiftDistanceValue(
      yearlyDistanceKm
    );

    const row = findRowById(shiftTbody, shift.id);
    const distanceCell = row?.querySelector('[data-role="shift-distance"]');
    const yearlyDistanceCell = row?.querySelector(
      '[data-role="shift-yearly-distance"]'
    );
    if (distanceCell) {
      distanceCell.textContent = toText(shift._resolved_daily_distance_label);
    }
    if (yearlyDistanceCell) {
      yearlyDistanceCell.textContent = toText(
        shift._resolved_yearly_distance_label
      );
    }
  };

  const shiftDistanceLoader = createLazyShiftDistanceLoader({
    keyFor: (shift) => text(shift?.id).trim(),
    concurrency: 4,
    load: async (shift) => {
      const [dailyDistanceKm, yearlyDistanceKm] = await Promise.all([
        shift._resolved_daily_distance_km != null
          ? Promise.resolve(shift._resolved_daily_distance_km)
          : resolveShiftDailyDistanceKm(shift),
        shift._resolved_yearly_distance_km != null
          ? Promise.resolve(shift._resolved_yearly_distance_km)
          : resolveShiftYearlyDistanceKm(shift),
      ]);
      return { dailyDistanceKm, yearlyDistanceKm };
    },
    onLoaded: ({ dailyDistanceKm, yearlyDistanceKm }, shift) => {
      updateShiftDistanceDisplay(shift, dailyDistanceKm, yearlyDistanceKm);
    },
    onError: (error, shift) => {
      console.warn(
        `[elettra] Unable to resolve distances for shift ${text(shift?.id)}`,
        error
      );
    },
  });

  const hydrateShiftDistances = async (
    shifts = [],
    { rerenderAfter = false } = {}
  ) => {
    const pendingShifts = shifts.filter(
      (shift) =>
        shift &&
        (shift._resolved_daily_distance_km == null ||
          shift._resolved_yearly_distance_km == null) &&
        text(shift?.id).trim()
    );

    await shiftDistanceLoader.scheduleAll(pendingShifts);
    if (rerenderAfter && !disposed) renderCurrentView();
  };

  const shiftTableWrapper = shiftTable?.closest(".shift-table-wrapper");
  let shiftDistanceObserver = null;

  const shiftsForRows = (rows = []) => {
    const ids = new Set(
      rows.map((row) => text(row?.dataset?.id).trim()).filter(Boolean)
    );
    return allShifts.filter((shift) => ids.has(text(shift?.id)));
  };

  if (typeof globalThis.IntersectionObserver === "function") {
    shiftDistanceObserver = new globalThis.IntersectionObserver(
      (entries) => {
        const visibleRows = [];
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          shiftDistanceObserver.unobserve(entry.target);
          visibleRows.push(entry.target);
        });
        if (visibleRows.length) {
          void hydrateShiftDistances(shiftsForRows(visibleRows));
        }
      },
      {
        root: shiftTableWrapper ?? null,
        rootMargin: "80px 0px",
        threshold: 0,
      }
    );
  }

  const observeRenderedShiftDistances = () => {
    const shiftsById = new Map(
      allShifts.map((shift) => [text(shift?.id), shift])
    );
    const unresolvedRows = Array.from(
      shiftTbody?.querySelectorAll("tr[data-id]") ?? []
    ).filter((row) => {
      const shift = shiftsById.get(text(row.dataset.id));
      return shift && (
        shift._resolved_daily_distance_km == null ||
        shift._resolved_yearly_distance_km == null
      );
    });

    if (shiftDistanceObserver) {
      shiftDistanceObserver.disconnect();
      unresolvedRows.forEach((row) => shiftDistanceObserver.observe(row));
      return;
    }

    void hydrateShiftDistances(shiftsForRows(unresolvedRows.slice(0, 10)));
  };

  cleanupHandlers.push(() => {
    shiftDistanceObserver?.disconnect();
    shiftDistanceLoader.dispose();
  });

  const getSelectedShiftIds = () => [...selectedShiftIds];

  const refreshBusModelOverride = () => {
    if (!busModelOverride) return;
    const selectedIds = getSelectedShiftIds();

    let shiftModelId = "";
    for (const shift of allShifts) {
      if (!selectedIds.includes(text(shift?.id))) continue;
      shiftModelId = text(shift?._resolved_bus_model_id ?? "");
      if (shiftModelId) break;
    }

    const previousValue = busModelOverride.value;
    busModelOverride.innerHTML = "";

    if (!selectedIds.length) {
      const placeholder = document.createElement("option");
      placeholder.value = "";
      placeholder.disabled = true;
      placeholder.selected = true;
      placeholder.dataset.i18n = "simulation.select_shift_first";
      placeholder.textContent =
        t("simulation.select_shift_first") || "Select a vehicle block first…";
      busModelOverride.appendChild(placeholder);
      return;
    }

    for (const model of allUserModels) {
      if (!model?.id) continue;
      const modelId = text(model.id);
      // Full details are loaded asynchronously and include a generic vehicle
      // category. Keep the operator's model name stable in this selector.
      const label =
        text(model.name).trim() || resolveBusModelDisplayName(model) || modelId;
      const opt = document.createElement("option");
      opt.value = modelId;
      opt.textContent = label;
      busModelOverride.appendChild(opt);
    }

    if (previousValue && [...busModelOverride.options].some((o) => o.value === previousValue)) {
      busModelOverride.value = previousValue;
    } else if (shiftModelId && [...busModelOverride.options].some((o) => o.value === shiftModelId)) {
      busModelOverride.value = shiftModelId;
    } else if (busModelOverride.options.length) {
      busModelOverride.selectedIndex = 0;
    }
  };

  // ── Rebuild the charging-stations panel ───────────────────────────
  let rebuildSeq = 0;

  const abortActiveCandidateRequest = (preserveKey = "") => {
    if (!activeCandidateRequest || activeCandidateRequest.key === preserveKey) {
      return;
    }
    activeCandidateRequest.controller.abort();
    candidateLoader.delete(activeCandidateRequest.key);
    activeCandidateRequest = null;
  };

  const rebuildStopsTable = async () => {
    captureStationEdits();
    costOptions.hidden = true;
    updatePackCost();
    const mode = (modeSelect?.value ?? "").trim();
    const selectedIds = getSelectedShiftIds();
    const selectionKey = candidateLoader.keyFor(selectedIds);
    const seq = ++rebuildSeq;

    if (batteryCostGroup) {
      batteryCostGroup.hidden = mode !== "joint";
    }
    const sizingGroup = section.querySelector('[data-role="battery-sizing-group"]');
    sizingGroup.hidden = !['battery_only', 'joint'].includes(mode);
    section.querySelector('#var-battery-sizing-mode').disabled = sizingGroup.hidden;

    if (!mode) {
      abortActiveCandidateRequest();
      currentStops = [];
      currentStopsKey = "";
      renderStopsTable(stopsThead, stopsTbody, currentStops, mode);
      if (stopsHint) {
        const hasSelectedShifts = selectedIds.length > 0;
        setLocalizedText(stopsHint, () => hasSelectedShifts
          ? (t("simulation.configure_stations_missing_mode") ||
            "Select an optimization mode to configure charging stations.")
          : (t("simulation.configure_stations_missing_both") ||
            "Select at least one vehicle block and an optimization mode to configure charging stations."));
        stopsHint.hidden = false;
      }
      if (stopsWrapper) stopsWrapper.hidden = true;
      return;
    }

    if (!selectedIds.length) {
      abortActiveCandidateRequest();
      currentStops = [];
      currentStopsKey = "";
      renderStopsTable(stopsThead, stopsTbody, currentStops, mode);
      if (stopsHint) {
        setLocalizedText(stopsHint, () => t("simulation.configure_stations_missing_shifts") ||
          "Select at least one vehicle block to configure charging stations.");
        stopsHint.hidden = false;
      }
      if (stopsWrapper) stopsWrapper.hidden = true;
      return;
    }

    abortActiveCandidateRequest(selectionKey);

    if (currentStopsKey !== selectionKey) {
      if (stopsHint) {
        setLocalizedText(stopsHint, () => t("common.loading") || "Loading…");
        stopsHint.hidden = false;
      }
      renderStopsTable(stopsThead, stopsTbody, [], mode);
      if (stopsWrapper) stopsWrapper.hidden = true;

      let request = activeCandidateRequest;
      if (!request || request.key !== selectionKey) {
        const controller = new AbortController();
        request = {
          key: selectionKey,
          controller,
          promise: candidateLoader.load(selectedIds, {
            signal: controller.signal,
          }),
        };
        activeCandidateRequest = request;
      }

      try {
        const candidates = await request.promise;
        if (seq !== rebuildSeq || disposed) return;
        currentStops = candidates;
        currentStopsKey = selectionKey;
      } catch (error) {
        if (
          error?.name === "AbortError" ||
          seq !== rebuildSeq ||
          disposed
        ) {
          return;
        }
        currentStops = [];
        currentStopsKey = "";
        if (stopsHint) {
          setLocalizedText(stopsHint, () => error?.message ||
            t("simulation.no_stops_for_shifts") ||
            "Unable to load charging-stop candidates.");
          stopsHint.hidden = false;
        }
        if (stopsWrapper) stopsWrapper.hidden = true;
        renderStopsTable(stopsThead, stopsTbody, currentStops, mode);
        return;
      } finally {
        if (activeCandidateRequest?.promise === request.promise) {
          activeCandidateRequest = null;
        }
      }
    }

    if (seq !== rebuildSeq || disposed) return;

    if (currentStops.length) {
      if (stopsHint) stopsHint.hidden = true;
      if (stopsWrapper) stopsWrapper.hidden = false;
      renderStopsTable(stopsThead, stopsTbody, currentStops, mode);
      for (const row of stopsTbody.querySelectorAll('[data-stop-id]')) {
        const saved = stationEdits.get(row.dataset.stopId);
        if (!saved) continue;
        if (saved.sourceStation) {
          row.dataset.sourceStation = JSON.stringify(saved.sourceStation);
          row.querySelector('[data-field="num_slots"]').readOnly = !saved.cost_model && Boolean(saved.sourceStation.slot_costs_chf?.length);
        }
        row.querySelector('[type="checkbox"]').checked = saved.checked;
        row.querySelectorAll('[data-field]').forEach((input) => {
          if (saved.values[input.dataset.field] != null) {
            input.value = saved.values[input.dataset.field];
          }
        });
      }
      syncSelectAllCheckbox(stopsThead, stopsTbody);
      renderCostCards(costCards, currentStops, stationEdits);
      costOptions.hidden = false;
      updateCostCards();
    } else {
      if (stopsHint) {
        setLocalizedText(stopsHint, () => t("simulation.no_stops_for_shifts") ||
          "No stops found for the selected vehicle blocks.");
        stopsHint.hidden = false;
      }
      renderStopsTable(stopsThead, stopsTbody, currentStops, mode);
      if (stopsWrapper) stopsWrapper.hidden = true;
    }
  };

  // ── Load initial data ────────────────────────────────────────────
  if (isAuthenticated()) {
    try {
      // Shifts and bus models are paginated server-side — page through
      // them with their dedicated helpers (max page size 100) instead
      // of issuing a single request with limit=1000.
      const currentUserId = text(
        (await resolveUserId().catch(() => "")) || getCurrentUserId()
      ).trim();
      if (!currentUserId) {
        throw new Error("Unable to resolve current user.");
      }
      const [shifts, busesPayload, models] = await Promise.all([
        fetchAllShifts(),
        fetchAllBuses(),
        fetchAllBusModels({ userId: currentUserId }),
      ]);

      const buses = Array.isArray(busesPayload)
        ? busesPayload
        : (busesPayload?.items ?? busesPayload?.results ?? []);

      const userBuses =
        currentUserId && Array.isArray(buses)
          ? buses.filter((b) => b?.user_id === currentUserId)
          : (buses ?? []);

      const userModels =
        currentUserId && Array.isArray(models)
          ? models.filter((m) => text(m?.user_id) === currentUserId)
          : (models ?? []);

      const modelLabelsById = new Map(
        userModels.filter((model) => model?.id).map((model) => [
          text(model.id),
          { name: resolveBusModelDisplayName(model), key: resolveBusModelLabelI18nKey(model) },
        ])
      );

      const busToModelIdMap = new Map(
        userBuses
          .filter((b) => b?.id)
          .map((bus) => [text(bus.id), text(bus?.bus_model_id ?? "")])
      );

      allShifts = (Array.isArray(shifts) ? shifts : [])
        .map((shift) => {
          const busId = text(
            shift?.bus?.id ?? shift?.bus_id ?? shift?.busId ?? ""
          );
          const directModelId = text(
            shift?.bus?.bus_model_id ??
              shift?.bus_model_id ??
              shift?.busModelId ??
              ""
          );
          const resolvedModelId =
            directModelId || busToModelIdMap.get(busId) || "";
          const modelFromBus = modelLabelsById.get(busToModelIdMap.get(busId));
          const displayedModel = modelFromBus?.name ? modelFromBus : modelLabelsById.get(resolvedModelId);
          const dailyDistanceKm = extractShiftDistanceKm(shift);
          const yearlyDistanceKm = extractShiftYearlyDistanceKm(shift);

          return {
            ...shift,
            _resolved_bus_model: displayedModel?.name || shift?.bus_model_name || "",
            _resolved_bus_model_i18n_key: displayedModel?.key,
            _resolved_bus_model_id: resolvedModelId,
            _resolved_daily_distance_km: dailyDistanceKm,
            _resolved_daily_distance_label: formatShiftDistanceValue(
              dailyDistanceKm
            ),
            _resolved_yearly_distance_km: yearlyDistanceKm,
            _resolved_yearly_distance_label: formatShiftDistanceValue(
              yearlyDistanceKm
            ),
          };
        })
        .sort(compareShiftsByName);

      allUserModels = userModels;

      renderGtfsOptions();
      renderCurrentView();
      refreshBusModelOverride();

      if (options.prefill) {
        await applyPrefill(options.prefill);
      }
      weekdaySelect.disabled = false;
    } catch (error) {
      console.error("Failed to load form data", error);
      if (gtfsSelect) gtfsSelect.disabled = true;
      if (gtfsSummary) setLocalizedText(gtfsSummary, () => t('gtfs.load_error'));
      setFeedback(section, error?.message ?? "Failed to load form data.");
    }
  }

  // ── Prefill ──────────────────────────────────────────────────────
  async function applyPrefill(prefill = {}) {
    const {
      shiftIds,
      shiftId,
      optimizationMode,
      externalTempCelsius,
      occupancyPercent,
      heatingType,
      busModelId,
      batterySizingMode,
      fixedBatteryPacks,
      inputParams = {},
      chargingStations,
      name,
      dailyCycle = false,
      depotPeakShaving = false,
    } = prefill;
    section.querySelector('#var-daily-cycle').checked = dailyCycle;
    section.querySelector('#var-depot-peak-shaving').checked = depotPeakShaving;
    section.querySelector('#var-depot-peak-shaving').disabled = !dailyCycle;

    const normalizedName = normalizeOptimizationRunName(name);
    if (normalizedName && nameInput) {
      nameInput.value = normalizedName;
      clearNameValidation();
    }

    const normalizedShiftIds = (
      Array.isArray(shiftIds) && shiftIds.length ? shiftIds : [shiftId]
    )
      .map((id) => text(id).trim())
      .filter(Boolean);
    let reviewWeekday = false;

    if (normalizedShiftIds.length && shiftTbody) {
      const copiedShifts = allShifts.filter(shift => normalizedShiftIds.includes(text(shift.id)));
      if (copiedShifts.length !== new Set(normalizedShiftIds).size) duplicationError = true;
      const keys = new Set(copiedShifts.map(shiftDatasetKey));
      if (keys.size > 1 || keys.has(MIXED_GTFS_DATASETS)) {
        duplicationError = true;
        duplicationErrorMessage = () => t('gtfs.analysis_mixed_copy');
        setFeedback(section, duplicationErrorMessage);
        return;
      }
      if (keys.size === 1) {
        selectedGtfsKey = [...keys][0];
        renderGtfsOptions();
      }
      const weekday = copiedStudyWeekday(copiedShifts, inputParams.service_weekday);
      weekdaySelect.value = weekday.day;
      if (!weekday.day) copiedWeekdays = weekday.common;
      reviewWeekday = weekday.review;
      selectedShiftIds = new Set(normalizedShiftIds);
      renderCurrentView();

      const row = findRowById(shiftTbody, normalizedShiftIds[0]);
      if (row) {
        const checkbox = row.querySelector('input[type="checkbox"]');
        if (checkbox) {
          checkbox.checked = true;
          row.scrollIntoView({ block: "nearest" });
        }
      }
    }

    if (optimizationMode && modeSelect) modeSelect.value = optimizationMode;

    if (externalTempCelsius != null) {
      const tempInput = section.querySelector("#var-external-temp");
      if (tempInput) tempInput.value = externalTempCelsius;
    }

    if (occupancyPercent != null) {
      const occupancyInput = section.querySelector("#var-occupancy");
      if (occupancyInput) {
        if (![...occupancyInput.options].some(option => Number(option.value) === occupancyPercent)) {
          occupancyInput.add(new Option(`${occupancyPercent}%`, String(occupancyPercent)));
        }
        occupancyInput.value = occupancyPercent;
      }
    }

    if (heatingType) {
      const heatingSelect = section.querySelector("#var-heating-type");
      if (heatingSelect) {
        heatingSelect.value = normalizeAuxiliaryHeatingTypeForForm(heatingType);
      }
    }

    fillBatteryParams(historicalBatteryParams(inputParams), true);
    updateBatteryPreview();

    refreshBusModelOverride();

    if (busModelId && busModelOverride) {
      const normalizedBusModelId = text(busModelId).trim();
      if ([...busModelOverride.options].some((option) => option.value === normalizedBusModelId)) {
        busModelOverride.value = normalizedBusModelId;
      } else {
        duplicationError = true;
      }
    }

    if (batterySizingMode) {
      const batterySizingSelect = section.querySelector("#var-battery-sizing-mode");
      if (batterySizingSelect) {
        if (batterySizingMode === 'per_route') {
          const option = new Option(t('simulation.sizing_per_route'), 'per_route');
          option.dataset.i18n = 'simulation.sizing_per_route';
          batterySizingSelect.add(option);
        }
        batterySizingSelect.value = batterySizingMode;
      }
    }

    await rebuildStopsTable();
    if ((chargingStations ?? []).some(station => !currentStops.some(stop => stop.stop_id === station.stop_id))) duplicationError = true;
    renderCostCards(costCards, currentStops, new Map((chargingStations ?? []).map(station => [station.stop_id,
      {cost_model:station.cost_model ?? null, sourceStation:station}])));
    applyChargingStationPrefill({
      tbody: stopsTbody,
      thead: stopsThead,
      mode: text(modeSelect?.value).trim(),
      chargingStations,
    });
    updateCostCards();
    await updatePackCost();
    if (optimizationMode === 'charging_only') {
      fixedPacks.value = fixedBatteryPacks == null ? '' : String(fixedBatteryPacks);
      fixedPacksDefaultPending = false;
      syncFixedBatteryField();
    }
    updateBatteryPreview();
    if (duplicationError) setFeedback(section, () => t('simulation.duplicate_inputs_missing'));
    else if (reviewWeekday) setFeedback(section, () => t('simulation.service_day_copy_review'));
  }

  // ── Shift filter ─────────────────────────────────────────────────
  function renderGtfsOptions() {
    if (!gtfsSelect) return;
    gtfsCatalog = analysisDatasetCatalog(allShifts);
    const makeOption = (value, label) => {
      const option = new Option("", value);
      setLocalizedText(option, label);
      return option;
    };
    const options = gtfsCatalog.map(dataset => makeOption(datasetKey(dataset), () => datasetLabel(dataset, t)));
    for (const [key, label] of [[NO_GTFS_DATASET, 'gtfs.none'], [UNKNOWN_GTFS_DATASET, 'gtfs.unavailable']]) {
      if (allShifts.some(shift => shiftDatasetKey(shift) === key)) options.push(makeOption(key, () => t(label)));
    }
    if (!options.some(option => option.value === selectedGtfsKey)) selectedGtfsKey = options[0]?.value ?? '';
    gtfsSelect.replaceChildren(...(options.length ? options : [makeOption('', () => t('simulation.no_shifts_in_table'))]));
    gtfsSelect.value = selectedGtfsKey;
    gtfsSelect.disabled = !options.length;
    const dataset = gtfsCatalog.find(d => datasetKey(d) === selectedGtfsKey);
    setLocalizedText(gtfsSummary, () => dataset
      ? `${t('gtfs.validity')}: ${dateLabel(dataset.valid_from)}–${dateLabel(dataset.valid_to)}. ${t('gtfs.validity_help')}`
      : selectedGtfsKey === UNKNOWN_GTFS_DATASET ? t('gtfs.unavailable') : '');
    gtfsMixedWarning.hidden = !allShifts.some(shift => shiftDatasetKey(shift) === MIXED_GTFS_DATASETS);
    setLocalizedText(gtfsMixedWarning, () => t('gtfs.analysis_mixed_excluded'));
  }

  function shiftsInSelectedDataset() {
    return allShifts.filter(shift => shiftDatasetKey(shift) === selectedGtfsKey);
  }

  function filteredShifts() {
    const query = (shiftFilter?.value ?? "").toLowerCase().trim();
    const editionShifts = shiftsInSelectedDataset().filter(shift => runsOnWeekday(shift, weekdaySelect.value));
    return query
      ? editionShifts.filter(
          (s) =>
            text(s?.name).toLowerCase().includes(query) ||
            localizedShiftBusModel(s).toLowerCase().includes(query)
        )
      : editionShifts;
  }

  const handleGtfsChange = () => {
    selectedGtfsKey = gtfsSelect.value;
    copiedWeekdays = [];
    selectedShiftIds.clear();
    stopsTbody.replaceChildren();
    costCards.replaceChildren();
    stationEdits.clear();
    renderGtfsOptions();
    renderCurrentView();
    refreshBusModelOverride();
    void rebuildStopsTable();
  };
  gtfsSelect?.addEventListener('change', handleGtfsChange);
  cleanupHandlers.push(() => gtfsSelect?.removeEventListener('change', handleGtfsChange));

  const handleWeekdayChange = () => {
    const previousCount = selectedShiftIds.size;
    const ids = new Set(shiftsInSelectedDataset()
      .filter(shift => runsOnWeekday(shift, weekdaySelect.value))
      .map(shift => text(shift.id)));
    selectedShiftIds = new Set([...selectedShiftIds].filter(id => ids.has(id)));
    copiedWeekdays = [];
    renderCurrentView();
    if (previousCount !== selectedShiftIds.size) {
      refreshBusModelOverride();
      void rebuildStopsTable();
    }
    if (!duplicationError) {
      const feedback = previousCount === selectedShiftIds.size ? "" : () => t("simulation.service_day_selection_changed");
      setFeedback(section, feedback);
    }
  };
  weekdaySelect.addEventListener('change', handleWeekdayChange);
  cleanupHandlers.push(() => weekdaySelect.removeEventListener('change', handleWeekdayChange));

  function syncFilteredSelection() {
    if (!selectFilteredShifts) return;
    const filtered = filteredShifts();
    const selected = filtered.filter(shift => selectedShiftIds.has(text(shift.id))).length;
    selectFilteredShifts.disabled = !filtered.length;
    selectFilteredShifts.checked = filtered.length > 0 && selected === filtered.length;
    selectFilteredShifts.indeterminate = selected > 0 && selected < filtered.length;
  }

  function renderCurrentView() {
    for (const option of weekdaySelect.options) {
      if (option.value) option.disabled = !!copiedWeekdays.length && !copiedWeekdays.includes(option.value);
    }
    copiedWeekdayHelp.hidden = !copiedWeekdays.length;
    setLocalizedText(copiedWeekdayHelp, copiedWeekdays.length ? () => t("simulation.service_day_copy_choose") : "");
    const editionShifts = shiftsInSelectedDataset();
    const unknownCount = editionShifts.filter(shift => !compatibleWeekdays(shift)?.length).length;
    unverifiedWeekdays.hidden = !unknownCount;
    setLocalizedText(unverifiedWeekdays, unknownCount ? () => t("simulation.service_day_unknown_blocks", { count: unknownCount }) : "");
    const emptyKey = editionShifts.length && !weekdaySelect.value
      ? "simulation.service_day_select_first"
      : "simulation.no_shifts_in_table";
    const displayed = sortShifts(filteredShifts(), sortState);
    renderShiftRows(shiftTbody, displayed, {
      selectedIds: selectedShiftIds,
      emptyMessage: t(emptyKey),
    });
    if (!displayed.length) shiftTbody.rows[0].cells[0].dataset.i18n = emptyKey;
    displayed.forEach((shift, index) => {
      const row = shiftTbody.rows[index];
      setLocalizedText(row.cells[2], () => localizedShiftBusModel(shift, "—"));
      const pending = row.querySelector('[data-role="pending-elevation"]');
      if (pending) setLocalizedText(pending, () => t("simulation.pending_elevation", {count: shift.pending_elevation_profiles}));
    });
    updateSortHeaders(shiftTable, sortState);
    syncFilteredSelection();
    observeRenderedShiftDistances();
  }

  const handleSelectFiltered = () => {
    filteredShifts().forEach(shift => {
      const id = text(shift.id);
      if (selectFilteredShifts.checked) selectedShiftIds.add(id);
      else selectedShiftIds.delete(id);
    });
    renderCurrentView();
    refreshBusModelOverride();
    void rebuildStopsTable();
  };
  selectFilteredShifts?.addEventListener('change', handleSelectFiltered);
  cleanupHandlers.push(() => selectFilteredShifts?.removeEventListener('change', handleSelectFiltered));

  if (shiftFilter) {
    shiftFilter.addEventListener("input", renderCurrentView);
    cleanupHandlers.push(() =>
      shiftFilter.removeEventListener("input", renderCurrentView)
    );
  }

  const handleNameInput = () => {
    if (!nameInput) return;
    if (normalizeOptimizationRunName(nameInput.value)) {
      clearNameValidation();
      return;
    }

    nameInput.removeAttribute("aria-invalid");
    setNameFeedback("");
  };

  if (nameInput) {
    nameInput.addEventListener("input", handleNameInput);
    cleanupHandlers.push(() =>
      nameInput.removeEventListener("input", handleNameInput)
    );
  }

  // ── Shift checkbox & mode change → rebuild stops ─────────────────
  const handleSelectionChange = (event) => {
    const checkbox = event.target.closest('input[type="checkbox"]');
    const row = checkbox?.closest("tr[data-id]");
    const shiftId = text(row?.dataset?.id).trim();

    if (checkbox && shiftId) {
      if (checkbox.checked) {
        selectedShiftIds.add(shiftId);
      } else {
        selectedShiftIds.delete(shiftId);
      }
    }

    syncFilteredSelection();
    refreshBusModelOverride();
    rebuildStopsTable();
  };

  if (shiftTbody) {
    shiftTbody.addEventListener("change", handleSelectionChange);
    cleanupHandlers.push(() =>
      shiftTbody.removeEventListener("change", handleSelectionChange)
    );
  }

  if (modeSelect) {
    const handleModeChange = () => rebuildStopsTable();
    modeSelect.addEventListener("change", handleModeChange);
    cleanupHandlers.push(() =>
      modeSelect.removeEventListener("change", handleModeChange)
    );
  }

  const handleSortClick = (event) => {
    const button = event.target.closest("button[data-sort-key]");
    if (!button) return;

    const nextKey = text(button.dataset.sortKey).trim();
    if (!nextKey) return;

    sortState =
      sortState.key === nextKey
        ? {
            key: nextKey,
            direction: sortState.direction === "asc" ? "desc" : "asc",
          }
        : {
            key: nextKey,
            direction:
              nextKey === DEFAULT_SHIFT_SORT.key
                ? DEFAULT_SHIFT_SORT.direction
                : "asc",
          };

    renderCurrentView();
    if (nextKey === "distance" || nextKey === "yearly_distance") {
      void hydrateShiftDistances(filteredShifts(), { rerenderAfter: true });
    }
  };

  shiftTable?.querySelector("thead")?.addEventListener("click", handleSortClick);
  cleanupHandlers.push(() =>
    shiftTable
      ?.querySelector("thead")
      ?.removeEventListener("click", handleSortClick)
  );

  // ── Select-all / individual stop checkbox sync ─────────────────────
  const handleStopsTableChange = (e) => {
    const target = e.target;
    if (target.dataset.role === "select-all-stops") {
      const boxes = stopsTbody?.querySelectorAll('input[type="checkbox"]') ?? [];
      boxes.forEach((cb) => { cb.checked = target.checked; });
    } else if (target.type === "checkbox") {
      syncSelectAllCheckbox(stopsThead, stopsTbody);
    }
    updateCostCards();
  };

  if (stopsThead) {
    stopsThead.addEventListener("change", handleStopsTableChange);
    cleanupHandlers.push(() =>
      stopsThead.removeEventListener("change", handleStopsTableChange)
    );
  }
  if (stopsTbody) {
    stopsTbody.addEventListener("change", handleStopsTableChange);
    cleanupHandlers.push(() =>
      stopsTbody.removeEventListener("change", handleStopsTableChange)
    );
  }

  // ── Cancel ───────────────────────────────────────────────────────
  const handleCancel = () => {
    triggerPartialLoad("simulation-runs");
  };

  section.querySelectorAll('[data-action="cancel"]').forEach((btn) => {
    btn.addEventListener("click", handleCancel);
    cleanupHandlers.push(() =>
      btn.removeEventListener("click", handleCancel)
    );
  });

  let clearFieldProblem = () => {};
  const showFieldProblem = (field, message) => {
    clearFieldProblem();
    for (let parent = field.parentElement; parent && parent !== form; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
    const feedback = document.createElement('p');
    feedback.id = 'evaluation-field-problem';
    feedback.className = 'form-feedback';
    feedback.dataset.tone = 'error';
    feedback.setAttribute('role', 'alert');
    setLocalizedText(feedback, message);
    field.insertAdjacentElement('afterend', feedback);
    if (field === fixedPacks) fixedPacksFeedback.hidden = true;
    const describedBy = field.getAttribute('aria-describedby');
    field.setAttribute('aria-describedby', [describedBy, feedback.id].filter(Boolean).join(' '));
    field.setAttribute('aria-invalid', 'true');
    const focusTarget = field.disabled ? field.parentElement : field;
    if (field.disabled) focusTarget.setAttribute('tabindex', '-1');
    focusTarget.focus({ preventScroll: true });
    focusTarget.scrollIntoView({ block: 'center', behavior: 'instant' });
    clearFieldProblem = () => {
      feedback.remove();
      if (field === fixedPacks) syncFixedBatteryField();
      else field.removeAttribute('aria-invalid');
      if (describedBy === null) field.removeAttribute('aria-describedby');
      else field.setAttribute('aria-describedby', describedBy);
      field.removeEventListener('input', clearFieldProblem);
      field.removeEventListener('change', clearFieldProblem);
      clearFieldProblem = () => {};
    };
    field.addEventListener('input', clearFieldProblem);
    field.addEventListener('change', clearFieldProblem);
  };
  cleanupHandlers.push(() => clearFieldProblem());

  // ── Submit ───────────────────────────────────────────────────────
  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitting || disposed) return;
    if (duplicationError) {
      setFeedback(section, duplicationErrorMessage || (() => t('simulation.duplicate_inputs_missing')));
      return;
    }
    setFeedback(section, "");
    clearNameValidation();

    const formData = new FormData(form);
    const name = normalizeOptimizationRunName(formData.get("name"));

    if (nameInput) {
      nameInput.value = name;
    }

    clearFieldProblem();
    const selectedShiftIds = getSelectedShiftIds();
    const serviceWeekday = weekdaySelect.value;
    const optimizationMode = text(formData.get('optimization_mode') ?? '').trim();
    const busModelId = text(formData.get('bus_model_id') ?? '').trim();
    const problems = new Map();
    if (!name) problems.set(nameInput, () => t('simulation.name_required'));
    if (!serviceWeekday) problems.set(weekdaySelect, () => t('simulation.day_required'));
    if (!selectedShiftIds.length) problems.set(shiftFilter, () => t('simulation.shift_required'));
    if (allShifts.some(shift => selectedShiftIds.includes(text(shift.id)) && shiftDatasetKey(shift) !== selectedGtfsKey)) {
      problems.set(gtfsSelect, () => t('gtfs.analysis_one_dataset'));
    }
    if (serviceWeekday && allShifts.some(shift => selectedShiftIds.includes(text(shift.id)) && !runsOnWeekday(shift, serviceWeekday))) {
      problems.set(weekdaySelect, () => t('simulation.service_day_copy_review'));
    }
    if (!busModelId) problems.set(busModelOverride, () => t('simulation.bus_model_required'));
    if (!optimizationMode) problems.set(modeSelect, () => t('simulation.mode_required'));
    if (!syncFixedBatteryField()) problems.set(fixedPacks, fixedPacks.validationMessage || fixedPacksHelp.textContent);
    // Include native range/step/required checks even though the form uses novalidate.
    // Collapsed advanced costs are checked; unused station rows are not submitted.
    for (const field of form.querySelectorAll('input, select')) {
      if (field.disabled || field.closest('[hidden]')) continue;
      const row = field.closest('[data-stop-id]');
      if (row && !row.querySelector('[type="checkbox"]')?.checked) continue;
      if (field.type === 'number') field.required = field.dataset.field !== 'max_power_per_slot_kw';
      if (!field.validity.valid && !problems.has(field)) problems.set(field, field.validationMessage);
    }
    const firstProblem = [...form.querySelectorAll('input, select')].find(field => problems.has(field));
    if (firstProblem) {
      showFieldProblem(firstProblem, problems.get(firstProblem));
      return;
    }

    const externalTemp = Number(formData.get("external_temp_celsius") ?? 15);
    const occupancy = Number(formData.get("occupancy_percent") ?? 50);
    const heatingType =
      text(formData.get("auxiliary_heating_type") ?? "default").trim() ||
      "default";
    const batteryParams = updateBatteryPreview();
    if (!batteryParams) { form.elements.usable_capacity_fraction.reportValidity(); return; }

    const chargingStations = collectChargingStations(
      stopsTbody,
      optimizationMode
    );

    if (annualCopy && (
      busModelId !== options.prefill.busModelId
      || selectedShiftIds.length !== options.prefill.shiftIds.length
      || options.prefill.shiftIds.some((id) => !selectedShiftIds.includes(id))
    )) {
      setFeedback(section, () => t("simulation.prediction_model_annual_keep_fleet"));
      return;
    }

    const predictionParams = {
      ...options.prefill?.predictionParams,
      external_temp_celsius: externalTemp,
      occupancy_percent: occupancy,
      auxiliary_heating_type: heatingType,
      quantiles: options.prefill?.predictionParams?.quantiles ?? DEFAULT_PREDICTION_QUANTILES,
    };

    const payload = {
      name,
      mode: optimizationMode,
      consumption_basis: "mean",
      evaluate_both_bases: true,
      daily_cycle: section.querySelector('#var-daily-cycle').checked,
      depot_peak_shaving: section.querySelector('#var-daily-cycle').checked && section.querySelector('#var-depot-peak-shaving').checked,
      lock_entire_dwell: true,
      shift_ids: selectedShiftIds,
      service_weekday: serviceWeekday,
      bus_model_id: busModelId,
      prediction_params: predictionParams,
      auxiliary_heating_type: heatingType,
      charging_stations: chargingStations,
      solver_name: "highs",
      max_solver_time_seconds: 300,
      ...copiedSettings,
      ...batteryParams,
    };

    if (optimizationMode === "charging_only") {
      payload.fixed_battery_packs = Number(fixedPacks.value);
    }

    if (optimizationMode === "joint") {
      await updatePackCost();
      const model=allUserModels.find(m=>String(m.id)===busModelOverride.value);
      if (model?.specs?.battery_pack_cost_chf == null || !Number.isFinite(Number(model.specs.battery_pack_cost_chf)) || Number(model.specs.battery_pack_cost_chf) < 0) {
        showFieldProblem(busModelOverride, () => t('simulation.cost_bus_pack_missing'));
        return;
      }
    }
    if (['battery_only', 'joint'].includes(optimizationMode)) {
      payload.battery_sizing_mode =
        text(formData.get("battery_sizing_mode") ?? "per_bus").trim() ||
        "per_bus";
    }

    if (payload.charging_stations.some(station=>Object.entries(station.cost_model ?? {}).some(([key,value])=>key.endsWith('chf') && (!Number.isFinite(value) || value < 0)))) {
      setFeedback(section,() => t('simulation.cost_invalid'));
      costOptions.open=true;
      return;
    }
    submitting = true;
    const submitBtn = form?.querySelector('[type="submit"]');

    try {
      if (!await confirmEvaluation(name, selectedShiftIds.length)) return;
      if (submitBtn) submitBtn.disabled = true;
      progress.start({ name, count: selectedShiftIds.length, optimizationMode,
        modeLabel: modeSelect.selectedOptions[0].textContent });

      const response = await createOptimizationRun(payload, { onProgress: progress.preparation });
      if (disposed) return;

      const runId = response?.id ?? response?.optimization_run_id ?? "";
      if (!runId) {
        console.error("[elettra] optimization response has no run ID:", response);
        hideProgress();
        setFeedback(
          section,
          t("simulation.no_run_ids") ||
            "Evaluation submitted but no run IDs returned."
        );
        return;
      }

      saveRunIds([runId]);

      const basisRunIds = response?.basis_run_ids ?? { mean: runId };
      progress.submitted(basisRunIds);
      const runIds = [...new Set([runId, ...Object.values(basisRunIds)].filter(Boolean))];
      const completedRuns = await Promise.all(runIds.map((id) =>
        waitForOptimizationCompletion(id, {
          signal: completionController.signal,
          onUpdate: (run) => {
            const basis = Object.keys(basisRunIds).find((key) => basisRunIds[key] === id);
            if (basis === "mean" || basis === "aggregate_q95") progress.update(basis, run);
          },
        })
      ));
      if (disposed) return;
      // Prefer Mean, but still open a completed Q95 result if only Mean failed.
      // A completed, infeasible evaluation also has useful diagnostic results.
      const resultIndex = completedRuns.findIndex((run) =>
        ["completed", "done"].includes(text(run?.status).trim().toLowerCase())
      );

      hideProgress();

      const annualBasis = options.prefill?.consumptionBasis === "aggregate_q95" ? "aggregate_q95" : "mean";
      const annualBaseId = basisRunIds[annualBasis];
      const annualBaseRun = completedRuns[runIds.indexOf(annualBaseId)];
      const canStartAnnualCopy = annualCopy
        && annualBaseRun?.results?.integrity_audit?.yearly_eligible === true
        && annualBaseRun.results.electrification_feasible === true;
      if (canStartAnnualCopy) {
        triggerPartialLoad("create-yearly-analysis", { prefill: {
          ...annualCopy,
          optimizationRunId: annualBaseId,
        }, copyWithCurrentModel: true });
      } else if (resultIndex >= 0) {
        triggerPartialLoad("simulation-results", {
          runId: runIds[resultIndex],
          simulationName: completedRuns[resultIndex]?.name || name,
          busModelId,
          annualCopySizingFailed: Boolean(annualCopy),
        });
      } else {
        triggerPartialLoad("simulation-runs", {
          flashMessage: t("simulation.finished_with_failures", {
            failed: completedRuns.length, total: completedRuns.length,
          }),
        });
      }
    } catch (error) {
      if (disposed) return;
      console.error("Failed to submit evaluation", error);
      hideProgress();
      setFeedback(section, error?.message ?? "Failed to submit evaluation.");
    } finally {
      submitting = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  };

  if (form) {
    form.addEventListener("submit", handleSubmit);
    cleanupHandlers.push(() =>
      form.removeEventListener("submit", handleSubmit)
    );
  }

  return () => {
    disposed = true;
    completionController.abort();
    abortActiveCandidateRequest();
    candidateLoader.clear();
    cleanupHandlers.forEach((handler) => handler());
  };
};
