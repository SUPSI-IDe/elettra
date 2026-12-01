import L from "leaflet";
import "leaflet/dist/leaflet.css";

import { AuthApiError, registerUser } from "../../api/auth";
import {
  fetchAgencyNetworkPreview,
} from "../../api/gtfs";
import { loadPublicAgencies } from "../../api/public-agencies.js";
import { triggerPartialLoad } from "../../events";
import {
  buildCartoVoyagerTileUrl,
  getCartoApiKey,
} from "../../config/carto.js";
import { I18N_CHANGE_EVENT, t } from "../../i18n";
import { normalizeAgencyNetworkLines } from "../../utils/agency-network-preview";
import { meetsPasswordMinimumLength } from "../../utils/password-policy";
import { createTurnstileWidget } from "../../utils/turnstile-widget.js";

const CAPTCHA_ERROR_KEYS = {
  captcha_required: "captcha.required",
  captcha_invalid: "captcha.error",
  captcha_expired_or_duplicate: "captcha.expired",
  captcha_unavailable: "captcha.unavailable",
};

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
    li.id = `register-agency-option-${index}`;
    li.setAttribute("role", "option"); li.setAttribute("aria-selected", "false");
    li.addEventListener("mousedown", event => event.preventDefault());
    // Use 'id' (UUID) for company_id, and agency_name for display
    li.dataset.agencyId = agency.id || ""; // UUID for registration
    li.dataset.agencyName = agency.agency_name || "";
    li.textContent = agency.agency_name || t("register.unknown_agency");
    li.addEventListener("click", () => onSelect(agency));
    list.appendChild(li);
  });
};

// Show feedback message
const showFeedback = (element, message, tone, translationKey = null) => {
  if (!element) return;
  element.textContent = message;
  element.dataset.tone = tone;
  element.hidden = false;
  if (translationKey) element.dataset.i18n = translationKey;
  else delete element.dataset.i18n;
};

// Hide feedback message
const hideFeedback = (element) => {
  if (!element) return;
  element.hidden = true;
};

// Set loading state
const setLoading = (form, isLoading, lockInputs = isLoading) => {
  const spinner = form.querySelector('[type="submit"] .spinner');
  const inputs = form.querySelectorAll("input");

  if (spinner) {
    spinner.hidden = !isLoading;
  }

  inputs.forEach((input) => {
    input.disabled = lockInputs;
  });
};

// Handle registration form submission
const handleRegister = async (form, feedback, context) => {
  const formData = new FormData(form);
  const firstName = formData.get("first_name")?.toString().trim();
  const lastName = formData.get("last_name")?.toString().trim();
  const email = formData.get("email")?.toString().trim();
  const companyId = formData.get("agency_id")?.toString().trim(); // This is the UUID
  const password = formData.get("password")?.toString();
  const confirmPassword = formData.get("confirm_password")?.toString();

  // Validation
  if (!firstName || !lastName) {
    showFeedback(feedback, t("register.name_required"), "error", "register.name_required");
    return;
  }

  if (!email || !password) {
    showFeedback(feedback, t("register.email_password_required"), "error", "register.email_password_required");
    return;
  }

  if (!companyId) {
    showFeedback(feedback, t("register.company_required"), "error", "register.company_required");
    return;
  }

  if (password !== confirmPassword) {
    showFeedback(feedback, t("register.passwords_mismatch"), "error", "register.passwords_mismatch");
    return;
  }

  if (!meetsPasswordMinimumLength(password)) {
    showFeedback(feedback, t("register.password_too_short"), "error", "register.password_too_short");
    return;
  }

  const captchaToken = context.captcha.getToken();
  if (!captchaToken) {
    showFeedback(feedback, t("captcha.required"), "error", "captcha.required");
    feedback?.focus();
    return;
  }

  hideFeedback(feedback);
  context.setPending(true);

  // Combine first and last name into full_name as expected by the API
  const fullName = `${firstName} ${lastName}`;

  try {
    await registerUser({
      full_name: fullName,
      email,
      password,
      company_id: companyId,
      captcha_token: captchaToken,
    }, { signal: context.signal });

    if (!context.isActive()) return;
    context.succeed();

    showFeedback(
      feedback,
      t("register.success"),
      "success",
      "register.success",
    );

  } catch (error) {
    if (!context.isActive()) return;
    const translationKey = Object.hasOwn(CAPTCHA_ERROR_KEYS, error?.code)
      ? CAPTCHA_ERROR_KEYS[error.code]
      : (error instanceof AuthApiError ? null : "register.error");
    showFeedback(
      feedback,
      translationKey ? t(translationKey)
        : (error instanceof AuthApiError ? error.message : t("register.error")),
      "error",
      translationKey,
    );
    feedback?.focus();
    // Any failed submission may already have redeemed its token. Keep the
    // account fields but require a new challenge before sending another one.
    void context.captcha.reset();
  } finally {
    if (context.isActive()) context.setPending(false);
  }
};

// Toggle password visibility
const setupPasswordToggles = (form) => {
  const toggleBtns = form.querySelectorAll(".toggle-password");

  toggleBtns.forEach((toggleBtn) => {
    const targetId = toggleBtn.dataset.target;
    const passwordInput = form.querySelector(`#${targetId}`);

    if (!passwordInput) return;

    const eyeOpen = toggleBtn.querySelector(".eye-open");
    const eyeClosed = toggleBtn.querySelector(".eye-closed");

    toggleBtn.addEventListener("click", () => {
      const isPassword = passwordInput.type === "password";
      passwordInput.type = isPassword ? "text" : "password";

      if (eyeOpen) eyeOpen.hidden = !isPassword;
      if (eyeClosed) eyeClosed.hidden = isPassword;
    });
  });
};

