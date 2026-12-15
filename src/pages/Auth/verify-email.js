import { getRecoveryToken, clearRecoveryToken } from "../../utils/recovery-token.js";
import { verificationRequest } from "../../api/email-verification.js";
import { loadPublicAgencies } from "../../api/public-agencies.js";
import { getCurrentLang, t, I18N_CHANGE_EVENT } from "../../i18n/index.js";
import { readAccessToken } from "../../api/client.js";
import { loadSessionUserInfo, requireNewLogin } from "../../api/session.js";
import { triggerPartialLoad } from "../../events.js";

import "./password-recovery.css";

const purposes = {
  "verify-email": ["email-verification", "verification.complete"],
  "accept-invitation": ["invitation", "verification.invitation"],
  "confirm-email-change": ["email-change", "verification.change"],
};

export function initializeVerification(container, slug) {
  const [path,title] = purposes[slug];
  const form = container.querySelector('[data-form="verification"]');
  const fields = form.querySelector("fieldset");
  const submit = form.querySelector("button");
  const feedback = container.querySelector('[data-role="proof-feedback"]');
  const retry = container.querySelector('[data-action="retry-proof"]');
  const heading = container.querySelector('[data-role="proof-title"]');
  const controller = new AbortController();
  const { signal } = controller;
  let token = getRecoveryToken(slug);
  let busy = false, ready = false, message = token ? "" : "recovery.invalid";
  const account = slug !== "confirm-email-change";
  fields.hidden = fields.disabled = !account;
  const paint = () => {
    heading.textContent = t(title);
    const status = busy && !ready ? "common.loading" : message;
    feedback.hidden = !status;
    feedback.textContent = status ? t(status) : "";
    retry.hidden = !message || !token || ready || busy;
    form.hidden = !ready || !token;
    form.inert = busy;
    submit.disabled = busy || !ready;
    const link = container.querySelector(".login-footer a");
    link.hidden = !account && busy;
    link.dataset.i18n = readAccessToken() ? "recovery.continue" : "recovery.sign_in";
    link.textContent = t(link.dataset.i18n);
  };
  const clear = () => {
    clearRecoveryToken(token, slug);
    token = null;
    form.reset();
  };
  const invalidLink = account ? "recovery.invalid" : "verification.change_link_invalid";
  const fail = err => {
    if (err.code === "email_verification_invalid") { clear(); message = invalidLink; }
    else if (err.status === 422) message = "verification.validation";
    else if (err.status === 429) message = "verification.limited";
    else message = "verification.unavailable";
  };
  async function load() {
    if (!token || busy || ready) return;
    busy = true; message = ""; paint();
    try {
      const identity = await verificationRequest(path + "/context", {token}, signal);
      if (signal.aborted) return;
      form.elements.email.value = identity.email;
      if (account) {
        const companyId = identity.company_id.toLowerCase();
        const agencies = await loadPublicAgencies({ signal, requiredAgencyId: companyId });
        if (signal.aborted) return;
        form.elements.full_name.value = identity.full_name;
        const company = form.elements.company_id;
        company.replaceChildren(...agencies.map(a => new Option(a.agency_name, a.id)));
        company.value = companyId;
        if (!company.value) throw new Error("First company unavailable");
        company.disabled = slug === "accept-invitation";
      }
      ready = true;
    } catch (err) { if (!signal.aborted) fail(err); }
    finally { if (!signal.aborted) { busy = false; paint(); } }
  }
  async function checkSessionAfterChange(confirmed) {
    paint();
    // A public link may be opened by a different signed-in user.
    try {
      await loadSessionUserInfo({ signal, notify: true });
    } catch {
      if (signal.aborted) return;
      if (readAccessToken()) {
        if (confirmed) triggerPartialLoad("session-unavailable");
        return;
      }
    }
    if (!signal.aborted && !readAccessToken()) {
      requireNewLogin(confirmed ? "session.email_changed" : "verification.change_sign_in");
    }
  }
  async function confirm(event) {
    event.preventDefault();
    if (!token || busy || !ready) return;
    const body = {token};
    if (account) {
      const { full_name, company_id, new_password, confirm_password } = form.elements;
      if (!full_name.value.trim()) { message = "account.display_name_required"; paint(); return; }
      if (new_password.value !== confirm_password.value) { message = "recovery.mismatch"; paint(); return; }
      Object.assign(body, {full_name: full_name.value.trim(), company_id: company_id.value,
        new_password: new_password.value, confirm_password: confirm_password.value, language: getCurrentLang()});
    }
    busy = true; message = ""; paint();
    try {
      await verificationRequest(path + "/confirm", body, signal);
      if (signal.aborted) return;
      clear(); message = account ? "verification.completed" : "session.email_changed";
      if (!account) await checkSessionAfterChange(true);
    } catch (err) {
      if (signal.aborted) return;
      if (!account && (!err.status || err.status >= 500)) {
        // The server may have committed the address change before the response was lost.
        message = "verification.change_unconfirmed";
        if (readAccessToken()) await checkSessionAfterChange(false);
      } else fail(err);
    } finally { if (!signal.aborted) { busy = false; paint(); feedback.focus(); } }
  }
  form.addEventListener("submit", confirm, {signal});
  retry.addEventListener("click", load, {signal});
  document.addEventListener(I18N_CHANGE_EVENT, paint, {signal});
  paint(); void load();
  return () => { controller.abort(); clear(); };
}
