import { confirmRecovery } from "../../api/password-recovery.js";
import { API_ROOT, readAccessToken } from "../../api/client.js";
import { clearRecoveryToken, getRecoveryToken } from "../../utils/recovery-token.js";
import { getCurrentLang, I18N_CHANGE_EVENT, t } from "../../i18n/index.js";
import { loadingPopup } from "../../dom/loading-popup.js";
import { meetsPasswordMinimumLength } from "../../utils/password-policy.js";
import "./password-recovery.css";

export const initializeResetPassword = container => {
  const form = container.querySelector('[data-form="reset-password"]');
  const feedback = container.querySelector('[data-role="reset-feedback"]');
  const loading = container.querySelector('[data-role="recovery-loading"]');
  const toggle = form.querySelector('[data-action="show-reset-password"]');
  const returnLink = container.querySelector('[data-role="reset-return"]');
  const controller = new AbortController();
  let token = getRecoveryToken(), active = true, pending = false, completed = false, visible = false, until = 0;
  let message = token ? null : "recovery.invalid";
  const paint = () => {
    if (!active) return;
    const seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    form.hidden = !token || completed;
    form.setAttribute("aria-busy", String(pending));
    form.querySelectorAll("input,button").forEach(node => { node.disabled = pending || seconds > 0; });
    feedback.hidden = !message;
    feedback.textContent = message ? t(seconds > 0 ? "recovery.quota" : message, { seconds }) : "";
    loading.replaceChildren(...(pending ? [loadingPopup()] : []));
    toggle.textContent = t(visible ? "recovery.hide_password" : "recovery.show_password");
    container.querySelector('[data-role="reset-intro"]').hidden = !token || completed;
    returnLink.dataset.i18n = completed && readAccessToken() ? "recovery.continue" : "recovery.sign_in";
    returnLink.textContent = t(returnLink.dataset.i18n);
  };
  const send = async event => {
    event.preventDefault();
    if (!active || pending || completed || !token || Date.now() < until) return;
    const password = form.elements.new_password.value, confirmation = form.elements.confirm_password.value;
    if (password !== confirmation) message = "recovery.mismatch";
    else if (new TextEncoder().encode(password).length > 72) message = "recovery.too_long";
    else if (!meetsPasswordMinimumLength(password)) message = "recovery.password_help";
    else message = null;
    if (message) { paint(); feedback.focus(); return; }
    const capturedCredential = readAccessToken();
    pending = true; paint();
    try {
      await confirmRecovery({ token, new_password: password, confirm_password: confirmation, language: getCurrentLang() }, controller.signal);
      // The server committed even if the user has since navigated away. Clear
      // only the matching proof; never erase a newly opened email's proof.
      clearRecoveryToken(token); token = null;
      if (!active) return;
      completed = true; message = "recovery.completed"; form.reset();
      // The existing global 401 handler clears only a still-current credential.
      // A different account returns 200; a newer login wins any in-flight race.
      if (capturedCredential && readAccessToken() === capturedCredential) {
        try { await fetch(`${API_ROOT}/auth/me`, { headers: { Authorization: `Bearer ${capturedCredential}` }, cache: "no-store", referrerPolicy: "no-referrer", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]) }); }
        catch { /* Temporary revalidation failures preserve the browser's login. */ }
      }
    } catch (error) {
      if (!active) return;
      if (error.code === "password_reset_invalid") { clearRecoveryToken(token); token = null; message = "recovery.invalid"; form.reset(); }
      else if (error.status === 429) { until = Date.now() + (error.retryAfter || 60) * 1000; message = "recovery.retry"; }
      else if (error.status === 422) message = error.reason === "password_mismatch" ? "recovery.mismatch" : error.reason === "password_too_long" ? "recovery.too_long" : "recovery.password_policy";
      else message = error.status === 503 ? "recovery.unavailable" : "recovery.error";
    } finally { if (active) { pending = false; paint(); feedback.focus(); } }
  };
  const reveal = () => { visible = !visible; form.querySelectorAll('input').forEach(input => { input.type = visible ? "text" : "password"; }); paint(); };
  const tick = setInterval(() => { if (until) { if (until <= Date.now()) { until = 0; message = "recovery.retry"; } paint(); } }, 1000);
  form.addEventListener("submit", send); toggle.addEventListener("click", reveal);
  document.addEventListener(I18N_CHANGE_EVENT, paint); paint();
  return () => { active = false; controller.abort(); clearInterval(tick); clearRecoveryToken(token); token = null; form.reset(); loading.replaceChildren(); form.removeEventListener("submit", send); toggle.removeEventListener("click", reveal); document.removeEventListener(I18N_CHANGE_EVENT, paint); };
};
