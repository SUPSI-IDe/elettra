# Supervisor monitoring dashboard (step 8)

The monitoring views introduced in step 8 use five `GET /api/v1/supervision`
endpoints: `overview`, `users`, `sessions`, `events` and `agencies`. It never
selects an ordinary user's execution context or requests a calculation. Saved
simulation/resource details and user/event detail inspection are provided by
[step 9](supervisor-inspection.md).

## Views and measures

- Overview separates distinct current active users (valid session seen within
  15 minutes of server time), retained successful logins, logical simulation
  submission events, sampled security rejections and physical saved prediction
  and optimization rows. Physical rows are not added to logical submissions.
  Status counts are the current status of selected existing records.
- Users show current identity, role and affiliation, last retained successful
  login, last seen and valid-session count. Missing history is labelled
  unavailable, never interpreted as proof that a person has never logged in.
- Sessions show login-time agency, login/expiry/last-seen times, current validity
  and recorded revocation. Valid session counts are not online-user counts.
- Activity distinguishes actor from owner/target, and actor agency from resource
  agency. Current names/email replace UUIDs in the lists; technical identifiers
  remain in tooltips and inspection details, including deleted resources.
  Identities absent from the user directory are not reconstructed from events.
- Agencies provide server-side search and pagination for selecting a filter,
  including agencies beyond the first 100 records. Selection does not require
  downloading the complete agency directory.

## Filter semantics

The initial period is the last 30 calendar days. Today, yesterday, the last
7/30 days, this month and this year apply immediately from the period selector.
Custom ranges use date-only fields and an explicit Apply period action. The
active range remains visible while a custom draft is being edited. Refresh
updates relative periods; Reset clears agency/user/list filters too.

Visible date fields and the active-range summary always use `DD.MM.YYYY`,
including in English-language browsers. Text entry is parsed explicitly as
day/month/year; eight-digit numeric entry is formatted automatically. A calendar
button opens the browser date picker where supported and synchronizes its ISO
value with the European text field. Calendar values are not the visible date
representation. Invalid calendar dates and other date formats are rejected;
the API still receives the same UTC bounds.

Both custom endpoint dates are inclusive in the browser's local calendar. The
frontend converts them to the existing explicit UTC `[from, to)` API contract,
including the complete final past day and stopping at now for today. Calendar
arithmetic respects 23/25-hour daylight-saving days. Invalid, reversed, future
and over-366-day ranges are rejected without a request.

Date controls are hidden for current users, agencies and supporting resources;
their API requests still omit dates. All dates is available for sessions, saved
simulations and annual analyses. Moving from that selection to overview/activity
restores an explicit last-30-day range, matching those endpoints' bounded
contract. The agency chooser hides the common filter bar and searches all
agencies through its own list controls.

Agency filters use current affiliation for users/presence, login-time agency for
sessions/login counts and resource agency for events/saved work. Unknown or
historical agency buckets are preserved in the overview. The agency chooser
itself searches all current agencies and receives no date or selected-agency
filter.

The shared filter bar uses a registration-style searchable agency combobox.
Empty selection means All agencies; selecting a suggestion applies its
canonical ID immediately in the current view, keeping period and user context.
The inline clear action and the All agencies option restore the unfiltered
agency scope. Unselected text is restored on Escape/outside focus rather than
silently broadening the applied filter.

Suggestions use only `GET /api/v1/supervision/agency-options`, a supervisor-only
read of the complete name/ID directory without work counts or history metadata.
The first focus loads it once; subsequent typing filters locally, immediately,
and renders at most 20 matches. The session-scoped in-memory cache is shared
across dashboard mounts, with no TTL because agencies are static. It is cleared
on logout, credential changes, non-supervisor identity verification and 403.
Concurrent loads share one request; failed responses are not cached. Pending
results cannot update an unmounted view or another session. Lookup failures
preserve the applied scope; 401/403 follow the dashboard's session/denial flow,
including cancellation of pending private results. Registration logic and its
network-preview calls are not initialized by this supervisor control.

Supervisors can search for a user by name or email directly in Sessions,
Activity, Agencies, Fleet, Vehicle blocks, Custom stops, Trips and routes,
Simulations and Yearly analyses.
Sessions match the selected user, Activity defaults to the actor and can switch
to the owner or target, and saved work matches the owner. Agencies lists every
agency where the selected user has a personal workspace. The overview remains
agency-wide. Clearing a user filter preserves the agency filter.

Search, category, action, session status and 20/50/100-row pagination run on the
server. Filter/page-size changes restart at the first page. Pages are live views
and can shift as data changes. Language changes preserve selected filters,
unsubmitted drafts and pagination without sending another request.

