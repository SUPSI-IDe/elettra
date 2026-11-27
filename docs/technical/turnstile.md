# Turnstile frontend foundation

The reusable CAPTCHA component is ready for the next authentication integration
steps. Registration and login do not mount it yet, and their API payloads are
unchanged. No real widget credentials are required for local development.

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

Until the forms are connected, omitting both runtime variables preserves the
existing deployment configuration. If either is configured, both must be valid.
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
to hidden form fields. Later API integration must send the token explicitly.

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
taskset --cpu-list 0-7 npm run test:e2e -- tests/e2e/turnstile-widget.spec.js
```

Unit tests exercise configuration precedence, test-key boundaries, shared loading,
failure recovery, the actual shell JSON writer, and translation completeness.
Browser tests cover desktop/mobile lifecycle, callbacks, retry, cleanup, language
changes, concurrent instances, script failures, and compact layout with a mocked
provider. Choose up to eight permitted CPU IDs if this machine cannot use 0–7.

See [environment variables](../deployment/environment-variables.md),
[Cloudflare rendering](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/),
and [widget options](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/widget-configurations/).
