import { getTurnstileConfig } from "../config/turnstile.js";
import { getCurrentLang, I18N_CHANGE_EVENT, t } from "../i18n/index.js";
import { loadTurnstileScript } from "./turnstile-script.js";

const messageKeys = {
  idle: "captcha.loading",
  loading: "captcha.loading",
  verifying: "captcha.verifying",
  verified: "captcha.verified",
  expired: "captcha.expired",
  error: "captcha.error",
  unavailable: "captcha.unavailable",
};

export function createTurnstileWidget(container, {
  action,
  onChange = () => {},
  configLoader = getTurnstileConfig,
  scriptLoader = loadTurnstileScript,
} = {}) {
  if (!["register", "login", "password_reset_request", "email_verification_request"].includes(action)) throw new Error("Invalid CAPTCHA action");
  if (!container) throw new Error("A CAPTCHA container is required");
  const document = container.ownerDocument;
  const wrapper = document.createElement("div");
  wrapper.dataset.role = "captcha";
  const slot = document.createElement("div");
  slot.dataset.role = "captcha-widget";
  const feedback = document.createElement("p");
  feedback.dataset.role = "captcha-status";
  feedback.setAttribute("role", "status");
  feedback.setAttribute("aria-live", "polite");
  const retry = document.createElement("button");
  retry.type = "button";
  retry.dataset.role = "captcha-retry";
  wrapper.append(slot, feedback, retry);
  container.append(wrapper);

  let state = "idle";
  let token = null;
  let api;
  let widgetId;
  let destroyed = false;
  let generation = 0;
  let mounting;

  const paint = () => {
    wrapper.dataset.state = state;
    wrapper.setAttribute("aria-busy", String(["loading", "verifying"].includes(state)));
    feedback.textContent = t(messageKeys[state]);
    retry.textContent = t("captcha.retry");
    retry.hidden = !["expired", "error", "unavailable"].includes(state);
  };
  const transition = (nextState, nextToken = null) => {
    if (destroyed) return;
    state = nextState;
    token = nextToken;
    paint();
    onChange(Object.freeze({ state, token }));
  };
  const removeWidget = () => {
    if (widgetId !== undefined) {
      try { api.remove(widgetId); } catch { /* The DOM may already be detached. */ }
      widgetId = undefined;
    }
    slot.replaceChildren();
  };

  const mount = () => {
    if (destroyed) return Promise.resolve(false);
    if (mounting) return mounting;
    if (widgetId !== undefined) return Promise.resolve(true);
    const current = ++generation;
    mounting = Promise.resolve().then(async () => {
      let acceptingCallbacks = true;
      try {
        if (destroyed || current !== generation) return false;
        transition("loading");
        const config = await configLoader();
        if (destroyed || current !== generation) return false;
        api = await scriptLoader();
        if (destroyed || current !== generation) return false;
        transition("verifying");
        if (destroyed || current !== generation) return false;
        const active = () => acceptingCallbacks && !destroyed && current === generation;
        widgetId = api.render(slot, {
          sitekey: config.siteKey,
          action,
          language: getCurrentLang(),
          size: container.clientWidth > 0 && container.clientWidth < 300 ? "compact" : "flexible",
          theme: "auto",
          "response-field": false,
          retry: "never",
          "refresh-expired": "manual",
          "refresh-timeout": "manual",
          callback: (value) => {
            if (!active()) return;
            if (typeof value !== "string" || !value.trim() || value.length > 2048) {
              transition("error");
              return;
            }
            transition("verified", value);
          },
          "expired-callback": () => { if (active()) transition("expired"); },
          "timeout-callback": () => { if (active()) transition("expired"); },
          "error-callback": () => {
            if (active()) transition("error");
            return true;
          },
          "unsupported-callback": () => { if (active()) transition("unavailable"); },
        });
        if (destroyed || current !== generation) {
          removeWidget();
          return false;
        }
        if (typeof widgetId !== "string" || !widgetId) throw new Error("CAPTCHA render failed");
        return true;
      } catch {
        acceptingCallbacks = false;
        if (!destroyed && current === generation) {
          removeWidget();
          transition("unavailable");
        }
        return false;
      } finally {
        if (current === generation) mounting = undefined;
      }
    });
    return mounting;
  };

  const reset = () => {
    if (destroyed) return Promise.resolve(false);
    // Recreate the instance so late callbacks from an earlier challenge cannot
    // restore a token after a retry, language change or failed submission.
    ++generation;
    mounting = undefined;
    token = null;
    removeWidget();
    return mount();
  };
  const retryVerification = () => { void reset(); };
  const languageChanged = () => {
    if (destroyed) return;
    paint();
    // Recreate with the new language and discard any previous token/callbacks.
    if (state !== "idle") {
      ++generation;
      mounting = undefined;
      removeWidget();
      void mount();
    }
  };
  retry.addEventListener("click", retryVerification);
  document.addEventListener(I18N_CHANGE_EVENT, languageChanged);
  paint();

  return {
    mount,
    reset,
    getToken: () => token,
    getState: () => state,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      ++generation;
      token = null;
      state = "destroyed";
      mounting = undefined;
      removeWidget();
      retry.removeEventListener("click", retryVerification);
      document.removeEventListener(I18N_CHANGE_EVENT, languageChanged);
      wrapper.remove();
    },
  };
}
