# Getting Started

> Last updated: 2026-11-27

Get ELETTRA running on your machine in under 5 minutes.

---

## Prerequisites

| Tool | Required Version | Check Command |
|------|------------------|---------------|
| Node.js | **20.19+** or **22.12+** | `node --version` |
| npm | 10.x or higher | `npm --version` |
| Docker (optional) | 20.x or higher | `docker --version` |
| Docker Compose (optional) | 2.x or higher | `docker compose version` |

> **Important**: Vite 8.x requires Node.js 20.19+ or 22.12+. Earlier versions are not supported.

---

## Quick start

```bash
# Clone the repository
git clone https://github.com/SUPSI-IDe/elettra.git
cd elettra

# Install dependencies
npm ci

# Start development server
npm run dev
```

Open: <http://localhost:9010/elettra/>

---

## Configuration (optional)

The source development server proxies to the dedicated local backend at
`http://127.0.0.1:9005` by default. This fail-local default prevents an
unconfigured development session from writing to a remote deployment.

To override the backend target:

```bash
export VITE_API_PROXY_TARGET=http://127.0.0.1:8002
```

For test credentials, copy the example env file:

```bash
cp .env.example .env
```

See [Environment Variables](deployment/environment-variables.md) for the full reference.

### Local security verification

Vite development uses the official always-pass Turnstile sitekey automatically.
Configure the local backend separately with `TURNSTILE_MODE=local` and
`TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA` (a public test secret).
Both browser and backend still need outbound HTTPS to Cloudflare. The test
widget's immediate success is expected; it exercises integration rather than
bot detection. Docker/static builds require explicit public configuration and
do not inherit Vite development defaults. See [Turnstile authentication](technical/turnstile.md).

---

## First-use workflow

1. **Login or register** — From the public landing page, sign in or create an account. Registration always requires security verification; login requires it after repeated incorrect credentials. See [Account and access](user-guide/overview.md#account-and-access).
2. **Set up fleet data** — Navigate to **Fleet > Buses** to create bus models with battery and cost specifications.
3. **Define shifts** — Go to **Fleet > Shifts** to create shifts bound to GTFS routes and trips.
4. **Run a feasibility evaluation** — Navigate to **Simulation > Feasibility evaluation**, select shifts, configure parameters, and launch.
5. **View results** — Inspect the technical verdict, battery adequacy, SOC, and charging plan.
6. **Run yearly analysis** — Reuse the verified design for representative weather, fleet costs/emissions, and per-vehicle-block efficiency.

See the [User Guide](user-guide/overview.md) for detailed instructions on each step.

---

## Production build

```bash
npm run build     # Output in dist/
npm run preview   # Preview locally before deploying
```

---

## Docker alternative

If you prefer Docker, see [Docker Deployment](deployment/docker.md):

```bash
cd docker
cp env.example .env
docker compose --profile dev up --build
```

---

## Next steps

- [User Guide: Overview](user-guide/overview.md) — Learn the full feature set
- [Deployment: Installation](deployment/installation.md) — Detailed installation instructions
- [Glossary](glossary.md) — Domain terminology reference
