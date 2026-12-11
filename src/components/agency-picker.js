import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { fetchAgencyNetworkPreview } from '../api/gtfs.js';
import { loadPublicAgencies } from '../api/public-agencies.js';
import { buildCartoVoyagerTileUrl, getCartoApiKey } from '../config/carto.js';
import { I18N_CHANGE_EVENT, t } from '../i18n/index.js';
import { normalizeAgencyNetworkLines } from '../utils/agency-network-preview.js';
import fieldTemplate from './agency-picker-field.html?raw';
import previewTemplate from './agency-picker-preview.html?raw';

const networkPreviewCache = new Map();
const NETWORK_PREVIEW_COLORS = [
  "#007f86",
  "#1d4e89",
  "#c35a21",
  "#6c4da8",
  "#2e7d4f",
  "#b33a5b",
];

const routeColor = (value, index) => {
  const normalized = String(value ?? "")
    .trim()
    .replace(/^#/, "");
  if (/^[0-9a-f]{6}$/i.test(normalized) && normalized.toLowerCase() !== "ffffff") {
    return `#${normalized}`;
  }
  return NETWORK_PREVIEW_COLORS[index % NETWORK_PREVIEW_COLORS.length];
};

const setNetworkPreviewState = (preview, state) => {
  if (!preview) return;
  preview.dataset.state = state;
  preview.setAttribute("aria-busy", state === "loading" ? "true" : "false");
  preview.querySelectorAll("[data-preview-state]").forEach((element) => {
    element.hidden = element.dataset.previewState !== state;
  });
};

const createNetworkPreviewMap = (preview) => {
  const canvas = preview?.querySelector(
    '[data-role="agency-network-preview-map"]'
  );
  let map = null;
  let routesLayer = null;

  const ensureMap = () => {
    if (map || !canvas) return map;
    map = L.map(canvas, {
      attributionControl: false,
      boxZoom: false,
      doubleClickZoom: false,
      dragging: false,
      keyboard: false,
      scrollWheelZoom: false,
      touchZoom: false,
      zoomControl: false,
    });
    routesLayer = L.layerGroup().addTo(map);

    const createdMap = map;
    getCartoApiKey()
      .then((apiKey) => {
        if (apiKey && map === createdMap) {
          L.tileLayer(buildCartoVoyagerTileUrl(apiKey), {
            maxZoom: 19,
          }).addTo(createdMap);
        }
      })
      .catch((error) => {
        console.warn("Unable to load the agency preview basemap", error);
      });
    return map;
  };

  return {
    clear() {
      routesLayer?.clearLayers();
    },
    destroy() {
      map?.remove();
      map = null;
      routesLayer = null;
    },
    render(lines) {
      const currentMap = ensureMap();
      if (!currentMap || !routesLayer) return;
      routesLayer.clearLayers();
      const bounds = [];
      lines.forEach((line, index) => {
        const coordinates = line.points.map(({ lat, lon }) => [lat, lon]);
        bounds.push(...coordinates);
        const polyline = L.polyline(coordinates, {
          color: routeColor(line.color, index),
          opacity: 0.88,
          weight: 4,
        }).addTo(routesLayer);
        if (line.label) {
          const label = document.createElement('span');
          label.textContent = line.label;
          polyline.bindTooltip(label, { sticky: true });
        }
      });
      currentMap.invalidateSize();
      currentMap.fitBounds(bounds, { padding: [16, 16], maxZoom: 13 });
    },
  };
};

const clearNetworkPreview = (preview, networkMap) => {
  networkMap?.clear();
  setNetworkPreviewState(preview, "idle");
};

const renderNetworkPreview = (
  preview,
  payload,
  fallbackAgencyName = "",
  networkMap
) => {
  const mapCanvas = preview?.querySelector(
    '[data-role="agency-network-preview-map"]'
  );
  const summary = preview?.querySelector(
    '[data-role="agency-network-preview-summary"]'
  );
  const routeList = preview?.querySelector(
    '[data-role="agency-network-preview-routes"]'
  );
  if (!preview || !mapCanvas || !summary || !routeList) return false;

  const lines = normalizeAgencyNetworkLines(payload?.lines).sort((left, right) =>
    String(left.label ?? "").localeCompare(String(right.label ?? ""), undefined, {
      numeric: true,
      sensitivity: "base",
    })
  );
  if (!lines.length) {
    networkMap?.clear();
    setNetworkPreviewState(preview, "empty");
    return false;
  }

  routeList.replaceChildren();
  lines.forEach((line, index) => {
    const badge = document.createElement("span");
    badge.className = "agency-network-preview__route";
    badge.style.setProperty("--route-color", routeColor(line.color, index));
    badge.textContent = line.label || "–";
    routeList.append(badge);
  });

  const agencyName = payload?.agency_name || fallbackAgencyName;
  summary.textContent = agencyName;
  mapCanvas.setAttribute(
    "aria-label",
    t("register.network_preview_map_label", { company: agencyName })
  );
  preview._networkPreviewPayload = payload;
  preview._networkPreviewAgencyName = fallbackAgencyName;
  setNetworkPreviewState(preview, "ready");
  networkMap?.render(lines);
  return true;
};

// Filter agencies based on search term
const filterAgencies = (agencies, searchTerm) => {
  if (!searchTerm || searchTerm.length < 1) {
    return agencies.slice(0, 10); // Show first 10 when empty or short query
  }

  const term = searchTerm.toLowerCase();
  return agencies
    .filter((agency) => {
      const name = (agency.agency_name || "").toLowerCase();
      const gtfsId = (agency.gtfs_agency_id || "").toLowerCase();
      return name.includes(term) || gtfsId.includes(term);
    })
    .slice(0, 10); // Limit to 10 results
};

// Render autocomplete dropdown
const renderAgencyDropdown = (list, agencies, onSelect) => {
  list.innerHTML = "";

  if (agencies.length === 0) {
    const li = document.createElement("li");
    li.className = "autocomplete-item autocomplete-empty";
    li.textContent = t("register.no_agencies");
    list.appendChild(li);
    return;
  }

  agencies.forEach((agency, index) => {
    const li = document.createElement("li");
    li.className = "autocomplete-item";
    li.id = `${list.id}-${index}`;
    li.setAttribute("role", "option"); li.setAttribute("aria-selected", "false");
    li.addEventListener("mousedown", event => event.preventDefault());
    // Use 'id' (UUID) for company_id, and agency_name for display
    li.dataset.agencyId = agency.id || ""; // UUID for registration
    li.dataset.agencyName = agency.agency_name || "";
    li.textContent = agency.agency_name || t("register.unknown_agency");
    li.setAttribute("aria-label", li.textContent);
    li.addEventListener("click", () => onSelect(agency));
    list.appendChild(li);
  });
};

export function initializeAgencyPicker(container, {
  loadAgencies = loadPublicAgencies,
  includeAgency = () => true,
  onChange = () => {},
  emptyKey = 'register.no_agencies',
} = {}) {
  const field = container.querySelector('[data-agency-input]');
  const inputId = field.dataset.agencyInput;
  field.innerHTML = fieldTemplate.replaceAll('AGENCY_INPUT_ID', inputId);
  const input = field.querySelector('[role="combobox"]');
  const hiddenInput = field.querySelector('[name="agency_id"]');
  const dropdown = container.querySelector('[data-role="agency-dropdown"]');
  const list = container.querySelector('[data-role="agency-list"]');
  const preview = container.querySelector('[data-role="agency-network-preview"]');
  const status = container.querySelector('[data-role="agency-directory-status"]');
  const message = container.querySelector('[data-role="agency-directory-message"]');
  const retry = container.querySelector('[data-role="agency-directory-retry"]');
  const spinner = container.querySelector('[data-role="agency-directory-spinner"]');
  preview.innerHTML = previewTemplate;
  for (const template of [field, preview]) {
    for (const element of template.querySelectorAll('[data-i18n]')) element.textContent = t(element.dataset.i18n);
  }
  input.placeholder = t('workspace.search_company');
  list.setAttribute('aria-label', t('register.agency'));
  const networkMap = createNetworkPreviewMap(preview);
  const lifetime = new AbortController();
  const valid = () => !lifetime.signal.aborted && container.isConnected;
  const listen = (node, type, callback) => node.addEventListener(type, callback, { signal: lifetime.signal });
  let catalog = [], agencies = null, loading = false, failure = null, formLocked = false;
  let selectedIndex = -1, selectedAgencyId = "", previewController, blurTimer, retryTimer;
  const syncDisabled = (locked = formLocked) => {
    formLocked = locked;
    if (!valid()) return;
    const seconds = Math.max(0, Math.ceil(((failure?.retryAt || 0) - Date.now()) / 1000));
    input.disabled = formLocked || loading || !agencies?.length;
    input.setAttribute('aria-busy', String(loading));
    status.hidden = !loading && !failure && Boolean(agencies?.length);
    spinner.hidden = !loading;
    spinner.setAttribute('aria-label', t('common.loading_data'));
    message.textContent = loading ? '' : failure
      ? t(seconds ? 'register.agency_retry_after' : 'register.agency_load_error', { seconds })
      : agencies?.length === 0 ? t(emptyKey) : '';
    retry.hidden = !failure;
    retry.disabled = formLocked || loading || seconds > 0;
    if (!seconds) clearInterval(retryTimer);
  };
  const hideDropdown = () => {
    dropdown.hidden = true; selectedIndex = -1;
    input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant');
  };
  const loadDirectory = async () => {
    if (!valid() || loading || formLocked) return;
    loading = true; failure = null; syncDisabled();
    try {
      const result = await loadAgencies({ signal: lifetime.signal });
      if (!valid()) return;
      catalog = result;
      agencies = catalog.filter(includeAgency);
    } catch (error) {
      if (!valid()) return;
      failure = { retryAt: error.retryAt || 0 };
      if (failure.retryAt > Date.now()) retryTimer = setInterval(() => syncDisabled(), 250);
    } finally { if (valid()) { loading = false; syncDisabled(); } }
  };
  const loadNetworkPreview = async agency => {
    const agencyId = agency.id;
    selectedAgencyId = agencyId; previewController?.abort();
    previewController = new AbortController();
    setNetworkPreviewState(preview, 'loading');
    try {
      let payload = networkPreviewCache.get(agencyId);
      if (!payload) payload = await fetchAgencyNetworkPreview(agencyId, { signal: previewController.signal });
      if (!valid() || selectedAgencyId !== agencyId) return;
      networkPreviewCache.set(agencyId, payload);
      renderNetworkPreview(preview, payload, agency.agency_name, networkMap);
    } catch (error) {
      if (!valid() || error?.name === 'AbortError' || selectedAgencyId !== agencyId) return;
      setNetworkPreviewState(preview, 'error');
    }
  };
  const selectAgency = agency => {
    if (!valid() || formLocked) return;
    input.value = agency.agency_name || '';
    hiddenInput.value = agency.id; input.dataset.agencyId = agency.id;
    hideDropdown(); onChange(agency.id); void loadNetworkPreview(agency);
  };
  const updateDropdown = term => {
    if (!valid() || formLocked || !agencies?.length) return;
    selectedIndex = -1; input.removeAttribute('aria-activedescendant');
    renderAgencyDropdown(list, filterAgencies(agencies, term), selectAgency);
    dropdown.hidden = false; input.setAttribute('aria-expanded', 'true');
  };
  const clearSelection = () => {
    hiddenInput.value = ''; input.dataset.agencyId = ''; selectedAgencyId = '';
    previewController?.abort(); clearNetworkPreview(preview, networkMap);
    onChange('');
  };
  listen(input, 'input', () => { clearSelection(); updateDropdown(input.value); });
  listen(input, 'focus', () => { clearTimeout(blurTimer); updateDropdown(input.value); });
  listen(input, 'blur', () => {
    blurTimer = setTimeout(() => { if (valid()) { hideDropdown(); if (!hiddenInput.value) input.value = ''; } }, 200);
  });
  listen(input, 'keydown', event => {
    const items = [...list.querySelectorAll('.autocomplete-item:not(.autocomplete-empty)')];
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      if (dropdown.hidden) { updateDropdown(input.value); return; }
      selectedIndex = event.key === 'ArrowDown' ? Math.min(selectedIndex + 1, items.length - 1) : Math.max(selectedIndex - 1, 0);
      items.forEach((item, index) => {
        item.classList.toggle('highlighted', index === selectedIndex);
        item.setAttribute('aria-selected', String(index === selectedIndex));
      });
      if (items[selectedIndex]) input.setAttribute('aria-activedescendant', items[selectedIndex].id);
    } else if (event.key === 'Enter' && !dropdown.hidden) {
      event.preventDefault();
      const agency = agencies?.find(row => row.id === items[selectedIndex]?.dataset.agencyId);
      if (agency) selectAgency(agency);
    } else if (event.key === 'Escape') hideDropdown();
  });
  listen(retry, 'click', () => { if (!retry.disabled) void loadDirectory(); });
  listen(document, I18N_CHANGE_EVENT, () => {
    syncDisabled();
    if (!dropdown.hidden) updateDropdown(input.value);
    if (preview?.dataset.state === 'ready' && preview._networkPreviewPayload) {
      renderNetworkPreview(preview, preview._networkPreviewPayload, preview._networkPreviewAgencyName, networkMap);
    }
  });
  void loadDirectory();
  return {
    syncDisabled,
    refresh() {
      agencies = catalog.filter(includeAgency);
      if (hiddenInput.value && !agencies.some(agency => agency.id === hiddenInput.value)) {
        input.value = '';
        clearSelection();
        hideDropdown();
      }
      syncDisabled();
    },
    reset() {
      input.value = '';
      clearSelection();
      hideDropdown();
      agencies = catalog.filter(includeAgency);
      syncDisabled();
    },
    destroy() {
      lifetime.abort(); clearTimeout(blurTimer); clearInterval(retryTimer);
      selectedAgencyId = ''; previewController?.abort(); networkMap.destroy();
    },
  };
}
