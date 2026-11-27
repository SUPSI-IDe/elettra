export const TURNSTILE_SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const loads = new WeakMap();

const isReady = (api) => ["render", "reset", "remove"].every(
  (method) => typeof api?.[method] === "function",
);

export function loadTurnstileScript({
  document = globalThis.document,
  window = globalThis.window,
  timeoutMs = 15000,
} = {}) {
  if (isReady(window?.turnstile)) return Promise.resolve(window.turnstile);
  if (loads.has(document)) return loads.get(document);

  const promise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.dataset.role = "turnstile-script";
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      script.removeEventListener("load", loaded);
      script.removeEventListener("error", failed);
    };
    const failed = () => {
      cleanup();
      script.remove();
      reject(new Error("Turnstile script unavailable"));
    };
    const loaded = () => {
      if (!isReady(window.turnstile)) return failed();
      cleanup();
      resolve(window.turnstile);
    };
    script.addEventListener("load", loaded);
    script.addEventListener("error", failed);
    timer = setTimeout(failed, timeoutMs);
    document.head.append(script);
  });
  loads.set(document, promise);
  promise.catch(() => {
    if (loads.get(document) === promise) loads.delete(document);
  });
  return promise;
}