// Setup agency autocomplete with an immediately available cleanup function.
const setupAgencyAutocomplete = (container) => {
  const input = container.querySelector("#register-agency");
  const hiddenInput = container.querySelector("#register-agency-id");
  const dropdown = container.querySelector('[data-role="agency-dropdown"]');
  const list = container.querySelector('[data-role="agency-list"]');
  const preview = container.querySelector('[data-role="agency-network-preview"]');
  const status = container.querySelector('[data-role="agency-directory-status"]');
  const message = container.querySelector('[data-role="agency-directory-message"]');
  const retry = container.querySelector('[data-role="agency-directory-retry"]');
  const spinner = container.querySelector('[data-role="agency-directory-spinner"]');
  const networkMap = createNetworkPreviewMap(preview);
  const lifetime = new AbortController();
  const valid = () => !lifetime.signal.aborted && container.isConnected;
  const listen = (node, type, callback) => node.addEventListener(type, callback, { signal: lifetime.signal });
  let agencies = null, loading = false, failure = null, formLocked = false;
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
      : agencies?.length === 0 ? t('register.no_agencies') : '';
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
      const result = await loadPublicAgencies({ signal: lifetime.signal });
      if (!valid()) return;
      agencies = result;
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
    hideDropdown(); void loadNetworkPreview(agency);
  };
  const updateDropdown = term => {
    if (!valid() || formLocked || !agencies?.length) return;
    selectedIndex = -1; input.removeAttribute('aria-activedescendant');
    renderAgencyDropdown(list, filterAgencies(agencies, term), selectAgency);
    dropdown.hidden = false; input.setAttribute('aria-expanded', 'true');
  };
  listen(input, 'input', () => {
    hiddenInput.value = ''; input.dataset.agencyId = ''; selectedAgencyId = '';
    previewController?.abort(); clearNetworkPreview(preview, networkMap);
    updateDropdown(input.value);
  });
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
    destroy() {
      lifetime.abort(); clearTimeout(blurTimer); clearInterval(retryTimer);
      selectedAgencyId = ''; previewController?.abort(); networkMap.destroy();
    },
  };
};

// Initialize registration page
export const initializeRegister = (container, options = {}) => {
  const form = container.querySelector('[data-form="register"]');
  const feedback = container.querySelector('[data-role="register-feedback"]');
  const backBtn = container.querySelector('[data-action="back-to-landing"]');
  const loginLink = container.querySelector('[data-action="go-to-login"]');

  if (!form) {
    console.warn("Register form not found");
    return;
  }

  const submitButton = form.querySelector('[type="submit"]');
  const captchaHost = form.querySelector('[data-role="register-captcha"]');
  const requestController = new AbortController();
  let destroyed = false;
  let submitting = false;
  let completed = false;
  let redirectTimer;
  let captcha;
  let agencyAutocomplete;
  const syncForm = () => {
    if (destroyed) return;
    setLoading(form, submitting, submitting || completed);
    agencyAutocomplete?.syncDisabled(submitting || completed);
    form.setAttribute("aria-busy", String(submitting));
    if (submitButton) {
      submitButton.disabled = submitting || completed || !captcha?.getToken();
    }
    captchaHost.querySelectorAll("button").forEach(button => {
      button.disabled = submitting || completed;
    });
  };
  captcha = createTurnstileWidget(captchaHost, { action: "register", onChange: syncForm });
  const captchaStatus = captchaHost.querySelector('[data-role="captcha-status"]');
  if (captchaStatus) {
    captchaStatus.id = "register-captcha-status";
    submitButton?.setAttribute("aria-describedby", captchaStatus.id);
  }
  syncForm();
  void captcha.mount();
  const context = {
    captcha,
    signal: requestController.signal,
    isActive: () => !destroyed,
    setPending(value) { submitting = value; syncForm(); },
    succeed() {
      completed = true;
      captcha.destroy();
      submitButton?.removeAttribute("aria-describedby");
      syncForm();
      redirectTimer = setTimeout(() => {
        if (!destroyed) triggerPartialLoad("login");
      }, 1500);
    },
  };

  // Setup password visibility toggles
  setupPasswordToggles(form);

  // Setup agency autocomplete
  agencyAutocomplete = setupAgencyAutocomplete(container);

  // Handle form submission
  const handleSubmit = async (event) => {
    event.preventDefault();
    if (destroyed || submitting || completed) return;
    await handleRegister(form, feedback, context);
  };

  // Navigate back to landing
  const handleBack = (event) => {
    event.preventDefault();
    triggerPartialLoad("landing");
  };

  // Navigate to login
  const handleLoginClick = (event) => {
    event.preventDefault();
    triggerPartialLoad("login");
  };

  form.addEventListener("submit", handleSubmit);

  if (backBtn) {
    backBtn.addEventListener("click", handleBack);
  }

  if (loginLink) {
    loginLink.addEventListener("click", handleLoginClick);
  }

  // Focus first name input on load
  const firstNameInput = form.querySelector("#register-first-name");
  firstNameInput?.focus();

  // Cleanup function
  return () => {
    destroyed = true;
    clearTimeout(redirectTimer);
    requestController.abort();
    captcha.destroy();
    agencyAutocomplete?.destroy();
    form.removeEventListener("submit", handleSubmit);
    if (backBtn) {
      backBtn.removeEventListener("click", handleBack);
    }
    if (loginLink) {
      loginLink.removeEventListener("click", handleLoginClick);
    }
  };
};
