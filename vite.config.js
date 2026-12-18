import { defineConfig, version as viteVersion } from "vite";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { readFileSync } from "node:fs";

// Local development must never fall through to production. Deployments can
// still provide their explicit target through VITE_API_PROXY_TARGET.
const API_ROOT = process.env.VITE_API_PROXY_TARGET || "http://127.0.0.1:9005";
const DEFAULT_ALLOWED_HOSTS = ["isaac-elettra.dacd.supsi.ch", "bismuto.supsi.ch"];
const allowedHosts = [
  ...new Set([
    ...DEFAULT_ALLOWED_HOSTS,
    ...(process.env.VITE_ALLOWED_HOSTS || "")
      .split(",")
      .map((host) => host.trim())
      .filter(Boolean),
  ]),
];
const proxy = {
  "/auth": {
    target: API_ROOT,
    changeOrigin: true,
    secure: false,
  },
  "/api": {
    target: API_ROOT,
    changeOrigin: true,
    secure: false,
  },
};

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const E2E_VERSION = process.env.ELETTRA_E2E_VERSION;
const installBrowserTestApi = server => {
  server.middlewares.use((request, response, next) => {
    const pathname = new URL(request.url || "/", "http://localhost").pathname;
    if (request.method === "GET" && pathname === "/auth/email-verification/config") {
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({registration_enabled:true, resend_enabled:true, confirmation_enabled:true}));
      return;
    }
    if (request.method === "GET" && pathname === "/api/v1/version") {
      response.statusCode = 200;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ version: E2E_VERSION }));
      return;
    }
    if (pathname.startsWith("/api/") || pathname.startsWith("/auth/")) {
      // Browser suites provide explicit API fixtures. Never forward an omitted
      // mock to the operational backend, even when it happens to be running.
      server.config.logger.error(`Unmocked browser API request: ${request.method} ${pathname}`);
      response.statusCode = 503;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ detail: { code: "unmocked_api", message: "Unmocked API request" } }));
      return;
    }
    next();
  });
};
const deterministicVersionPlugin = E2E_VERSION
  ? { name: "elettra-browser-test-api", configureServer: installBrowserTestApi, configurePreviewServer: installBrowserTestApi }
  : null;

export default defineConfig({
  base: "/elettra/",
  plugins: [deterministicVersionPlugin].filter(Boolean),
  define: {
    __VITE_VERSION__: JSON.stringify(viteVersion),
    __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version),
  },
  build: {
    // The translation catalogue is intentionally a single shared module and
    // currently minifies to about 612 kB. Keep vendor and translation chunks
    // explicit, while leaving lazy feature boundaries to Rolldown. Forcing
    // overlapping feature groups can create circular chunks whose imports are
    // still undefined when the production bundle is evaluated.
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      input: {
        app: path.resolve(rootDir, "index.html"),
        guide: path.resolve(rootDir, "guide/index.html"),
      },
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            {
              name: "vendor-leaflet",
              test: /node_modules[\\/]leaflet/,
              priority: 20,
            },
            {
              name: "vendor-d3",
              test: /node_modules[\\/]d3(?:-|[\\/])/,
              priority: 20,
            },
            { name: "app-i18n", test: /src[\\/]i18n[\\/]/, priority: 10 },
          ],
        },
      },
    },
  },
  server: {
    host: true,
    port: 9010,
    strictPort: true,
    proxy,
    allowedHosts,
  },
  preview: {
    host: true,
    port: 9010,
    strictPort: true,
    proxy,
    allowedHosts,
  },

  resolve: {
    alias: {
      "@partials": path.resolve(rootDir, "src/partials"),
    },
  },
});
