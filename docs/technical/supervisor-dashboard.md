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

Dates are entered in the browser time zone and sent as explicit UTC instants.
The end is excluded; both dates must be present, increasing and at most 366 days
apart. With no date filters the server defaults overview/activity to 30 days;
sessions include all retained records. The applied overview window comes from
the server response. Current users and agencies are not filtered by these dates.

Agency filters use current affiliation for users/presence, login-time agency for
sessions/login counts and resource agency for events/saved work. Unknown or
historical agency buckets are preserved in the overview. The agency chooser
itself searches all current agencies and receives no date or selected-agency
filter.

Selecting a user from the directory filters sessions by `user_id` and activity
by `actor_user_id`. The activity selector can explicitly switch to owner/target
(`user_id`); those meanings are never silently interchanged. Saved-work lists
also use the selected user as owner. The overview remains
agency-wide, with that distinction stated beside the selected-user context.

Search, category, action, session status and 20/50/100-row pagination run on the
server. Filter/page-size changes restart at the first page. Pages are live views
and can shift as data changes. Language changes preserve selected filters,
unsubmitted drafts and pagination without sending another request.

## Coverage, privacy and failures

Every view shows server snapshot time and audit activation. Per-source coverage
exposes available intervals, current-record-only scope, completeness and
sampling. Incomplete history is explained even for an empty list. Security
counts use a lower-bound sign and a sampling explanation.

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

Consultation filters keep Apply/Reset beside their fields. Period/time-zone help
is expandable. Activity groups category under action, actor agency under actor,
and resource type under the readable resource name. Outcomes have text badges.
Automatic processes are labelled explicitly; their owner is never substituted
for the actor. Unavailable/deleted users have a translated fallback rather than
an unexplained UUID. Current profile/resource names are presentation labels;
login roles and historical agency snapshots retain their stored meaning.

Secondary explanations and coverage details are collapsed by default. The
coverage summary still signals partial history; metric hints use tooltips and
sampled security counts retain the lower-bound sign. Event inspection uses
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
