// This module is the entrypoint's first side effect. Never export a persisted
// state object or place the proof in router options, browser storage or events.
let proof = null;
let purpose = null;
const proofRoutes = ["reset-password", "verify-email", "accept-invitation", "confirm-email-change"];
export const isProofRoute = slug => proofRoutes.includes(slug);
let revision = 0;
export const getRecoveryRevision = () => revision;
export const isRecoveryRoute = (hash = globalThis.location?.hash ?? "") =>
  ["forgot-password", "resend-verification", ...proofRoutes].includes(hash.replace(/^#/, "").split("?")[0]);
export const getRecoveryToken = (slug = "reset-password") => purpose === slug ? proof : null;
export const clearRecoveryToken = (expected, slug = "reset-password") => {
  if (expected === undefined || (purpose === slug && proof === expected)) { proof = null; purpose = null; }
};

export const captureRecoveryToken = () => {
  if (!globalThis.location || !globalThis.history) return false;
  const url = new URL(location.href);
  const [slug, query = ""] = url.hash.slice(1).split("?", 2);
  if (purpose && purpose !== slug) { proof = null; purpose = null; }
  if (!isProofRoute(slug)) return false;
  if (!query && !url.searchParams.has("token")) return false;
  const params = new URLSearchParams(query);
  const tokens = params.getAll("token");
  revision += 1;
  purpose = slug;
  proof = tokens.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(tokens[0]) ? tokens[0] : null;
  url.searchParams.delete("token");
  url.hash = slug;
  history.replaceState(null, "", url.pathname + url.search + url.hash);
  return true;
};

captureRecoveryToken();
globalThis.window?.addEventListener("hashchange", captureRecoveryToken, { capture: true });
globalThis.window?.addEventListener("popstate", captureRecoveryToken, { capture: true });
