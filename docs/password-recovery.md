# Password recovery

The login link opens the public `#forgot-password` route, including when a
supervisor or an unavailable session is already present. The form checks the
backend's nonsecret `/auth/password-reset/config` availability before mounting
Turnstile with action `password_reset_request`. It sends a public POST without
the browser's bearer credential and displays the same receipt for every address.
Existing login pages do not add an availability request or load CAPTCHA early.

Requests use the shared loading popup, abort on navigation, reject duplicate
submission, discard CAPTCHA tokens after use/failure and honor bounded
Retry-After feedback. Copy is provided in English, Italian, French and German.
SMTP/queue details are not part of the interface. A disabled service offers
retry and administrator guidance. Backend authorization remains authoritative.

The request introduction, conditional receipt and retry countdown name the
address entered by the user; they never reveal whether that account exists.
Long waits use minutes and seconds. Editing the address discards the previous
client countdown, while every new request still passes the server's shared
limits. An operator's scoped server-side unlock requires reloading an already
blocked page because its existing countdown lives in component memory.

Backend contract, SQL integration and local Mailpit setup are documented in
the paired backend repository under `docs/password-recovery-*.md`.

The reset fragment is captured by the first entrypoint side effect, before
session loading, router/history parsing or provider scripts. Its value lives
only in module memory and the explicit context/confirmation POST bodies. Browser history
is immediately replaced with `#reset-password`, with no secret state. Query
fields never become reset route options. Reload/Back after leaving requires
reopening the original email or requesting another link. A newly opened link
replaces the in-memory proof safely, including while a prior request completes.

Reset pages remain public for expired, unavailable, ordinary and supervisor
sessions. Session changes do not recreate an active reset form or lose its
proof. Success revalidates only the credential captured at submission; the
existing 401 handler clears it only if still current. An unrelated valid session
or a newer login is preserved. No automatic login follows recovery. Passwords
are compared exactly and checked against the 72 UTF-8-byte bcrypt limit.

Before showing password inputs, `POST /auth/password-reset/context` verifies the
proof and supplies the recovered account's email. The readonly `username` field
uses `autocomplete="username"`; both password fields use `new-password`. The
identity comes from the proof, independently of another signed-in account, and
is not persisted in browser storage. Unavailable context can be retried; an
invalid proof cannot expose an account or enable submission.

During confirmation, password inputs remain enabled and become readonly while
the submit button is disabled. After a successful response, the populated form
is removed and history is replaced without secrets, rather than clearing its
values first. Failed requests keep an editable form. This follows password-form
semantics recognized by browser password managers; popup display remains a
browser/profile preference and cannot be asserted by headless browser tests.
The recovery proof is still cleared on completion or departure. These changes
require the paired context endpoint but no SQL migration or new service grants.

Run the permanent frontend gates within eight allowed logical CPUs:

```bash
taskset --cpu-list 0-7 npm test
taskset --cpu-list 0-7 npm run test:e2e
taskset --cpu-list 0-7 npm run build:local
taskset --cpu-list 0-7 npm run test:dist
```

The source suite uses four browser workers and bundle checks use one. Recovery
scenarios reject unexpected API requests and supply deterministic version,
availability and CAPTCHA fixtures. The paired real-stack check has no API/SQL
or SMTP mocks: from the backend checkout run
`scripts/test_combined_release.py --suite recovery` with its virtualenv Python,
optionally selecting a cached Nginx-compatible image with `--frontend-image`.
The harness builds this frontend and starts owned temporary services, including
Mailpit, with no connection to the existing local database or institutional SMTP.
It reads actual captured links and completion messages for ordinary and global
supervisor accounts on desktop/mobile. Private tokens never enter trace output
or committed artifacts. See the backend rollout guide for migration, restricted
roles, Mailpit setup and later authorized SMTP activation.

Do not run Docker lifecycle operations or edit Vite source while browser suites
are active. Preserve failed-run evidence and investigate network/API errors even
if other tests pass. Production provider credentials and deployment activation
remain separate from these local implementation checks.

## Verification recorded on 2026-12-01

- All 1,142 unit tests and the production build passed.
- The complete source suite ran desktop/mobile: 1,481 passed, 72 optional cases
  skipped, and one actual retry-receipt defect was found. A zero-delay timer
  could replace an accepted receipt with “Try again” after a 503/202 sequence.
- A deterministic paused-clock test reproduced that defect before the fix.
  After the isolated fix, all 60 recovery source cases passed on desktop/mobile,
  including provider failures, timer ticks, stalled profiles, early fragment
  scrubbing and existing/newer-account preservation. Unaffected source cases
  were not rerun.
- The complete production-bundle suite then passed all 231 cases.
- Real compiled-frontend/API/SQL regressions passed all 20 existing scenarios.
  The dedicated recovery stack passed 6 desktop/mobile scenarios and captured
  exactly 8 messages in owned Mailpit, with synthetic recipients only.

No unexpected proxy refusals or network-change failures were accepted. Existing
intentional save/cost-failure logs were checked against their dedicated mocks.
The backend's `docs/password-recovery-tests.md` records SQL/API preservation and
full-suite results. No existing local DB migration, push, release or institutional
SMTP activation was performed.
