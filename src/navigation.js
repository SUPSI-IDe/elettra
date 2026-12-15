import { workspaceRouteScope } from './workspace-context.js';
import { workspaceLanding } from './workspace-switcher.js';
import { initializeVerification } from "./pages/Auth/verify-email.js";
import verificationTemplate from "./pages/Auth/verify-email.html?raw";
import { isProofRoute, captureRecoveryToken, isRecoveryRoute, getRecoveryRevision } from "./utils/recovery-token.js";
import { initializeResetPassword } from "./pages/Auth/reset-password.js";
import { initializeForgotPassword } from "./pages/Auth/forgot-password.js";
import { initializeAddBusModel } from "./pages/Fleet/Buses/add-bus-model";
import { initializeShiftForm } from "./pages/Fleet/Shifts/shift-form";
import { initializeShiftPlanner } from "./pages/Fleet/Shifts/shift-planner";
import { initializeAddCustomStop } from "./pages/Fleet/Custom Stops/add-custom-stop";
import { initializeBuses } from "./pages/Fleet/Buses/buses";
import { initializeCustomStops } from "./pages/Fleet/Custom Stops/custom-stops";
import { initializeShifts } from "./pages/Fleet/Shifts/shifts";
import { initializeVisualizeShift } from "./pages/Fleet/Shifts/visualize-shift";
import { initializeSimulationRuns } from "./pages/Simulation/Runs/simulation-runs";
import { initializeAddSimulation } from "./pages/Simulation/Runs/add-simulation";
import { initializeSimulationDetail } from "./pages/Simulation/Runs/simulation-detail";
import { initializeSimulationResults } from "./pages/Simulation/Runs/simulation-results";
import { initializeCreateYearlyAnalysis } from "./pages/Simulation/YearlyAnalysis/create-yearly-analysis";
import { initializeYearlyAnalysisRuns } from "./pages/Simulation/YearlyAnalysis/yearly-analysis-runs";
import { initializeYearlyAnalysisResults } from "./pages/Simulation/YearlyAnalysis/yearly-analysis-results";
import { initializeAnalysisComparison } from "./pages/Simulation/AnalysisComparison/analysis-comparison";
import { initializeLogin } from "./pages/Auth/login";
import { initializeLanding } from "./pages/Auth/landing";
import { initializeRegister } from "./pages/Auth/register";
import { initializeAbout } from "./pages/About/about";
import { initializeCompanyPage } from "./pages/Account/workspace-settings.js";
import { initializeSettings } from "./pages/Account/settings";
import { initializeHome } from "./pages/Home/home";
import { initializeSupervisionEntry, initializeSessionUnavailable } from "./pages/Supervision/supervision-entry.js";
import { initializeInspection } from "./pages/Supervision/inspection.js";
import { inspectionHash } from "./utils/inspection-target.js";
import { supervisionView } from "./utils/supervision-views.js";
import { applyTranslations, getCurrentLang, I18N_CHANGE_EVENT, t } from "./i18n";
import { isAuthenticated, getSessionRole, getSessionUser, canManageCompanies } from "./api/session";
import { readAccessToken } from "./api/client.js";
import { consumeWindowRouteState, normalizeRouteOptions, SESSION_CHANGED_EVENT } from "./events";
import { resolveRouteSlug, defaultWorkspace } from "./utils/route-access";

const partials = import.meta.glob(["./pages/**/*.html", "!./pages/Auth/verify-email.html"], {
  query: "?raw",
  import: "default",
});

// Editors and authentication flows own their current draft and pending requests.
// Use the route, even while its template or data is still loading.
const inPlaceLanguageRoutes = new Set([
  "supervision", "supervision-detail", "login", "register", "companies", "settings",
  "add-custom-stop", "add-bus-model", "shift-form", "shift-planner",
  "add-simulation", "create-yearly-analysis",
]);

const slugFrom = (node) => node?.dataset.partial?.trim() || "";
const SHELL_SECTION_BY_SLUG = {
  home: "home",
  supervision: "supervision",
  "supervision-detail": "supervision",
  about: "about",
  settings: "settings",
  companies: "settings",
  buses: "buses",
  "add-bus-model": "buses",
  "custom-stops": "custom-stops",
  "add-custom-stop": "custom-stops",
  shifts: "shifts",
  "shift-form": "shifts",
  "shift-planner": "shifts",
  "visualize-shift": "shifts",
  "simulation-runs": "simulation-runs",
  "add-simulation": "simulation-runs",
  "simulation-detail": "simulation-runs",
  "simulation-results": "simulation-runs",
  "yearly-analysis-runs": "yearly-analysis-runs",
  "create-yearly-analysis": "yearly-analysis-runs",
  "yearly-analysis-results": "yearly-analysis-runs",
  "analysis-comparison": "analysis-comparison",
};

