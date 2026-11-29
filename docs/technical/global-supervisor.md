# Global supervisor frontend (follow-up step 6)

The frontend supports the agency-independent supervisor contract implemented in
backend follow-up steps 1–5. Both repositories remain on
`codex/captcha-monitoring-supervisor`. This step changes no deployment database,
account affiliation, stored simulation, migration, foreign key or ownership rule.
Step 7's final verification and the completed step-8 local cutover are recorded below.

## Verified identity and account settings

Only a verified `/auth/me` response establishes the current user and role. A
supervisor with explicit null `company_id` has global scope; its canonical null
is retained in memory and cannot fall back to a stale `agency_id` alias. Ordinary
roles still require an agency. Missing/blank/wrong-type affiliation cannot unlock
an ordinary workspace, even when a previous agency remains in browser storage.
Legacy affiliated supervisors remain supported during schema expansion.

The header displays the translated global-supervision context. Account settings
show a global-scope explanation and hide the agency field for that identity.
Neither screen performs an account-agency lookup for global scope. Name/email
and password remain the only editable profile data. Requests never submit role
or affiliation, and global accounts gain no business-editing permissions.

Session verification clears previous display affiliation before awaiting the
server. Verified identity uses canonical scope for comparisons. Global sessions
remove stored agency identifiers/names instead of writing `null` as text, an
empty fake agency, or a global GTFS entity. Account/role/agency/credential changes
clear the existing fleet/model/annual-analysis caches and flash data; language
and usage-notice preferences stay intact. Cache cleanup is browser-local and
does not delete saved database records.

Cross-tab changes discard the previous verified identity immediately. Generation
and credential checks still prevent late responses from restoring an older
account/agency. Login, reload, retry, logout, history, credential revocation and
profile changes retain the existing [session lifecycle](supervisor-session.md).
A name-only edit preserves the session; email/password changes require login.

## Monitoring and historical agency attribution

Agency selection inside supervision remains an independent inspection filter.
The global user's lack of an affiliation does not preset, remove or broaden that
filter. Real agencies remain selectable, and saved work retains its actual agency.

Display uses the API's context for each surface:

- Current users and overview distribution use `agency_scope`.
- Sessions use immutable `agency_scope_at_login` and show `role_at_login`; an
  unknown legacy login role is not inferred from today's profile.
- Events use immutable `actor_agency_scope`, separately from resource agency.
- Work uses the effective agency and `agency_context_source`, including the new
  `preserved_before_global_scope` list filter and translated source label.

Known global identities and unknown/historical agency evidence have distinct
labels. A global owner does not make its saved work global. Legacy named agency
responses remain readable when additive scope fields are absent.

Saved-work details show a historical-attribution section when immutable
`agency_provenance` is present: captured agency ID/name, owner, capture time and
conversion operation. Current ownership stays separate, and a provenance-owner
mismatch has a translated integrity note. Creation-time snapshots retain their
backend precedence. Inputs/results/references are displayed through existing
read-only inspection and are never resaved, repaired or recalculated.

Header, profile, tables, preserved-source filters, provenance and warning labels
are translated in English, Italian, French and German. Language changes preserve
filters and saved values without repeating detail reads.

## Tests and isolation

Permanent unit tests cover canonical null versus stale aliases, ordinary-role
rejection, scope labels, translation coverage, cache cleanup and manifest guards.
Shared source/bundle browser scenarios cover both global and legacy affiliated
supervisors, all ordinary roles, reload/bookmarks/history, cross-tab account
changes, login/logout, profile/password/email changes, responsive layouts and all
four languages. Dashboard/inspection fixtures now use a real global identity.
Positive ordinary fixtures include their required synthetic affiliation.

In source and preview browser suites, `ELETTRA_E2E_VERSION` enables deterministic
version mocking and a local failure for any unmocked `/api/` or `/auth/` request.
That middleware is test-only and never forwards missing mocks to the operational
backend. Dedicated API/identity fixtures remain explicit; ordinary malformed
identity tests are not normalized into valid accounts by a global mock.

The [real integration](combined-release-integration.md) uses a disposable,
label-guarded API/PostgreSQL/MinIO stack and the current compiled frontend. Its
supervisor is promoted by the real operator after saving a legacy annual
analysis. Tests inspect that preserved work and update only the supervisor's own
name, comparing all other user fields/users and every public business/state/
provenance table. Existing backend full-typed-data preservation proofs remain
unchanged; no operational database is used for these tests.

Run Docker integration setup/teardown separately from source/bundle browser
runs on shared hosts: network-interface changes can interrupt Chromium imports.
API readiness has a bounded sixty-second deadline for cold scientific-module
imports and records container state if startup fails. This is test tooling;
production startup behavior and permissions are unchanged.

## Verification (2026-11-29)

- Complete unit suite: **1,136 passed**; production build passed (the existing
  large-chunk warning remains).
