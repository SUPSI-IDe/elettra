# Environment Variables

> Last updated: 2026-11-27

Complete reference of all environment variables used by ELETTRA.

---

## Client-side variables (build-time)

These variables are embedded into the frontend bundle at build time. They must be prefixed with `VITE_` to be exposed to client-side code.

| Variable | Purpose | Default | Source |
|----------|---------|---------|--------|
| `VITE_API_ROOT` | Absolute backend base URL used by the browser for API calls. Leave empty to use relative `/auth` and `/api` paths (recommended when proxying). | Empty | `.env`, `.env.production` |
| `VITE_TEST_EMAIL` | Pre-filled email on the login form for development convenience. | Empty | `.env.example` |
| `VITE_TEST_PASSWORD` | Pre-filled password on the login form for development convenience. | Empty | `.env.example` |
| `VITE_CARTO_API_KEY` | CARTO browser API key used only by the local Vite development server or static builds. Prefer the runtime variable for containers. | Empty | `.env.example` |
| `VITE_TURNSTILE_MODE` | CAPTCHA mode for local Vite/static builds: `development` (alias `local`), `staging`, or `production`. Runtime configuration takes precedence as a complete pair. | `development` in Vite development; otherwise `production` | `.env.example` |
| `VITE_TURNSTILE_SITE_KEY` | Public Turnstile sitekey. Local Vite development defaults to the official always-pass test key. | Test key only in Vite development | `.env.example` |

---

## Development proxy variables

Used by the Vite development server to proxy API requests to the backend.

| Variable | Purpose | Default | Source |
|----------|---------|---------|--------|
| `VITE_API_PROXY_TARGET` | Backend URL used by Vite's source dev/preview proxy. Requests to `/auth` and `/api` are forwarded here. | `http://127.0.0.1:9005` | `vite.config.js` |
| `VITE_ALLOWED_HOSTS` | Comma-separated extra hostnames accepted by the Vite dev server. Useful when accessing the dev server through custom DNS. | `isaac-elettra.dacd.supsi.ch,bismuto.supsi.ch` | `vite.config.js` |

---

## Docker / production runtime variables

Used by Docker containers at runtime (not embedded in the bundle).

| Variable | Purpose | Default | Source |
|----------|---------|---------|--------|
| `API_BACKEND_URL` | Backend URL used by the nginx container to proxy `/auth` and `/api` requests at runtime. | `http://isaac-elettra.dacd.supsi.ch:8002` | `docker/env.example`, `docker-compose.yml` |
| `CARTO_API_KEY` | CARTO browser API key injected into `runtime-config.json` when the nginx container starts. Required for container deployments. | None | `docker/env.example`, `docker-compose.yml` |
| `ELETTRA_DEPLOYMENT_ENV` | Deployment target selected independently from the widget configuration. | Required for release deployments | Deployment command |
| `TURNSTILE_MODE` | Public CAPTCHA mode injected into runtime configuration; set together with the sitekey for registration and challenged logins. | Unset | `docker/env.example`, `docker-compose.yml` |
| `TURNSTILE_SITE_KEY` | Public Turnstile sitekey for the matching environment. Test keys are accepted only in development. | Unset | `docker/env.example`, `docker-compose.yml` |
| `RUNTIME_CONFIG_PATH` | Output path for the public configuration writer; useful for isolated script tests. Container deployments normally keep the default. | `/usr/share/nginx/html/elettra/runtime-config.json` | `docker/40-write-runtime-config.sh` |
| `ELETTRA_FRONTEND_IMAGE` | Immutable GHCR tag or digest used by the local staging service. | `ghcr.io/supsi-ide/elettra:staging` | `docker/.env.staging` |
| `ELETTRA_STAGING_BIND_ADDRESS` | Host address used to publish the local staging service. Set `0.0.0.0` only when network access is required. | `127.0.0.1` | `docker/.env.staging` |
| `ELETTRA_STAGING_PORT` | Host port used by the local staging service. | `55558` | `docker/.env.staging` |

---

## Docker build args

Passed during `docker build` to configure the build environment inside the container.

| Variable | Purpose | Default | Source |
|----------|---------|---------|--------|
| `NPM_REGISTRY` | npm registry URL used during `npm ci` inside Docker. Override for internal mirrors. | `https://registry.npmjs.org/` | `docker/env.example` |
| `HTTP_PROXY` | HTTP proxy for outbound requests during build. | Empty | `docker/env.example` |
| `HTTPS_PROXY` | HTTPS proxy for outbound requests during build. | Empty | `docker/env.example` |
| `NO_PROXY` | Comma-separated hosts that bypass the proxy. | Empty | `docker/env.example` |

---

## File locations

| File | Purpose |
|------|---------|
| `.env.example` | Template for local development (test credentials) |
| `.env.production` | Production build defaults (sets `VITE_API_ROOT`) |
| `docker/env.example` | Template for Docker deployments (all Docker-related vars) |
| `docker/.env.staging.example` | Template for the local GHCR-backed staging deployment |
| `vite.config.js` | Reads `VITE_API_PROXY_TARGET` and `VITE_ALLOWED_HOSTS` at dev server startup |

---

## Usage patterns

### Local development (no Docker)

```bash
# Option A: Use the fail-local default (proxy to 127.0.0.1:9005)
npm run dev

# Option B: Point to a local backend
export VITE_API_PROXY_TARGET=http://127.0.0.1:8002
npm run dev
```

### Docker development

```bash
cd docker
cp env.example .env
# Edit .env if needed
docker compose --profile dev up
```

### Production build with direct API access

```bash
VITE_API_ROOT=https://your-production-api.example.com npm run build
```

### Production Docker (nginx proxy)

Set `API_BACKEND_URL` in `docker/.env`:

```env
API_BACKEND_URL=http://your-backend-host:8002
CARTO_API_KEY=your-domain-restricted-browser-key
TURNSTILE_MODE=production
TURNSTILE_SITE_KEY=your-production-widget-sitekey
```

`CARTO_API_KEY` is delivered to the browser and is therefore visible in network
requests. Restrict it to the expected frontend origins in CARTO; do not use a
machine-to-machine credential.

Use the matching staging mode/sitekey for staging. These two Turnstile values
are public; the matching `TURNSTILE_SECRET_KEY` belongs only to the backend.
One widget per environment serves registration, resending, configured password
recovery and conditional login. For multi-company use, set the container variable
`PERSONAL_WORKSPACES_ENABLED=true` or `VITE_PERSONAL_WORKSPACES_ENABLED=true` in
Vite development. Registration availability is read from the backend. The
dashboard widget mode **Managed** is independent of the application environment
mode. Containers without the public pair can serve other pages, but cannot
complete registration or a login requiring verification. See
[Turnstile authentication](../technical/turnstile.md#public-configuration) for
local test keys and troubleshooting.
