# Architecture

> Last updated: 2026-11-27

System architecture overview for developers working on the ELETTRA frontend.

---

## System overview

```
┌────────────────────┐         ┌──────────────────────┐
│   ELETTRA Frontend │  HTTP   │    Backend API        │
│   (this repo)      │────────▶│    (separate repo)    │
│                    │         │                       │
│   Vite SPA         │  /auth  │   FastAPI + Swagger   │
│   D3.js charts     │  /api   │   PostgreSQL          │
│   Leaflet maps     │         │   Simulation engine   │
└────────────────────┘         └──────────────────────┘
```

- **Frontend**: Vite-based single-page application. Vanilla JS (no framework), D3 for charts, Leaflet for maps.
- **Backend**: Separate service implementing `/auth` and `/api` endpoints. FastAPI with Swagger/OpenAPI documentation.
- **Communication**: REST over HTTP. JWT-based authentication.

---

## Frontend-only scope

This repository contains **only the frontend**. The backend is a separate codebase and deployment.

The frontend:
- Renders the UI
- Manages navigation (hash-based SPA routing)
- Calls backend APIs for all data operations
- Embeds domain configuration defaults (economic parameters, bus model specs)
- Visualizes results with D3.js

The frontend does NOT:
- Store persistent data (all data lives on the backend)
- Execute simulations (dispatched to backend solver)
- Manage GTFS data (fetched from backend)

---

## API routing

### Development (Vite proxy)

In development, Vite proxies `/auth` and `/api` requests to the backend:

```
Browser → localhost:9010/auth/* → Vite proxy → VITE_API_PROXY_TARGET/auth/*
Browser → localhost:9010/api/*  → Vite proxy → VITE_API_PROXY_TARGET/api/*
```

Configured in `vite.config.js`. The source-server default is the dedicated
local staging backend at `http://127.0.0.1:9005`; other targets must be
selected explicitly.

### Production (nginx)

In the Docker production build, nginx serves static files and proxies API paths:

```
Browser → :9010/elettra/*  → nginx → static files (dist/)
Browser → :9010/auth/*     → nginx → API_BACKEND_URL/auth/*
Browser → :9010/api/*      → nginx → API_BACKEND_URL/api/*
```

Configured in `docker/nginx.conf.template`.

---

## Authentication flow

1. User submits credentials on the login page
2. Frontend POSTs to `/auth/login`; if the backend requires a security check,
   the form mounts Turnstile and includes a fresh token on the next submission
3. Backend returns a JWT access token
4. Frontend stores token in `localStorage`
5. Frontend verifies identity and role with `/auth/me` before opening the workspace
6. Authenticated API calls include `Authorization: Bearer <token>` header
7. On HTTP 401 from an API request carrying the current credential, the
   frontend clears the session and redirects to login. Public authentication
   errors remain in their form; HTTP 403 does not trigger that global redirect

Public registration always requires a Turnstile token verified by the backend.
Login requires one after repeated incorrect credentials, by default three
failures in ten minutes. Verification does not replace password authentication
or server-side request quotas. See [Turnstile authentication](turnstile.md).

Relevant source: `src/api/client.js`, `src/api/session.js`, `src/api/auth.js`

---

## Session management

- Token is stored in `localStorage` as `access_token`
- `isAuthenticated()` requires an in-memory identity verified by `/auth/me`
  and bound to the current token
- A global fetch interceptor (`installAuthRedirectHandler`) monitors HTTP 401
  responses to API requests carrying the current credential
- Supervisors enter a dedicated workspace; operational navigation stays closed
- Protected pages redirect to login without a token. Transient verification
  failures retain the token and show a retry/logout screen
- Logout revokes the server session and clears local private caches; successful
  email/password changes require a new login

See [Supervisor workspace and session lifecycle](supervisor-session.md) for
navigation rules, session changes, and regression coverage.

---

## Base path

The application is served under `/elettra/` in both development and production. This is configured via `base: "/elettra/"` in `vite.config.js`.

---

## Key architectural decisions

| Decision | Rationale |
|----------|-----------|
| No frontend framework | Lightweight, fast loading, minimal dependencies |
| Hash-based routing | Simple SPA navigation without server-side routing rules |
| D3.js for charts | Full control over visualizations, no chart library lock-in |
| Leaflet for maps | Lightweight, well-supported for geographic features |
| JWT in localStorage | Simple session management for a tool-oriented application |
| Vite proxy in dev | Avoids CORS issues without backend configuration changes |

---

## Related documentation

- [Frontend Structure](frontend-structure.md) — Code organization and patterns
- [API Integration](api-integration.md) — How API calls are made
- [Deployment: Docker](../deployment/docker.md) — Production nginx setup
