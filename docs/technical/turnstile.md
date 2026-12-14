# Turnstile authentication integration

Registration mounts the reusable CAPTCHA component and sends its token to
`POST /auth/register`. Login mounts it only when requested by the backend and
sends the token to `POST /auth/login`. No real widget credentials are required
for local development.

For end-user instructions, see [Account and access](../user-guide/overview.md#account-and-access).
The online guide includes the same security guidance in all four app languages.

## Registration flow

The submit button starts disabled and becomes available only after verification.
Local field validation does not spend the token. During an API request, fields
and retry controls are locked and duplicate submissions are ignored. The API
client sends the name, email, company ID, language and `captcha_token`, preserving
structured backend error codes/status without retaining raw validation inputs.

CAPTCHA errors are translated in the four app languages. Backend validation,
quota and network errors retain a readable message. Every
failed request discards the previous challenge and creates a new one, because
the backend may already have redeemed the token. Account fields are preserved.
No registration request is retried automatically.

Language changes translate registration in place instead of reloading its
partial, preserving entered fields, pending requests, and visible feedback.
The CAPTCHA itself is recreated in the selected language with a fresh token.

An accepted request clears the widget and displays the conditional email receipt.
The recipient opens the link to choose a password and complete the account.
Resending from login uses a fresh widget with action `email_verification_request`.
Leaving the page aborts a pending browser request and removes the widget. Late responses cannot update another page or navigate it.
Tokens are never persisted in local/session storage or included in error objects.

## Conditional login flow

A clean login sends only email/password, without creating a widget, fetching its
configuration, or loading Cloudflare's script. The backend decides when CAPTCHA
is necessary (currently after three credential failures in ten minutes per
normalized email); the browser does not count failures itself.

`AuthApiError.captchaRequired` preserves a strict boolean from
`detail.captcha_required`, with `null` when absent/invalid. The form responds to
`captchaRequired: true` or the known `captcha_*` codes, including the third
credential failure's HTTP 401 hint or HTTP 403 on an already-protected account.
It mounts the shared widget with action `login`, keeps email/password/remember
preference, and disables submission until a token is verified. Programmatic
submissions obey the same guard. Required/invalid/expired/unavailable errors and
credential errors are translated in all four app languages.

The next request adds `captcha_token`; ordinary logins omit that property. Every
failed verified submission discards its previous token, including HTTP 429,
service failures, and network failures. No request is retried automatically.
A boolean `false` from the backend clears the visible requirement when its window
has expired or another successful login has reset it. Request quotas remain
enforced server-side even after successful verification.

Changing to another email removes the widget and token. Changes to case or
surrounding whitespace preserve it. Returning to a protected email still needs
the server's decision; editing email cannot bypass server protection. Old widget
callbacks cannot restore a discarded token.

Language changes translate the form in place, retain fields and pending requests,
and recreate any widget with a fresh token. Inputs and retry controls are locked
while submitting; pending and successful requests cannot submit twice. A
successful login removes the widget, preserves existing session/remember-email
behavior, and opens home. Leaving the page aborts login/profile requests, removes
the widget, cancels delayed navigation, and ignores late responses so they cannot
persist a late login result or overwrite profile data on another page.

## Public configuration

`getTurnstileConfig()` reads the shared `runtime-config.json` loader used by
CARTO. Concurrent consumers share one uncached HTTP fetch. A failed or malformed
configuration fetch can be retried. Runtime Turnstile settings always take
precedence as a complete pair over Vite build settings.

| Environment | Mode | Public sitekey |
| --- | --- | --- |
| Local Vite development | `development` by default | `1x00000000000000000000AA` by default |
| Local container validation | Explicit `development` (legacy alias `local`) | An official test sitekey |
| Staging | `staging` | Real staging widget sitekey |
| Production | `production` | Real production widget sitekey |

Set `VITE_TURNSTILE_MODE` and `VITE_TURNSTILE_SITE_KEY` for local/static Vite
configuration. A production build without explicit configuration does not fall
back to test keys. For containers, set `TURNSTILE_MODE` and `TURNSTILE_SITE_KEY`
at startup; the existing entrypoint writes only these public values alongside
the CARTO key. Do not provide backend secret keys to the frontend.

The container requires both widget variables before starting Nginx. Set
`ELETTRA_DEPLOYMENT_ENV` independently to the target environment. A mismatch
stops startup. Existing stacks that explicitly supply `TURNSTILE_MODE=local`
can continue using their development widget.
Staging/production modes reject all official test sitekeys. Explicit local mode
accepts only those test keys. A bad runtime pair never falls back to a developer's
local build settings. Runtime JSON remains served without browser caching.

The official test keys cover visible/invisible pass/fail and forced interaction;
the corresponding backend test secret must be configured separately. Real
Cloudflare scripts and HTTPS connectivity are still required for manual tests
with test keys. Automated tests mock the provider and do not contact Cloudflare.

Cloudflare's dashboard **Managed** setting controls how its widget challenges a
visitor; keep it for the staging and production widgets. It is separate from
the application's `local`/`staging`/`production` mode, which validates the allowed
key type. One environment's sitekey serves both forms, using different actions.
The local always-pass widget may immediately show success and a test warning;
that confirms test rendering, not real bot detection.

### Troubleshooting configuration and connectivity

| Symptom | Check |
| --- | --- |
| Widget absent on a clean login | Expected; it mounts only after the backend requests verification |
| Registration submit stays disabled | Wait for verification, then use the retry control on error/expiry; check browser access to Cloudflare's script |
| Vite works but Docker does not | Inspect Docker's public runtime mode/sitekey and compiled image; Vite defaults do not configure nginx |
| Widget succeeds but API returns 403 | Check matching frontend/backend environment, allowed hostname, expected action, and a fresh token |
| API returns 503 | Inspect backend configuration, outbound Cloudflare connectivity and database readiness; a green widget alone is insufficient |
| API returns 429 | Wait for the request quota to recover; CAPTCHA does not reset it |

Inspect public runtime settings without exposing backend secrets or logging
tokens. A configuration fetch failure can be retried, but a successfully loaded
JSON object containing an invalid mode/sitekey pair stays cached for the
document. Correct the server settings and reload the page in that case.

## Component contract

```javascript
import { createTurnstileWidget } from "../../utils/turnstile-widget.js";

const captcha = createTurnstileWidget(container, {
  action: "register", // or "login"
  onChange({ state, token }) {
    // Update the form state. Never log or persist tokens.
  },
});

await captcha.mount();
const token = captcha.getToken(); // null until verified
await captcha.reset();           // discard token and create a new challenge
captcha.destroy();               // call from the page cleanup function
```

The controller starts `idle`, then transitions through `loading` and `verifying`
to `verified`, `expired`, `error`, or `unavailable`. `mount()` and `reset()` resolve
to a boolean. `getState()` is available for callers/tests. `destroy()` is
idempotent, clears the token and removes DOM, provider instance, and event
listeners. Tokens live only in the controller and are never persisted or added
to hidden form fields. The authentication API client sends the token explicitly.

The script loader requests Cloudflare's fixed `api.js?render=explicit` URL once
per document, shares the pending request, and supports retry after load errors or
its 15-second deadline. Multiple widget instances share that script.

Expiry, errors, unsupported browsers, and interaction timeouts discard tokens.
The retry button creates a fresh provider instance; callbacks from old instances
cannot restore old tokens. Generation checks also prevent rendering after page
cleanup while configuration or the script is still loading. Provider responses
are never treated as proof of authorization: the backend must verify each token.

Status messages and retry labels use the app's English, German, French, and
Italian translations and an accessible live status region. A language change
recreates the provider instance with the new language and discards its token.
Narrow containers use compact rendering; larger containers use flexible sizing.

## Verification

```bash
taskset --cpu-list 0-7 node --test tests/turnstile.test.mjs tests/carto-basemap.test.mjs
taskset --cpu-list 0-7 node --test tests/auth-api.test.mjs
taskset --cpu-list 0-7 npm run test:e2e -- tests/e2e/login-captcha.spec.js tests/e2e/registration-captcha.spec.js tests/e2e/home.spec.js tests/e2e/usage-notice.spec.js
taskset --cpu-list 0-7 npm run build:local
taskset --cpu-list 0-7 npm run test:dist -- tests/dist/login-captcha.spec.js tests/dist/registration-captcha.spec.js tests/dist/production-bundle.spec.js
```

Unit tests exercise configuration precedence, test-key boundaries, shared loading,
failure recovery, the actual shell JSON writer, and translation completeness.
Browser tests cover desktop/mobile lifecycle, callbacks, retry, cleanup, language
changes, concurrent instances, script failures, and compact layout with a mocked
provider. The same login and registration scenarios run against the production bundle,
including the expected API origin. Choose up to eight permitted CPU IDs if this
machine cannot use 0–7. Source tests for the standalone widget remain available
in `tests/e2e/turnstile-widget.spec.js`.

## Live check on the combined local stack

The backend repository includes `scripts/test_turnstile_local_stack.py`. Run it
from that repository with its virtualenv and at most eight allowed CPUs. It
verifies the real nginx/frontend/backend/PostgreSQL chain on local ports
55558/9005/9004 and calls Cloudflare with the official test keys, without provider
mocks. Start the local verification worker with non-relaying Mailpit. The script reads the link from its loopback inbox (default port 18025, override with `VERIFICATION_TEST_INBOX_PORT`). It confirms one temporary analyst account, checks password
login, the three-error CAPTCHA gate and reset, then removes the account. Before
writing it refuses real modes/keys, unexpected service identities, remote
upstreams/databases, or a leaked frontend secret. It also checks the official
failure and expired-token test responses without changing runtime credentials.

This check belongs to the local workspace, not a remote SUPSI staging or
production deployment. Test keys verify integration; they do not assess real bot
detection. The backend's `docs/turnstile-rollout.md` documents the environment
matrix, Compose overlay and migration/deployment order.

The two local frontend URLs have separate lifecycles: Vite at port 9010 reads
the checkout, while nginx at port 55558 serves its compiled Docker image. Code
edits visible in Vite require an updated frontend image before appearing on
55558. Docker also needs its own runtime `TURNSTILE_MODE`/`TURNSTILE_SITE_KEY`;
Vite's development defaults do not configure nginx. The root workspace's local
`compose.captcha.local` override supplies explicit test settings to both services.

For the optional staging save test, initiate a fresh registration in the staging
UI for a dedicated QA mailbox. Pass its unconsumed proof via the private test
variable `ELETTRA_STAGING_VERIFICATION_PROOF` and its address via
`ELETTRA_STAGING_QA_EMAIL`. The test confirms its own new account, exercises
the initial workspace and removes the temporary account and resources. Tracing
is disabled for this test to keep the proof out of artifacts.

See [environment variables](../deployment/environment-variables.md),
[Cloudflare rendering](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/),
and [widget options](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/widget-configurations/).
