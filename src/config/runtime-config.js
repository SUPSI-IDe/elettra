// Shared by public browser integrations. Never include backend secrets here.
export function createRuntimeConfigLoader({
  baseUrl = "/elettra/",
  fetchImpl = (...args) => fetch(...args),
} = {}) {
  let pending;
  return () => {
    if (!pending) {
      pending = Promise.resolve()
        .then(() => fetchImpl(`${baseUrl}runtime-config.json`, { cache: "no-store" }))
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
        .catch(() => {
          pending = undefined;
          return {};
        });
    }
    return pending;
  };
}

export const loadRuntimeConfig = createRuntimeConfigLoader({
  baseUrl: import.meta.env?.BASE_URL ?? "/elettra/",
});
