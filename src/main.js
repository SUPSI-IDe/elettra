import { isRecoveryRoute } from "./utils/recovery-token.js";
import "./style.css";
import { installAuthRedirectHandler } from "./api/client";
import { initializeSession, handleUnauthorizedSession } from "./api/session";
import { initializeNavigation } from "./navigation";
import { initializeI18n } from "./i18n";
import { loadDeploymentVersions } from "./deployment-versions";
import { initializeUsageNotice } from "./usage-notice";
import { installChunkRecovery } from "./chunk-recovery";
import { SESSION_CHANGED_EVENT } from "./events.js";

const LEGACY_ACTIVE_YEARLY_ANALYSIS_KEY = "cache.activeYearlyAnalysis";
const loginButton = document.querySelector(".login");
const root = document;

try {
  localStorage.removeItem(LEGACY_ACTIVE_YEARLY_ANALYSIS_KEY);
} catch {
  // non-fatal
}

installAuthRedirectHandler(handleUnauthorizedSession);
installChunkRecovery();
loadDeploymentVersions();
const recoveryEntry = isRecoveryRoute();
if (recoveryEntry) {
  // Email recovery does not wait for an unrelated or stalled account lookup.
  initializeNavigation(root);
  initializeI18n();
  initializeUsageNotice(root, { showOnInitialize: false });
}
const sessionIsAuthenticated = await initializeSession(loginButton);
if (recoveryEntry) {
  document.dispatchEvent(new CustomEvent(SESSION_CHANGED_EVENT));
} else {
  initializeNavigation(root);
  initializeI18n();
  initializeUsageNotice(root, { showOnInitialize: sessionIsAuthenticated });
}