- Complete source browser execution: 1,476 collected, 1,345 passed, 72 optional
  guide-image captures skipped and 59 initial failures. These failures were
  missing synthetic-agency responses in export/row-action fixtures, a role-change
  fixture needing a verified reload, and guide cases exceeding their existing
  30-second timeout with eight workers. All affected files plus the pagination
  fixture with a late agency mock were rerun with the default four workers:
  **138 passed**, covering every initially failed case. Application code was
  unchanged between these executions; no timeout or assertion was relaxed.
- Complete production-bundle browser suite: **191 passed**.
- Real compiled-frontend/API/PostgreSQL/MinIO integration: **20 passed** on
  desktop/mobile, including the preserved-analysis and all-business-table checks.
  Backend runner/target guards: **17 passed**, paired with backend commit
  `010eeca`.
- Final source recheck and bundle logs contain no unmocked API requests,
  `ECONNREFUSED` or `ERR_NETWORK_CHANGED`. The earlier missing mocks were
  investigated and corrected. All test/build processes used at most eight
  allowed logical CPUs; no Docker setup/teardown overlapped the final browser runs.
- Mobile German inspection/320-pixel global-entry screenshots were visually
  checked. Final read-only operational checks confirmed schema 015, the still
  affiliated supervisor and HTTP 200 from both deployment services.

Ignored local evidence under `logs/` includes
`global-supervisor-step6-unit-verified.log`,
`global-supervisor-step6-production-build.log`,
`global-supervisor-step6-browser-final.log` (the complete initial execution),
`global-supervisor-step6-browser-recheck.log`,
`global-supervisor-step6-dist.log`,
`global-supervisor-step6-live-complete-20261129/browser.log`,
`global-supervisor-step6-runner-guards.log` and
`global-supervisor-step6-operational-readonly.json`.
The initial failure evidence is retained separately from the passing recheck.
No release, migration, account conversion or operational deployment was performed.

## Final regression gate (follow-up step 7)

The final source execution passed **1,404 tests**, with 72 optional guide-image
captures skipped; the complete compiled-bundle execution passed **191 tests**.
Both finished on the final fixtures with four workers, without automatic retries,
unmocked API calls, connection-refused errors or network-change interruptions.
The unit suite passed **1,136 tests** and the production build passed with the
existing chunk-size warning. The real desktop/mobile API/SQL integration passed
**20 tests**. Backend verification passed **2,199 tests** (74 optional skips),
with additional final PostgreSQL 16/18 compatibility/storage checks.

Both paginated operational-list fixtures now install their synthetic agency
before setup navigation and require its verified header label. The bundle fixture
also requires the label. Global settings are verified in all four languages at
320 pixels. These checks protect against a page appearing usable while an
unmocked account-agency request fails later.

An initial source execution was interrupted after finding two such requests;
the entire suite was restarted after correction. Its evidence is retained
separately. Final logs and source/bundle last-run metadata are in ignored
`logs/global-supervisor-step7-*` files/directories. The paired backend records
the fresh whole-database restore/conversion/final-constraint proof before local
cutover; software tests do not substitute for that data gate.

## Completed local cutover (follow-up step 8)

The verified pair is installed at `http://127.0.0.1:55558/elettra/`, through the
owning `elettra-local` Compose project and its existing configuration plus
`compose.global-supervisor.local`. Application sources are frontend `a9e6e7b` and
backend `010eeca`; step-7 verification commits are frontend `54a1cce` and backend
`2f26623`. Only the frontend/backend containers were recreated. Existing runtime
configuration, passwords, JWT/audit keys, model/core identity, database volume and
retention settings were preserved. The original elevation worker resumed healthy.

The fresh frozen-source backup was restored and compared in full before migration:
**31 original tables / 20,961,242 rows**. The actual source comparison checked all
32 expanded tables and the exact target/session/audit delta. Schema 016 and its
final constraint are active. `super@supsi.ch` is now a global supervisor without
an agency; its password/UUID/creation time and saved work remain unchanged. Only
its outstanding session was revoked, so it must sign in again with the same
password. Ordinary users retain their account/agency/session data.

The actual compiled UI passed global profile/header checks in four languages at
320 pixels, no account-agency request, independent inspection filters, real global
login snapshots, old-token rejection, operational API refusal and logout/replay.
Public saved payloads for nine existing resource kinds matched their pre-cutover
fingerprints. Full post-start comparisons preserved business/user/state/provenance
contents and all prior audit/session history; normal new observations were
accounted for separately. Steady mobile visual QA passed after drawer transitions
finished. No calculation, business repair or scientific resave was performed.

Backend `docs/global-supervisor-cutover.md` records image identities, complete
preservation evidence and operational details. Private evidence is referenced by
`infra/global-supervisor-cutover-path.local` outside Git. No push, tag, release,
staging or production operation was performed; work stops at step 8.
