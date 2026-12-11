# Combined CAPTCHA / supervision integration

`npm run test:integration` is the dedicated **real API / PostgreSQL** browser
suite. Its config is `playwright.integration.config.js`; its cases are outside
`tests/e2e` and `tests/dist`, so ordinary frontend checks do not discover or write
to running deployments. It requires a manifest produced by the sibling backend's
`scripts/test_combined_release.py`, which owns the entire temporary stack.

Start it from the backend checkout (Python 3.12 virtualenv synchronized with its
lock, cached runtime images, Docker, frontend dependencies and Chromium required):

```bash
.venv/bin/python scripts/test_combined_release.py \
  --suite live --frontend-image nginx:alpine
```

A cached Elettra nginx image is also accepted. The runner builds the current
frontend with `build:local`, mounts those assets and the current proxy/runtime
configuration, and starts the current backend source with real startup checks.
All data, credentials and accounts are synthetic. It removes owned containers,
temporary source/bundle, databases and manifest in cleanup. No release or
existing deployment is changed. Source/runtime IDs and logs remain in its new
output directory (prefer an ignored `logs/` directory via `--output`).

The manifest guard rejects deployment ports, non-loopback origins, mismatched
run IDs, foreign containers and non-synthetic identities. Before any write, the
suite checks the Docker ownership label and test-only HTTP identity. Real auth,
role checks, sessions, CRUD and supervision APIs are never intercepted. External
CAPTCHA/widget and breached-password responses are deterministic; scientific
solver jobs and production provider configuration are outside this suite.

The sibling backend's `scripts/test_verification_stack.sh` runs enabled registration
through a compiled browser, the verification worker and a local Mailpit inbox.
It verifies the new account's first company, then adds and selects another workspace.

Ten scenarios run on desktop Chromium and Pixel 5: closed registration with email verification disabled, conditional login CAPTCHA,
challenged UI login; supervisor UI and agency filters; saved work and redaction;
role/owner refusal and supervisor write/calculation refusal; committed CRUD
audit attribution; audit-failure 503/recovery; unavailable saved work without
fallback; logout/replay and two-device password revocation; global profile and
preserved historical annual analysis. The supervisor is created through real
operator promotion with null current agency and immutable legacy provenance. Inspection checks
fingerprints of every public business/state/provenance table and unchanged user
fields outside the permitted self-name edit, exact detail-event increments, `no-store`, and
unexpected API/network/page errors.

Run the complete source browser suite after Docker setup/cleanup has finished:
Docker network changes and machine suspend can interrupt Chromium module
requests with `ERR_NETWORK_CHANGED` or `ERR_NETWORK_IO_SUSPENDED`. Keep the
source server unchanged and the machine awake during the run. Use the default
four workers within the eight-CPU affinity budget; higher concurrency can push
long browser scenarios beyond their existing deadlines. Preserve interrupted
run evidence and verify affected cases separately before accepting the gate. The
source suite still uses the global deterministic version mock when no backend
is started; investigate unexpected proxy failures. Run unit tests, source E2E,
`build:local`, then bundle E2E with at most eight allowed logical CPUs, using the
commands in the README. Full details, limitations and backend evidence are in
`backend/docs/combined-release-checks.md` in the sibling repository.

## Verification recorded on 2026-11-29

Point 10 was verified with 1110 unit tests, the production build and 162 bundle
browser tests passing. Source browser coverage passed all 673 desktop and 673
mobile cases; 36 optional cases per project were skipped by the suite's normal
conditions. Desktop power/network interruptions and high-concurrency timeouts
were investigated from traces, and all 30 affected desktop cases passed with
four workers. After the machine restart, the entire mobile project was rerun
successfully with four workers. No assertion or application code was weakened.
The dedicated real-stack suite passed all 18 desktop/mobile cases. The sibling
backend records its complete backend and maintenance-runner safety checks.

Final frontend unit/build/mobile/bundle logs are retained locally in the ignored
`logs/step10-final-20261129/` directory. Publication, configured external-provider
verification and deployment remain later, separate operations.
