# Public agency client/cache: step 3

`src/api/public-agencies.js` adds the client for backend commit `96521dd` and
proxy commit `aacc1bc`. The registration UI still uses its existing API until
step 4. No backend, database, deployment, authentication or supervisor cache is
changed by this step.

## Consumer API

- `loadPublicAgencies({ signal } = {})`: the public cached loader intended for
  registration. Returns an immutable array of `{id, agency_name, gtfs_agency_id}`.
- `fetchPublicAgencyOptions({ signal } = {})`: a direct client call with the
  same validation, bypassing only the module snapshot. UI consumers should use
  the loader; normal browser/proxy HTTP caching still applies to direct calls.
- `clearPublicAgencyCache()`: explicit invalidation, also aborting the current
  fill. Ordinary login/logout and route changes do not clear public metadata.

The canonical URL is `${API_ROOT}/api/v1/agency/agency-options`, GET without
query parameters or a request body. It sends `Accept: application/json`,
`credentials: omit` and no Authorization header. It never reads account state,
cookies or browser storage, nor calls any supervisor/private endpoint. Normal
HTTP cache behavior remains enabled, compatible with the new Nginx cache.

## Validation and cache lifetime

The response requires `schema_version: 1`, an items array, unique canonical UUIDs
(case-insensitive) and name/GTFS code strings. UUIDs are normalized to lowercase;
only the three public fields are retained and frozen. Duplicate names are
allowed. Empty text remains valid for legacy data; names are kept as literal
text and must still be rendered with textContent by the UI.

The client accepts the backend's maximum configurable bounds (20,000 rows,
8 MiB uncompressed response), and its 4096-Unicode-character field limit. It
cancels oversized declared or streamed bodies, rejects malformed JSON/encoding
and never caches incomplete/invalid responses. Bounded buffer growth avoids
keeping an unbounded collection of tiny stream chunks. Neither raw server
errors nor extra response fields are retained in the public snapshot.

One shared request fills one in-memory snapshot per page lifetime. Concurrent
callers and subsequent mounts reuse it; it has no client TTL because agency
identities are static. A page reload or explicit invalidation clears it. It is
not persisted to localStorage/sessionStorage and is independent of the current
login. This is separate from the credential-scoped supervisor directory cache.

## Errors, deadlines and cancellation

`PublicAgencyError` exposes a generic message, a stable code, optional HTTP
status, `retryAt` (epoch milliseconds) and remaining `retryAfterSeconds`. The
codes are `public_agencies_unavailable`, `public_agencies_invalid_response`,
`public_agencies_rate_limited` and `public_agencies_timeout`. Step 4 will map them
to translated UI messages; server detail strings must never be shown directly.

No background/automatic retries occur. A 429 or 503 Retry-After (seconds or HTTP
date) creates a loader cooldown; subsequent calls during that window reject
locally with updated remaining seconds, without another fetch. Missing/invalid
429 Retry-After falls back to one second; excessive values are bounded to one
hour. Other failures are not cached and permit a deliberate new call. A valid
empty array is a successful directory, not an error.

Each shared fill has a ten-second request/body deadline. A consumer's signal
cancels only that consumer's wait, so leaving one view does not abort a fill
shared with another. Pre-cancelled callers never initiate a request. Explicit
invalidation aborts the fill for all waiters; obsolete responses cannot refill
the cache or replace a new directory. Consumers must still check their own
view lifetime before updating the DOM in step 4.

## Focused validation

```sh
taskset --cpu-list 0-7 node --test \
  tests/public-agencies.test.mjs tests/supervision-agencies.test.mjs
```

Tests cover anonymous requests, shared immutable snapshots, invalid data and
resource limits, Unicode chunk boundaries, sanitized failures, Retry-After,
independent caller cancellation and explicit invalidation with late responses.
The existing supervisor cache tests verify that its privileged behavior remains
separate. No real API, cookies, account credentials or database are used.

## Registration integration (step 4)

Registration now calls `loadPublicAgencies` instead of fetching the paginated
legacy list. Names and GTFS codes filter locally; the chosen canonical UUID
remains the `company_id` submitted with the existing CAPTCHA flow. The network
preview is still fetched only after a choice and never blocks registration if
its optional data is unavailable. Tooltip labels and agency names render as
literal text.

The agency field stays disabled until the directory is ready, including after
CAPTCHA state changes. A failed/malformed load is distinct from a genuinely
empty directory: it has a translated manual Retry button, retaining other form
fields. Retry-After is displayed and disables Retry until it expires, without
an automatic request. Language changes update messages in place. All four
languages are covered.

Autocomplete cleanup is synchronous: leaving the page immediately removes
listeners/timers, cancels the caller's wait and aborts pending preview requests.
The shared public directory fill may finish for another page, but cannot update
a detached form. Returning to registration reuses the public snapshot.

Focused browser scenarios live in
`test-support/registration-agencies-scenarios.js`, shared by source and compiled
suites. They reject unexpected API traffic, assert anonymous reads with cookies
omitted, exercise late-page/code/keyboard selection, remounts during pending
loads, translated retry/cooldown and inert text in suggestions/maps. Existing
registration CAPTCHA and responsive-preview regressions also use the new
public mock. Real account creation, database mutation and email delivery are
not needed for local read-only deployment smoke checks.
