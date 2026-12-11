# ELETTRA frontend

Browser application for planning battery-electric bus operations. The frontend
supports fleet and vehicle-block setup, technical feasibility evaluations,
yearly fleet assessment, lifecycle/economic results, and comparison of saved
yearly analyses.

The application is a framework-free Vite SPA. It uses D3 for charts, Leaflet
for maps, and a separate FastAPI backend for authentication, persistence,
GTFS, simulation, economic, and environmental services.

## Requirements

- Node.js `^20.19.0` or `>=22.12.0`
- npm
- a reachable ELETTRA backend

## Local development

```bash
npm ci
npm run dev
```

Open <http://127.0.0.1:9010/elettra/>. The Vite proxy sends `/auth` and
`/api` to `http://127.0.0.1:9005` by default. Point it elsewhere explicitly
when needed:

```bash
VITE_API_PROXY_TARGET=http://127.0.0.1:8002 npm run dev
```

The application is built for the `/elettra/` base path. The public, localized
guide is included in the same build at `/elettra/guide/`.

Registration starts with a name, email and first company. After a successful
Turnstile check, the API acknowledges the request and queues an email.
The recipient reviews their details and chooses a password from the link within
24 hours, then signs in. The sign-in page also offers a resend. Existing users
can sign in with their usual credentials. See the [account guide](docs/user-guide/overview.md#account-and-access).

Registration requires Cloudflare Turnstile verification. Login asks for it only
after repeated incorrect credentials (by default, three failures in ten minutes).
Vite development supplies the official public test sitekey; the backend must
separately use `TURNSTILE_MODE=local` and the matching official test secret.
Docker needs explicit frontend runtime settings as well. Test keys still need
outbound Cloudflare access and do not provide real bot detection. Follow the
[Turnstile setup and flow](docs/technical/turnstile.md) before testing registration
or a challenged login.

## Personal company workspaces

Enable `PERSONAL_WORKSPACES_ENABLED=true` on the frontend container together with
`personal_workspaces_enabled: true` on the migrated backend. For the Vite development
server, use `VITE_PERSONAL_WORKSPACES_ENABLED=true`. Deployments using the single-company
backend use the default setting of false.

An ordinary account selects its active company in the upper-right account area.
Open **Transport companies** from the user menu to see your linked companies. Search the catalogue by name or GTFS ID, select a result and choose **Add company**. The selected company stays active after an addition.
Each tab remembers its selection. Changing company reloads the current section
and opens its list when leaving a detail or editor. The saved preference supplies
the default for a new tab. If the workspace directory is unavailable, the session
offers a retry before displaying private data.

The agreed [company removal follow-up](docs/technical/workspace-removal.md)
allows removal of any empty personal workspace, including the first company,
while keeping at least one associated company. Its database, API and UI work
follow the documented six-step sequence. The company list includes **Remove** after backend migrations 027 and 028.
Removal requires an empty workspace and at least one surviving company.
The interface explains blockers and checks the latest server state before retrying.

Company associations can be removed from **Transport companies** when the
personal workspace is empty and no processing or cleanup remains pending.
At least one company must remain; the first company follows the same rules.
Other tabs revalidate their selection and require explicit recovery if their
workspace has been removed. See [workspace removal](docs/technical/workspace-removal.md)
and the [account guide](docs/user-guide/overview.md#account-and-access).

## Supervisor workspace

Verified supervisor accounts enter a dedicated read-only workspace, with
operational navigation blocked. The dashboard shows users, sessions, activity
and agency summaries, with server-side filters, pagination and history coverage.
Saved simulations, yearly analyses and supporting resources open in dedicated
read-only detail views. See [saved-work inspection](docs/technical/supervisor-inspection.md) and the
[monitoring dashboard](docs/technical/supervisor-dashboard.md).
Agency-independent identity, cache and historical attribution are described in
[Global supervisor frontend](docs/technical/global-supervisor.md).
Its follow-up final regression gate covers the complete source/bundle suites,
verified affiliation fixtures, a four-language 320-pixel profile and the paired
backend's full-data restore/conversion proof.
The paired local cutover is complete: `super@supsi.ch` now has global supervision
without an agency. [Local verification and data-preservation results](docs/technical/global-supervisor.md)
are recorded separately from the later combined release/staging/production work.
See [Supervisor workspace and session lifecycle](docs/technical/supervisor-session.md).

## Vehicle-block visualization

Saved vehicle blocks open with a space-time diagram that plots time against the
ordered stops, separates multi-line work by route, includes depot connections,
and flags discontinuities caused by missing transfer data. The Map view steps
through every recorded movement, including the initial and final depot legs,
and lists its stops and times. The creation and editing form keeps its compact
timeline for checking the sequence before saving; the saved-block visualization
offers only the Space-time and Map toggle options.

## Production build

```bash
npm run build
npm run preview
```

`dist/` contains both the application and the online guide. Container builds
use the nginx runtime proxy configured through `API_BACKEND_URL`; see
[Docker deployment](docs/deployment/docker.md).

## Tests

Run the permanent unit regressions without network access:

```bash
npm test
```

The browser source suite starts its own Vite server on port `9010`. Its proxy
target is fixed to the local staging backend on port `9005`; tests that do not
need a backend mock every API request, including `/api/v1/version`.

```bash
npm run test:e2e
```

The production-bundle suite verifies `dist/` after a local build. This keeps API
requests on the preview origin, independently of `.env.production`:

```bash
npm run build:local
npm run test:dist
```


For the combined CAPTCHA/supervision release, see the
[real API and PostgreSQL integration checks](docs/technical/combined-release-integration.md).
They use a disposable stack owned by the sibling backend runner.
To exercise mailbox registration through the compiled browser, run
`bash scripts/test_verification_stack.sh` in the paired backend checkout.
The test uses local PostgreSQL and Mailpit, confirms the account and switches
between two personal company workspaces.

The staging smoke suite checks the complete local chain:

- frontend: `http://127.0.0.1:55558`;
- backend: `http://127.0.0.1:9005`;
- PostgreSQL: `127.0.0.1:9004`.

```bash
npm run test:staging
```

Unexpected unmocked API calls or `ECONNREFUSED` messages in browser-test logs
are regressions to investigate even when assertions pass.

## Documentation

- [Documentation index](docs/README.md)
- [User guide](docs/user-guide/overview.md)
- [Yearly analysis](docs/user-guide/yearly-analysis.md)
- [Analysis comparison and export](docs/user-guide/comparison-and-export.md)
- [Technical architecture](docs/technical/architecture.md)
- [API integration](docs/technical/api-integration.md)
- [Turnstile authentication](docs/technical/turnstile.md)

## Release

`.github/workflows/container-release.yml` verifies unit tests, browser tests,
the production build, and the built bundle before publishing a tagged image.
The semantic tag must match the version in `package.json`. Stable pushes to
`main` are also built and deployed to GitHub Pages by
`.github/workflows/deploy.yml` after the configured release-channel check.
