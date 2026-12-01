import { recoveryAvailability, requestRecovery } from "../../api/password-recovery.js";
import { createTurnstileWidget } from "../../utils/turnstile-widget.js";
import { getCurrentLang, I18N_CHANGE_EVENT, t } from "../../i18n/index.js";
import { loadingPopup } from "../../dom/loading-popup.js";
import "./password-recovery.css";

const captchaFeedback = { captcha_required: "captcha.required", captcha_invalid: "captcha.error", captcha_expired_or_duplicate: "captcha.expired", captcha_unavailable: "captcha.unavailable" };

export const initializeForgotPassword = container => {
  const form = container.querySelector('[data-form="forgot-password"]');
  const submit = form.querySelector('[type="submit"]');
  const feedback = container.querySelector('[data-role="recovery-feedback"]');
  const intro = container.querySelector('[data-role="recovery-intro"]');
  const loading = container.querySelector('[data-role="recovery-loading"]');
  const retry = container.querySelector('[data-action="retry-recovery"]');
  const controller = new AbortController();
  let active = true, pending = false, completed = false, enabled = false, captcha, message = null, until = 0, submittedEmail = "";
  const paint = () => {
    if (!active) return;
    const seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    const email = form.elements.email.value.trim();
    const address = completed ? submittedEmail : form.elements.email.validity.valid ? email : "";
    intro.textContent = t(address ? "recovery.intro_address" : "recovery.intro", { email: address });
    loading.replaceChildren(...(pending ? [loadingPopup()] : []));
    form.hidden = !enabled || completed;
    form.setAttribute("aria-busy", String(pending));
    form.querySelector('input').disabled = pending;
    submit.disabled = pending || completed || seconds > 0 || !captcha?.getToken();
    feedback.hidden = !message;
    const wait = seconds >= 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${seconds} s`;
    feedback.textContent = message ? t(seconds > 0 ? "recovery.quota_address" : message === "recovery.accepted" ? "recovery.accepted_address" : message, { email: submittedEmail, wait }) : "";
    retry.hidden = pending || enabled || completed;
  };
  const load = async () => {
    if (pending) return;
    pending = true; message = null; paint();
    try {
      enabled = (await recoveryAvailability(controller.signal))?.enabled === true;
      if (!active) return;
      if (enabled) {
        captcha = createTurnstileWidget(form.querySelector('[data-role="recovery-captcha"]'), { action: "password_reset_request", onChange: paint });
        void captcha.mount();
      } else message = "recovery.unavailable";
    } catch { if (active) message = "recovery.unavailable"; }
    finally { if (active) { pending = false; paint(); } }
  };
  const send = async event => {
    event.preventDefault();
    if (pending || completed || Date.now() < until || !captcha?.getToken()) return;
    const email = form.elements.email.value.trim();
    submittedEmail = email;
    const captcha_token = captcha.getToken();
    pending = true; message = null; paint();
    try {
      await requestRecovery({ email, captcha_token, language: getCurrentLang() }, controller.signal);
      if (!active) return;
      completed = true; until = 0; message = "recovery.accepted";
      form.reset(); captcha.destroy(); captcha = null;
    } catch (error) {
      if (!active) return;
      const retryDelay = error.retryAfter || (error.status === 429 ? 60 : 0);
      until = retryDelay > 0 ? Date.now() + retryDelay * 1000 : 0;
      message = error.status === 429 ? "recovery.retry" : captchaFeedback[error.code] ?? (error.status === 503 ? "recovery.unavailable" : "recovery.error");
      void captcha?.reset();
    } finally { if (active) { pending = false; paint(); feedback.focus(); } }
  };
  const tick = setInterval(() => { if (!completed && until) { if (until <= Date.now()) { until = 0; message = "recovery.retry"; } paint(); } }, 1000);
  const editEmail = () => {
    if (pending || completed) return;
    if (submittedEmail && form.elements.email.value.trim().toLowerCase() !== submittedEmail.toLowerCase()) { until = 0; message = null; }
    paint();
  };
  form.addEventListener("submit", send);
  form.elements.email.addEventListener("input", editEmail);
  retry.addEventListener("click", load);
  document.addEventListener(I18N_CHANGE_EVENT, paint);
  void load();
  return () => { active = false; controller.abort(); clearInterval(tick); captcha?.destroy(); loading.replaceChildren(); form.reset(); form.removeEventListener("submit", send); form.elements.email.removeEventListener("input", editEmail); retry.removeEventListener("click", load); document.removeEventListener(I18N_CHANGE_EVENT, paint); };
};
