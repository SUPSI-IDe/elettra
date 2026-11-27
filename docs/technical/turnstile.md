# Turnstile registration integration

Registration mounts the reusable CAPTCHA component and sends its token to
`POST /auth/register`. Login does not mount it yet; conditional login protection
is a later step. No real widget credentials are required for local development.

## Registration flow

The submit button starts disabled and becomes available only after verification.
Local field validation does not spend the token. During an API request, fields
and retry controls are locked and duplicate submissions are ignored. The API
client sends only the existing account fields plus `captcha_token`, preserving
structured backend error codes/status without retaining raw validation inputs.

CAPTCHA errors are translated in the four app languages. Backend validation,
duplicate-account errors, and network errors retain a readable message. Every
failed request discards the previous challenge and creates a new one, because
the backend may already have redeemed the token. Account fields are preserved.
No registration request is retried automatically.

Language changes translate registration in place instead of reloading its
partial, preserving entered fields, pending requests, and visible feedback.
The CAPTCHA itself is recreated in the selected language with a fresh token.

Success clears the widget, keeps submission disabled, and redirects to login.
Leaving the page aborts a pending browser request, removes the widget and cancels
the redirect timer. Late responses cannot update another page or navigate it.
Tokens are never persisted in local/session storage or included in error objects.

## Public configuration

`getTurnstileConfig()` reads the shared `runtime-config.json` loader used by
CARTO. Concurrent consumers share one uncached HTTP fetch. A failed or malformed
configuration fetch can be retried. Runtime Turnstile settings always take
precedence as a complete pair over Vite build settings.

| Environment | Mode | Public sitekey |
| --- | --- | --- |
| Local Vite development | `local` by default | `1x00000000000000000000AA` by default |
| Local container validation | Explicit `local` | An official test sitekey |
| Staging | `staging` | Real staging widget sitekey |
| Production | `production` | Real production widget sitekey |

Set `VITE_TURNSTILE_MODE` and `VITE_TURNSTILE_SITE_KEY` for local/static Vite
configuration. A production build without explicit configuration does not fall
back to test keys. For containers, set `TURNSTILE_MODE` and `TURNSTILE_SITE_KEY`
at startup; the existing entrypoint writes only these public values alongside
the CARTO key. Do not provide backend secret keys to the frontend.

Omitting both runtime variables still allows other app pages to load, but a
production bundle without public Turnstile configuration cannot register users.
If either runtime variable is configured, both must be valid.
Staging/production modes reject all official test sitekeys. Explicit local mode
accepts only those test keys. A bad runtime pair never falls back to a developer's
local build settings. Runtime JSON remains served without browser caching.

The official test keys cover visible/invisible pass/fail and forced interaction;
the corresponding backend test secret must be configured separately. Real
Cloudflare scripts and HTTPS connectivity are still required for manual tests
with test keys. Automated tests mock the provider and do not contact Cloudflare.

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
to hidden form fields. The registration API client sends the token explicitly.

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
taskset --cpu-list 0-7 npm run test:e2e -- tests/e2e/registration-captcha.spec.js tests/e2e/register-agency-preview.spec.js
taskset --cpu-list 0-7 npm run build:local
taskset --cpu-list 0-7 npm run test:dist -- tests/dist/registration-captcha.spec.js tests/dist/production-bundle.spec.js
```

Unit tests exercise configuration precedence, test-key boundaries, shared loading,
failure recovery, the actual shell JSON writer, and translation completeness.
Browser tests cover desktop/mobile lifecycle, callbacks, retry, cleanup, language
changes, concurrent instances, script failures, and compact layout with a mocked
provider. The same registration scenarios run against the production bundle,
including the expected API origin. Choose up to eight permitted CPU IDs if this
machine cannot use 0–7. Source tests for the standalone widget remain available
in `tests/e2e/turnstile-widget.spec.js`.

The optional real-data staging save test creates a temporary account through the
public registration API. It now requires `ELETTRA_STAGING_CAPTCHA_TOKEN`, supplied
as a fresh token for action `register` on the staging host. Only an explicitly
local-mode backend can use `XXXX.DUMMY.TOKEN.XXXX`. Missing configuration fails
before any staging writes; there is no CAPTCHA bypass or silent test skip.

See [environment variables](../deployment/environment-variables.md),
[Cloudflare rendering](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/),
and [widget options](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/widget-configurations/).
