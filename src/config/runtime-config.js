// Shared by public browser integrations. Never include backend secrets here.
export function createRuntimeConfigLoader({
  baseUrl = "/elettra/",
  fetchImpl = (...args) => fetch(...args),
} = {}) {
  let pending;
  return ({ required = false } = {}) => {
    if (!pending) {
      pending = Promise.resolve()
        .then(() => fetchImpl(`${baseUrl}runtime-config.json`, { cache: "no-store", signal: AbortSignal.timeout(8000) }))
        .then((response) => {
          if (!response.ok) throw new Error("Runtime configuration unavailable");
          return response.json();
        })
        .then((config) => {
          if (!config || typeof config !== "object" || Array.isArray(config)) {
            throw new Error("Invalid runtime configuration");
          }
          return config;
        })
        .catch(error => {
          pending = undefined;
          throw error;
        });
    }
    return required ? pending : pending.catch(() => ({}));
  };
}

export const loadRuntimeConfig = createRuntimeConfigLoader({
  baseUrl: import.meta.env?.BASE_URL ?? "/elettra/",
});
