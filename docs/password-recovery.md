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

Backend contract, SQL integration and local Mailpit setup are documented in
the paired backend repository under `docs/password-recovery-*.md`.

The reset fragment is captured by the first entrypoint side effect, before
session loading, router/history parsing or provider scripts. Its value lives
only in module memory and the explicit confirmation POST body. Browser history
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