const buildHash = (slug, options = {}) => {
  if (!slug) return "";
  if (slug === "supervision" && supervisionView(options.view) !== "overview") return `supervision?view=${supervisionView(options.view)}`;
  if (slug === "supervision-detail") {
    try { return inspectionHash(options); } catch { return slug; }
  }
  return slug;
};

const parseHash = () => {
  captureRecoveryToken();
  const raw = location.hash.slice(1);
  if (!raw) return null;
  const qIdx = raw.indexOf("?");
  const slug = qIdx >= 0 ? raw.slice(0, qIdx) : raw;
  const options = {};
  if (qIdx >= 0) {
    for (const [k, v] of new URLSearchParams(raw.slice(qIdx + 1))) {
      options[k] = v;
    }
  }
  return slug ? { slug, options } : null;
};

const getLoader = (slug) => {
  // A link opened from email must not depend on a second download for its form.
  if (["verify-email", "accept-invitation", "confirm-email-change"].includes(slug)) return () => verificationTemplate;
  if (slug === "resend-verification") slug = "forgot-password";
  const key = Object.keys(partials).find((k) => k.endsWith(`/${slug}.html`));
  return partials[key];
};

const renderInto =
  (container) =>
  (html = "") => {
    container.innerHTML = html;
  };

const createPartialLoader = (render, onBeforeLoad) => {
  let state = { current: "", pending: "" };
  let loadGeneration = 0;

  const transition = (next) => {
    state = { ...state, ...next };
    return state;
  };

  return async (slug, options = {}) => {
    const force = options?.force === true;

    if (!slug || (!force && (slug === state.pending || (slug === state.current && !state.pending)))) {
      return state;
    }

    const generation = ++loadGeneration;

    // Call cleanup before loading new partial
    onBeforeLoad?.();

    transition({ pending: slug });
    const loader = getLoader(slug);

    if (!loader) {
      transition({ pending: "", current: "" });
      render("");
      console.warn(`Missing partial for slug "${slug}".`);
      return state;
    }

    let html;
    try {
      html = await loader();
    } catch (error) {
      if (generation !== loadGeneration) return null;
      transition({ current: "", pending: "" });
      throw error;
    }

    if (generation !== loadGeneration) {
      return null;
    }

    transition({ current: slug, pending: "" });
    render(html);
    applyTranslations(getCurrentLang());

    return state;
  };
};

