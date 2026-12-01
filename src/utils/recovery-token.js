// This module is the entrypoint's first side effect. Never export a persisted
// state object or place the proof in router options, browser storage or events.
let proof = null;
let revision = 0;
export const getRecoveryRevision = () => revision;
export const isRecoveryRoute = (hash = globalThis.location?.hash ?? "") =>
  ["forgot-password", "reset-password"].includes(hash.replace(/^#/, "").split("?")[0]);
export const getRecoveryToken = () => proof;
export const clearRecoveryToken = expected => { if (expected === undefined || proof === expected) proof = null; };

export const captureRecoveryToken = () => {
  if (!globalThis.location || !globalThis.history) return false;
  const url = new URL(location.href);
  const [slug, query = ""] = url.hash.slice(1).split("?", 2);
  if (slug !== "reset-password") return false;
  if (!query && !url.searchParams.has("token")) return false;
  const params = new URLSearchParams(query);
  const tokens = params.getAll("token");
  revision += 1;
  proof = tokens.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(tokens[0]) ? tokens[0] : null;
  url.searchParams.delete("token");
  url.hash = "reset-password";
  history.replaceState(null, "", url.pathname + url.search + url.hash);
  return true;
};

captureRecoveryToken();
globalThis.window?.addEventListener("hashchange", captureRecoveryToken, { capture: true });
globalThis.window?.addEventListener("popstate", captureRecoveryToken, { capture: true });
