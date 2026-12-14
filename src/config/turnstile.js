import { loadRuntimeConfig } from "./runtime-config.js";

export const TURNSTILE_TEST_SITE_KEY = "1x00000000000000000000AA";
export const TURNSTILE_TEST_SITE_KEYS = Object.freeze([
  TURNSTILE_TEST_SITE_KEY,
  "2x00000000000000000000AB",
  "1x00000000000000000000BB",
  "2x00000000000000000000BB",
  "3x00000000000000000000FF",
]);

export function resolveTurnstileConfig(runtime = {}, build = {}) {
  // Runtime configuration is one complete unit; never mix a deployed key with
  // a local mode or test key baked into a developer's bundle.
  const hasRuntime = ["TURNSTILE_MODE", "TURNSTILE_SITE_KEY"].some(
    (key) => Object.hasOwn(runtime, key),
  );
  const mode = hasRuntime
    ? runtime.TURNSTILE_MODE
    : (build.VITE_TURNSTILE_MODE ?? (build.DEV === true ? "development" : "production"));
  const development = mode === "development" || mode === "local";
  const siteKey = hasRuntime
    ? runtime.TURNSTILE_SITE_KEY
    : (build.VITE_TURNSTILE_SITE_KEY ??
      (build.DEV === true && development ? TURNSTILE_TEST_SITE_KEY : ""));

  if (!["development", "local", "staging", "production"].includes(mode)) {
    throw new Error("Invalid TURNSTILE_MODE");
  }
  if (typeof siteKey !== "string" || !/^[A-Za-z0-9_-]+$/.test(siteKey)) {
    throw new Error("TURNSTILE_SITE_KEY is required and must be a valid public key");
  }
  const testKey = TURNSTILE_TEST_SITE_KEYS.includes(siteKey);
  if (development && !testKey) {
    throw new Error("Local Turnstile mode requires an official test sitekey");
  }
  if (!development && testKey) {
    throw new Error("Turnstile test sitekeys are forbidden in staging and production");
  }
  return Object.freeze({ mode, siteKey });
}

export async function getTurnstileConfig() {
  return resolveTurnstileConfig(await loadRuntimeConfig(), import.meta.env ?? {});
}
