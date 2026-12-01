# Supervisor workspace and session lifecycle

The frontend recognizes `admin`, `analyst`, `viewer`, and `supervisor` from a
successful `/auth/me` response. A stored token alone does not unlock the
application. Role strings in local storage and decoded JWT claims do not grant
navigation access. The verified identity is held in memory and bound to the
credential that obtained it; the backend remains responsible for authorization.

Global supervisors keep an explicit null current affiliation and use the
[global supervisor frontend](global-supervisor.md) behavior for header, profile
and caches. Ordinary roles still require an agency; affiliated legacy supervisors
remain supported until coordinated cutover.

## Workspace entry

A supervisor’s default entry after login is `#supervision`; valid saved-detail
bookmarks retain their inspection target on refresh. The sidebar and logo
lead to that workspace. Operational bookmarks, direct hash changes, and browser
Back/Forward resolve to the supervisor entry without initializing operational
pages. Ordinary accounts cannot open the supervisor workspace. All verified
accounts retain access to About and their own account settings.

The workspace includes a translated monitoring dashboard with overview, users,
sessions, activity and agencies, plus [saved-work inspection](supervisor-inspection.md). See [Monitoring dashboard](supervisor-dashboard.md) for filter and
coverage semantics.

## Identity failures and session changes

- HTTP 401 for the current credential clears the session and returns to login.
  Public login failures and late responses for an older credential do not
  invalidate a newer session. HTTP 403 remains an authorization error.
- If `/auth/me` fails temporarily or returns an unsupported identity, protected
  navigation stays closed. The token is retained and a dedicated screen offers
  retry or logout. Profile/agency loading has an eight-second timeout.
- A credential change in another tab immediately clears the old workspace and
  private caches, then verifies the new identity. Generations prevent stale
  asynchronous responses from restoring an old identity.
- Logout starts `POST /auth/logout` with the captured credential, then clears
  local authentication and private caches immediately. If remote revocation
  cannot be confirmed within five seconds, the login screen explains that
  result. A pending logout cannot block revocation of a newer session.
- A successful email or password change returns to login because the backend
  revokes those sessions. A name-only change refreshes the verified profile and
  keeps the session. Agency affiliation stays read-only in account settings.

Cache cleanup includes user/agency identifiers, fleet/model collections, the
legacy active annual-analysis cache, and model flash data. Language and usage
notice preferences are preserved. No inspection payload or role authority is
persisted in local storage.

## Regression coverage

`tests/session-identity.test.mjs`, `tests/client-session-races.test.mjs`, and
`tests/session-cache-reset.test.mjs` cover verified identity binding, role-based
routes, stale responses, logout requests, and private-cache cleanup.

`test-support/supervisor-session-scenarios.js` is shared by source and production
bundle browser suites. It exercises all roles, denied routes, login/logout,
credential edits, retry, cross-tab changes, stale requests, four languages, and
viewport widths from 320 to 1440 pixels. Its API fixtures reject unexpected
requests; the source suite also has a deterministic global version endpoint
through the Vite E2E configuration.
