# Password-manager follow-up: local verification

Verified on 2026-12-01, on `codex/password-recovery` in both repositories.

## Implementation and deployment

1. Backend `92069cc`: `POST /auth/password-reset/context` resolves the account
   only from a live, bound reset proof. Lookup does not consume the proof.
2. Frontend `c983966`: a readonly email field identifies the recovered account
   using `autocomplete="username"`, independently of the signed-in account.
3. Frontend `df09522`: successful confirmation removes the populated form
   without resetting its fields first. Pending credential fields remain enabled
   and readonly; failures retain the form. Completion survives language changes
   and expired retry countdowns.
4. Local verification and this record are committed separately after deployment.

The owning `elettra-local` Compose project now serves application code from
backend `92069cc` and frontend `df09522`. The application is available at
`http://localhost:55558/elettra/`; development email is captured by Mailpit at
`http://localhost:18025/`. The final verification commit changes documentation
only, so it does not require rebuilding these application images.

Only the API and frontend containers were recreated. Existing database, MinIO,
elevation worker, recovery worker, maintenance and Mailpit container identities
were preserved. Configuration secrets and mounts were unchanged. There was no
SQL migration, database initialization, restored database or account reset.

Before/after checks matched the current users/credential fingerprint and saved
prediction, optimization, annual-analysis and shift counts. A real local
Turnstile request produced a new captured email. Its proof returned the correct
account through the actual proxy/API/storage path and populated the desktop and
mobile forms. Unknown proofs returned a generic error with no account identity.
No password confirmation was submitted against an existing local account.

## Dedicated checks

| Check | Result |
| --- | --- |
| Backend request, confirmation and context, isolated PostgreSQL 18 | 42 passed |
| Frontend recovery API/unit contract | 5 passed |
| Final source account/context and stalled-profile selection, desktop/mobile | 14 passed |
| Final source success/removal/pending/language/countdown selection, desktop/mobile | 8 passed |
| Complete compiled password-reset browser file | 23 passed |
| Production frontend build | Passed |
| Deployed desktop/mobile context and form smoke | Passed; no browser or local-request errors |
| Runtime and data-conservation checks | Passed |

The initial dedicated source request/reset run passed 72 cases and failed two
stalled-profile tests before application startup completed. Traces showed the
entry token had not yet been scrubbed and no profile/context fetch had begun.
The tests now wait for application startup with the profile still deliberately
blocked, then verify that recovery renders and edits survive. Both variants
passed in the final source selection and the compiled test file. No failed
proxy request or missing API mock was accepted as a passing result.

The focused success tests also verify that the username and submitted password
remain populated at form removal, errors preserve editable fields, secrets stay
out of URLs/browser storage, and unrelated/newer sessions are preserved. The
existing Passlib deprecation and bundle-size warnings remain visible.

Full unit and browser suites were intentionally deferred, as requested, until
the later main-branch verification before pushing. No merge, push or release
was part of this local deployment.

## Native browser prompt

Headless checks validate the password-manager form contract, not browser chrome
or profile preferences. Observing the native save/update prompt still requires
a successful reset in a normal browser profile with its password manager
enabled. Use the same application hostname as the saved login. The application
does not force a prompt or persist plaintext credentials in application storage.
