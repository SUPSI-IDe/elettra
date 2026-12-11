const GUEST_ROUTES = new Set(["landing", "login", "register"]);
const PUBLIC_ROUTES = new Set([...GUEST_ROUTES, "about"]);
const ORDINARY_ROUTES = new Set([
  "home", "buses", "add-bus-model", "custom-stops", "add-custom-stop", "shifts", "shift-form", "shift-planner", "visualize-shift",
  "simulation-runs", "add-simulation", "simulation-detail", "simulation-results", "yearly-analysis-runs", "create-yearly-analysis",
  "yearly-analysis-results", "analysis-comparison",
]);
const ORDINARY_ROLES = new Set(["admin", "analyst", "viewer"]);

export const defaultWorkspace = role => role === "supervisor" ? "supervision" : "home";

// Use the same destination for startup, in-app navigation and browser history.
export const resolveRouteSlug = (slug, authenticated, role = null, hasToken = authenticated, personalCompanies = false) => {
  if (["forgot-password", "reset-password", "resend-verification", "verify-email", "accept-invitation", "confirm-email-change"].includes(slug)) return slug;
  if (!authenticated || (!ORDINARY_ROLES.has(role) && role !== "supervisor")) {
    if (hasToken) return slug === "about" ? "about" : "session-unavailable";
    if (!slug) return "landing";
    return PUBLIC_ROUTES.has(slug) ? slug : "login";
  }
  if (slug === "about" || slug === "settings") return slug;
  const home = defaultWorkspace(role);
  if (role === "supervisor") return slug === "supervision-detail" ? slug : home;
  if (slug === "companies") return personalCompanies ? slug : "settings";
  return ORDINARY_ROUTES.has(slug) ? slug : home;
};