export const initializeNavigation = (root = document) => {
  const container = root.querySelector(".layout-article");
  const nav = root.querySelector("nav");
  const navLinks = Array.from(root.querySelectorAll('nav .nav-links a[data-partial]'));
  const aboutBtn = root.querySelector(".about-btn[data-partial]");
  const footerAboutLink = root.querySelector(".footer-about-link[data-partial]");
  const userSection = root.querySelector(".user-section");
  const navToggle = root.querySelector(".nav-toggle");

  if (!container || !nav) {
    return;
  }

  let currentCleanup = null;
  let currentRoute = { slug: "", options: {} };
  let currentScope = "";
  let recoveryRevision = -1;
  const sessionScope = () => {
    const user = getSessionUser();
    return user ? `${user.id}:${user.role}:${user.company_id}` : "";
  };
  const resolveRoute = slug => resolveRouteSlug(slug, isAuthenticated(), getSessionRole(), Boolean(readAccessToken()), canManageCompanies());

  const runCleanup = () => {
    if (typeof currentCleanup === "function") {
      try {
        currentCleanup();
      } catch (error) {
        console.error("Cleanup error:", error);
      }
    }
    currentCleanup = null;
  };

  const loadPartial = createPartialLoader(renderInto(container), runCleanup);

  const resolveShellSection = (slug = "") => SHELL_SECTION_BY_SLUG[slug] || "";

  const updateShellActiveState = (slug = "") => {
    const activeSection = resolveShellSection(slug);

    navLinks.forEach((link) => {
      const isActive = slugFrom(link) === activeSection && (!link.dataset.monitorTab ||
        slug === "supervision" && link.dataset.monitorTab === supervisionView(currentRoute.options.view));
      link.classList.toggle("is-active", isActive);
      if (isActive) {
        link.setAttribute("aria-current", "page");
      } else {
        link.removeAttribute("aria-current");
      }
    });

    if (aboutBtn) {
      aboutBtn.classList.toggle("is-active", activeSection === "about");
    }

    if (footerAboutLink) {
      const isActive = activeSection === "about";
      footerAboutLink.classList.toggle("is-active", isActive);
      if (isActive) {
        footerAboutLink.setAttribute("aria-current", "page");
      } else {
        footerAboutLink.removeAttribute("aria-current");
      }
    }

    if (userSection) {
      userSection.classList.toggle("is-active", activeSection === "settings");
    }
  };

  const initializePartial = async (slug, target, options = {}) => {
    if (!slug || !target) {
      return;
    }

    let cleanup = null;
    const initializingRoute = currentRoute;

    switch (slug) {
      case "supervision":
        cleanup = initializeSupervisionEntry(target, options);
        break;
      case "supervision-detail":
        cleanup = initializeInspection(target, options);
        break;
      case "session-unavailable":
        cleanup = initializeSessionUnavailable(target);
        break;
      case "home":
        cleanup = initializeHome(target, options);
        break;
      case "landing":
        cleanup = initializeLanding(target, options);
        break;
      case "verify-email":
      case "accept-invitation":
      case "confirm-email-change":
        cleanup = initializeVerification(target, slug);
        break;
      case "reset-password":
        cleanup = initializeResetPassword(target, options);
        break;
      case "resend-verification":
        cleanup = initializeForgotPassword(target, { verification: true });
        break;
      case "forgot-password":
        cleanup = initializeForgotPassword(target, options);
        break;
      case "login":
        cleanup = initializeLogin(target, options);
        break;
      case "register":
        cleanup = initializeRegister(target, options);
        break;
      case "companies":
        cleanup = initializeCompanyPage(target, getSessionUser(), readAccessToken());
        break;
      case "settings":
        cleanup = await initializeSettings(target, options);
        break;
      case "buses":
        cleanup = await initializeBuses(target, options);
        break;
      case "add-bus-model":
        cleanup = await initializeAddBusModel(target, options);
        break;
      case "shifts":
        cleanup = await initializeShifts(target, options);
        break;
      case "shift-form":
        cleanup = await initializeShiftForm(target, options);
        break;
      case "shift-planner":
        cleanup = initializeShiftPlanner(target, options);
        break;
      case "add-custom-stop":
        cleanup = initializeAddCustomStop(target, options);
        break;
      case "custom-stops":
        cleanup = await initializeCustomStops(target, options);
        break;
      case "visualize-shift":
        cleanup = await initializeVisualizeShift(target, options);
        break;
      case "simulation-runs":
        cleanup = await initializeSimulationRuns(target, options);
        break;
      case "add-simulation":
        cleanup = await initializeAddSimulation(target, options);
        break;
      case "simulation-detail":
        cleanup = await initializeSimulationDetail(target, options);
        break;
      case "simulation-results":
        cleanup = initializeSimulationResults(target, options);
        break;
      case "create-yearly-analysis":
        cleanup = await initializeCreateYearlyAnalysis(target, options);
        break;
      case "yearly-analysis-runs":
        cleanup = initializeYearlyAnalysisRuns(target, options);
        break;
      case "yearly-analysis-results":
        cleanup = await initializeYearlyAnalysisResults(target, options);
        break;
      case "analysis-comparison":
        cleanup = initializeAnalysisComparison(target, options);
        break;
      case "about":
        cleanup = initializeAbout(target, options);
        break;
      default:
        break;
    }

    if (currentRoute !== initializingRoute) {
      cleanup?.();
      return;
    }
    currentCleanup = cleanup;
  };

  const loadAndInitialize = (slug, options = {}, loaderOptions = {}) => {
    const resolvedSlug = resolveRoute(slug);
    currentScope = sessionScope();
    const redirected = resolvedSlug !== slug;
    const routeOptions = redirected || isRecoveryRoute(`#${resolvedSlug}`) ? {} : normalizeRouteOptions(options);
    if (isProofRoute(resolvedSlug)) recoveryRevision = getRecoveryRevision();

    const route = { slug: resolvedSlug, options: routeOptions };
    currentRoute = route;
    updateNavVisibility();
    updateShellActiveState(resolvedSlug);

    // Replace rejected routes even during Back/Forward, keeping URL and view aligned.
    const hashAction = redirected ? "replace" : (loaderOptions.hashAction ?? "push");
    if (hashAction !== "none") {
      const hash = buildHash(resolvedSlug, routeOptions);
      const method = hashAction === "replace" ? "replaceState" : "pushState";
      history[method]({ workspace: workspaceRouteScope(), route: { slug: resolvedSlug, options: routeOptions } }, "", `#${hash}`);
    }

    return loadPartial(resolvedSlug, loaderOptions).then((state) => {
      if (!state || state.current !== resolvedSlug || state.pending) return;
      // Reinitializing the current page must not accumulate event listeners.
      runCleanup();
      return initializePartial(resolvedSlug, container, routeOptions);
    }).catch(error => {
      if (currentRoute !== route) return;
      console.error("Failed to open page", error);
      const notice = document.createElement("section");
      notice.className = "page-load-error";
      notice.setAttribute("role", "alert");
      const message = document.createElement("p");
      message.dataset.i18n = "common.page_load_failed";
      message.textContent = t("common.page_load_failed");
      const retry = document.createElement("button");
      retry.type = "button";
      retry.dataset.action = "reload-page";
      retry.dataset.i18n = "common.reload_page";
      retry.textContent = t("common.reload_page");
      retry.addEventListener("click", () => window.location.reload());
      notice.append(message, retry);
      container.replaceChildren(notice);
    });
  };

  // Below the drawer breakpoint the nav is an `auto` popover opened by
  // `.nav-toggle`; above it CSS renders the same element as a static sidebar.
  // Closing is only ever needed in drawer mode — `hidePopover` throws if the
  // popover is not open, so every call site guards on `:popover-open`.
  const closeNavDrawer = () => {
    if (nav.matches(":popover-open")) {
      nav.hidePopover();
    }
  };

  // Rotating a tablet crosses this threshold, which would otherwise strand an
  // open drawer in the top layer over the restored sidebar.
  root.defaultView
    ?.matchMedia("(width <= 1080px)")
    .addEventListener("change", closeNavDrawer);

  // Update nav visibility based on authentication
  const updateNavVisibility = () => {
    const authenticated = isAuthenticated();
    const supervisor = getSessionRole() === "supervisor";
    nav.querySelectorAll("[data-workspace]").forEach(item => {
      item.hidden = !authenticated || item.dataset.workspace !== (supervisor ? "supervision" : "ordinary");
    });
    const logo = nav.querySelector("a.logo");
    if (logo) {
      const home = defaultWorkspace(getSessionRole());
      logo.dataset.partial = home;
      logo.href = `#${home}`;
      logo.dataset.i18nAriaLabel = supervisor ? "supervision.logo_label" : "home.logo_label";
      logo.setAttribute("aria-label", t(logo.dataset.i18nAriaLabel));
    }
    nav.hidden = !authenticated;
    if (navToggle) {
      navToggle.hidden = !authenticated;
    }
    if (!authenticated) {
      closeNavDrawer();
    }
  };

  nav.addEventListener("click", (event) => {
    const link = event.target.closest("a[data-partial]");
    if (!link) {
      return;
    }

    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }

    event.preventDefault();
    closeNavDrawer();
    const slug = slugFrom(link);
    loadAndInitialize(slug, link.dataset.monitorTab ? { view: link.dataset.monitorTab } : {});
  });

  if (aboutBtn) {
    aboutBtn.addEventListener("click", () => {
      loadAndInitialize(slugFrom(aboutBtn));
    });
  }

  if (footerAboutLink) {
    footerAboutLink.addEventListener("click", (event) => {
      event.preventDefault();
      loadAndInitialize(slugFrom(footerAboutLink));
    });
  }

  // Determine initial page based on authentication and URL hash
  updateNavVisibility();

  const fromHash = parseHash();
  const fromHistory = history.state?.route?.slug === fromHash?.slug && fromHash?.slug &&
    (fromHash.slug !== "supervision-detail" || (history.state.route.options?.kind === fromHash.options.kind && history.state.route.options?.id === fromHash.options.id))
    ? {
        slug: history.state.route.slug,
        options: normalizeRouteOptions(history.state.route.options ?? {}),
      }
    : null;
  const fromWindow = fromHash?.slug ? consumeWindowRouteState(fromHash.slug) : null;
  const defaultSlug = resolveRoute("");
  const initialSlug = fromHistory?.slug || fromHash?.slug || defaultSlug;
  const initialOptions = fromHistory?.options || fromWindow || fromHash?.options || {};
  const foreignHistory = state => state?.route && (state.workspace || "") !== workspaceRouteScope();
  const stale = foreignHistory(history.state);
  loadAndInitialize(stale ? workspaceLanding(initialSlug) : initialSlug, stale ? {} : initialOptions, { hashAction: "replace" });

  document.addEventListener("partial:request", (event) => {
    const detail = event.detail ?? {};
    const { slug, ...options } = detail;
    if (!slug) {
      return;
    }

    // Update nav visibility when navigating (in case auth status changed)
    updateNavVisibility();

    loadAndInitialize(slug, options, { force: slug === "supervision-detail" });
  });

  document.addEventListener("supervision:view-changed", event => {
    if (currentRoute.slug !== "supervision" || getSessionRole() !== "supervisor") return;
    currentRoute.options.view = supervisionView(event.detail?.view);
    history.replaceState({ workspace: workspaceRouteScope(), route: currentRoute }, "", `#${buildHash("supervision", currentRoute.options)}`);
    updateShellActiveState("supervision");
  });

  document.addEventListener(SESSION_CHANGED_EVENT, () => {
    updateNavVisibility();
    if (currentScope === sessionScope()) return;
    if (isRecoveryRoute(`#${currentRoute.slug}`)) { currentScope = sessionScope(); return; }
    runCleanup();
    container.replaceChildren();
    loadAndInitialize(currentRoute.slug, currentRoute.options, { force: true, hashAction: "replace" });
  });

  window.addEventListener("hashchange", () => {
    const route = parseHash();
    const sameInspection = route?.slug === "supervision-detail" && currentRoute.slug === route.slug &&
      route.options.kind === currentRoute.options.kind && route.options.id === currentRoute.options.id;
    if ((!isProofRoute(route?.slug) || recoveryRevision === getRecoveryRevision()) && route?.slug === currentRoute.slug && (route.slug !== "supervision-detail" || sameInspection) &&
      (route.slug !== "supervision" || supervisionView(route.options.view) === supervisionView(currentRoute.options.view))) return;
    loadAndInitialize(route?.slug || "", route?.options || {}, { hashAction: "replace", force: (route?.slug === "supervision-detail" || isProofRoute(route?.slug)) });
  });

  window.addEventListener("popstate", (event) => {
    if (foreignHistory(event.state)) {
      loadAndInitialize(workspaceLanding(event.state.route.slug), {}, { hashAction: "replace", force: true });
      return;
    }
    const fromHash = parseHash();
    const fromHistoryState = event.state?.route?.slug &&
      (fromHash?.slug !== "supervision-detail" || (event.state.route.slug === fromHash.slug && event.state.route.options?.kind === fromHash.options.kind && event.state.route.options?.id === fromHash.options.id))
      ? {
          slug: event.state.route.slug,
          options: normalizeRouteOptions(event.state.route.options ?? {}),
        }
      : null;
    const windowRoute = fromHash?.slug ? consumeWindowRouteState(fromHash.slug) : null;
    const targetRoute = fromHistoryState || (fromHash?.slug
      ? { slug: fromHash.slug, options: windowRoute || fromHash.options || {} }
      : null);
    updateNavVisibility();
    loadAndInitialize(targetRoute?.slug || "", targetRoute?.options || {}, { hashAction: "none", force: targetRoute?.slug === "supervision-detail" || (isProofRoute(targetRoute?.slug) && recoveryRevision !== getRecoveryRevision()) });
  });

  document.addEventListener(I18N_CHANGE_EVENT, () => {
    const { slug } = currentRoute;
    if (!slug || inPlaceLanguageRoutes.has(slug) || isRecoveryRoute(`#${slug}`)) return;

    loadAndInitialize(currentRoute.slug, currentRoute.options, {
      force: true,
      hashAction: "replace",
    });
  });
};