## Coverage, privacy and failures

The UI omits account descriptions, expandable view/period instructions, snapshot
diagnostics and long coverage/attribution explanations. Partial history keeps a
compact translated label, including on empty views. Security counts retain the
lower-bound sign. Coverage metadata is still validated and used to detect
unsupported responses; removing explanatory UI does not change API semantics.

Requests use `cache: no-store`, the current Bearer credential and a 15-second
timeout. Filter changes, tab changes and cleanup cancel pending requests;
generation and identity checks prevent late responses from restoring stale data.
Consultation payloads, filters and role authority are not persisted in browser
storage. API values are rendered as text; no arbitrary links, raw JSON metadata
or validation/error payloads are inserted into the page.

Transient/invalid responses clear old results and show a retry; no zero totals
are fabricated. A 422 explains that filters were rejected. A 401 follows the
session-expiry flow. A 403 removes consultation data and offers fresh identity
verification while preserving the current credential.

## Permanent regressions

`tests/supervision-api.test.mjs` checks request boundaries, date windows,
no-store/authentication/cancellation and translations. The shared
`test-support/supervision-dashboard-scenarios.js` runs against source and compiled
bundles; it covers metrics, agency/user filters, pagination, actor/owner scope,
failure/retry, stale responses, inert text, storage isolation, languages and
desktop/mobile widths. Every unexpected API call fails its fixture. The existing
session regressions also exercise the dashboard as the supervisor's landing view.

Validated on 2026-11-29: 1,075 unit tests, 180 targeted source-browser regressions
on desktop/mobile, and the complete 141-test compiled-bundle suite passed.
Both normal production build and `build:local` succeeded, retaining the existing
bundle-size warning. Bundle tests use `build:local` so `.env.production` cannot
redirect their API calls away from the preview origin; origin assertions remain
enabled. API fixtures were deterministic, with no unexpected proxy failures.
Complete source-suite and live frontend/backend/database release checks remain
part of the later integration step; these results do not claim deployment validation.

The [global supervisor follow-up](global-supervisor.md) adds explicit global and
unknown context labels, immutable login-role display and the preserved-agency
source/filter without changing agency inspection filter semantics.

## Navigation and display labels

The supervisor's eight sections use the primary sidebar (the same links appear
in the mobile menu). Only the current section is highlighted. A section-only
`#supervision?view=events` bookmark supports refresh, Back/Forward and opening
links in another tab. Agency/user selections and response payloads remain scoped
to the in-memory authenticated workspace. The menu never exposes ordinary
execution pages to a supervisor or supervision sections to ordinary accounts.

Consultation filters provide period presets and date-only custom ranges.
Activity groups category under action, actor agency under actor,
and resource type under the readable resource name. Outcomes have text badges.
Automatic processes are labelled explicitly; their owner is never substituted
for the actor. Unavailable/deleted users have a translated fallback rather than
an unexplained UUID. Current profile/resource names are presentation labels;
login roles and historical agency snapshots retain their stored meaning.

Technical explanatory blocks and metric-description tooltips are removed.
Partial history has a compact label and sampled security counts retain the
lower-bound sign. Event inspection uses
server-verified reference availability. Unavailable targets have a clear notice
and no action button, while their historical event and surviving references
remain consultable. Legacy deletion events also suppress their deleted primary
target. Direct/stale work links that return 404 show an unavailable-resource
message without implying that simulation data was removed by audit retention.

All supervisor sections and saved-detail views use the same centered loading
popup and spinner as simulation results, with the shared translated loading
messages. Filters and navigation remain usable during requests. Completion,
errors, superseding requests and navigation remove the pending popup with the
rest of the view; changing language does not issue another request.

## Calendar-filter follow-up (2026-12-01)

The period controls and copy cleanup require frontend changes only. The backend
UTC/date-filter contract, authorization, saved work and database schema are
unchanged. Period conversion regressions are in
`tests/supervision-period.test.mjs`, including inclusive end dates, single-day
ranges, both DST transitions, future/invalid dates and the server's interval cap.

Dedicated validation passed 43 unit/API-contract checks, the focused dashboard
and inspection selections on desktop/mobile, and 52 compiled dashboard/detail
checks. Three further compiled checks passed after the final user-context
visibility adjustment. Existing tests now exercise date-only drafts, preset
requests, all-date list scope, restoration from details and removal of verbose
copy in all four languages. Fixtures reject unexpected API requests. Complete
repository suites remain reserved for the later main-branch release check.
