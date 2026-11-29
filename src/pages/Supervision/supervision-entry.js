import "./supervision-entry.css";
import { getSessionUser, loadSessionUserInfo, logoutSession } from "../../api/session.js";
import { defaultWorkspace } from "../../utils/route-access.js";
import { triggerPartialLoad } from "../../events.js";
import { t } from "../../i18n/index.js";
import { initializeDashboard } from "./dashboard.js";

export const initializeSupervisionEntry = root => {
  const name = root.querySelector('[data-role="supervisor-name"]');
  if (name) name.textContent = getSessionUser()?.full_name || getSessionUser()?.email || "";
  const button = root.querySelector('[data-action="supervisor-settings"]');
  const open = () => triggerPartialLoad("settings");
  button?.addEventListener("click", open);
  const cleanup = initializeDashboard(root);
  return () => { cleanup(); button?.removeEventListener("click", open); };
};

export const initializeSessionUnavailable = root => {
  const retry = root.querySelector('[data-action="retry-session"]');
  const logout = root.querySelector('[data-action="end-session"]');
  const feedback = root.querySelector('[data-role="session-retry-feedback"]');
  const controller = new AbortController();
  let pending = false;
  const verify = async () => {
    if (pending) return;
    pending = true;
    retry.disabled = true;
    feedback.hidden = true;
    try {
      const user = await loadSessionUserInfo({ signal: controller.signal });
      if (user && !controller.signal.aborted) triggerPartialLoad(defaultWorkspace(user.role));
    } catch {
      if (!controller.signal.aborted) {
        feedback.textContent = t("session.unavailable_description");
        feedback.dataset.i18n = "session.unavailable_description";
        feedback.hidden = false;
      }
    } finally {
      pending = false;
      retry.disabled = false;
    }
  };
  const end = () => { void logoutSession(); };
  retry?.addEventListener("click", verify);
  logout?.addEventListener("click", end);
  return () => {
    controller.abort();
    retry?.removeEventListener("click", verify);
    logout?.removeEventListener("click", end);
  };
};
