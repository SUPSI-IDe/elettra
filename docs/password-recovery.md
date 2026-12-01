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
