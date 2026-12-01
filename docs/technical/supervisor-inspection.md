# Saved-work inspection (step 9)

The supervisor dashboard includes paginated lists of saved predictions,
optimizations, yearly analyses and all six supporting resource kinds. It also
opens user and retained-event details. Every request uses the dedicated
supervision endpoints introduced in backend step 6. Ordinary execution pages
and domain result renderers are not initialized by inspection navigation.

## Lists and navigation

Work lists intersect owner, work-agency attribution and date filters; simulation
lists additionally filter kind and status. Agency attribution is explicitly
recorded, derived from current evidence, or unknown. Supporting resources have
no creation timestamps, so their lists receive no date filters. Missing owners,
timestamps and durations are not inferred from other fields.

The `#supervision-detail?kind=…&id=…` route accepts a fixed set of kinds and UUID
identifiers. Only verified supervisors can enter it. Refresh, direct bookmarks,
manual hash changes and Back/Forward resolve the requested identifier. Only
kind and ID are serialized into the URL; response payloads and workspace filters
are not written to history state.

Returning to the dashboard restores selected filters, pagination and unapplied
drafts from one memory-only bookmark bound to the credential, user, role and
agency. List data is fetched again. Session/identity changes and denied access
discard that bookmark. A full browser reload intentionally loses filter memory.

Related links require an available reference, a canonical internal supervision
URL, a supported kind and the same UUID as the reference. Foreign URLs, ordinary
API paths, additional filters and mismatched IDs are never followed. The
GTFS-trip to auxiliary-trip mapping is supported. Missing/deleted references and
available references without a dedicated inspection page remain visible as
noninteractive identifiers; saved GTFS/weather support data is read from the
returned snapshot only.

## Saved details

The detail client requires schema version 1, `read_only: true`, matching target
identity/type and compatible result availability. Parameters/assumptions,
available results, related snapshots, owner/agency attribution, timestamps and
integrity warnings are displayed from the explicit DTO. Results marked
`not_computed`, `unavailable` or `not_applicable` remain distinct from an available
empty result. Recorded zero/null/empty values stay distinct. Durations use only
the server's recorded value.

Nested saved data is displayed as inert text with lazy expansion and 20-item
increments. Expanding data and changing language issue no requests, and preserve
expanded sections and visible-item counts. Arbitrary strings are never converted
to links or HTML. This viewer makes no routing, weather, model, object-store,
solver, repair or summary-rebuilding requests.

User detail shortcuts explicitly distinguish activity as actor from activity as
owner/target. Event details expose sanitized retained metadata and supported
resource/run references. Neither interface impersonates the inspected owner.

## Authorization, audit and errors

Every detail GET requires the backend's durable `supervision.detail_viewed` audit
before returning private data. Language changes and expansion reuse the current
response; retry and deliberate navigation make a new audited request.
Requests use the current Bearer credential, `cache: no-store` and a 15-second
timeout. A missing record returns a read-only 404 state; audit/storage failure
returns a retryable 503. A 403 clears detail data and workspace memory without
pretending the session expired; a 401 invokes the session-expiry flow.

Changing view/session cancels pending work; generation and identity checks
prevent late responses from restoring old data. Inspection payloads are never
stored in local/session storage or browser history.

Permanent regressions are in `tests/inspection.test.mjs` and the shared
`test-support/inspection-scenarios.js`, run against source and compiled bundles.
They cover every kind, navigation, availability, references, request boundaries,
storage/scope isolation, failures, languages and desktop/mobile widths.

## Validation

Validated on 2026-11-29 with 1096 unit tests, 146 targeted source-browser tests
across desktop/mobile (142 regressions plus four filter/session-boundary cases),
and the complete 162-test production-bundle suite. All passed. The bundle was
built with `build:local` to preserve same-origin API checks; the existing bundle
size warning remains. Browser fixtures rejected unexpected calls and origin
changes. Desktop/mobile screenshots and all four interface languages were checked.

These checks use deterministic API fixtures. Complete source-suite and live
frontend/backend/database verification belong to the subsequent integration
step; release/deployment and physical retention cleanup remain subsequent work.

The [global supervisor follow-up](global-supervisor.md) also displays immutable
agency provenance, its captured owner/time/operation and translated integrity
notes. Stored inputs/results remain unchanged and read-only.
