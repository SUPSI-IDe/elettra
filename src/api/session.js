import { isRecoveryRoute } from "../utils/recovery-token.js";
import { fetchCurrentUser, fetchAgencyById } from "./user.js";
import { revokeSession } from "./auth.js";
import { readAccessToken } from "./client.js";
import { clearSupervisionAgencyCache } from "./supervision-agencies.js";
import { getCurrentUserId, setCurrentUserId, setCurrentAgencyId, clearDataCache } from "../store.js";
import { triggerPartialLoad, SESSION_CHANGED_EVENT, SESSION_NOTICE_EVENT } from "../events.js";
import { SessionIdentity } from "../utils/session-identity.js";
import { t } from "../i18n/index.js";

const identity = new SessionIdentity();
const INFO_KEYS = ["user_email", "user_name", "user_company", "user_agency_id", "user_gtfs_agency_id", "user_agency_name", "user_role"];
let elements = null;
let sessionNotice = null;

export const getSessionUser = () => identity.get(readAccessToken());
export const getSessionRole = () => getSessionUser()?.role ?? null;
export const isAuthenticated = () => Boolean(getSessionUser());
export const getSessionNotice = () => sessionNotice;
export const clearSessionNotice = () => { sessionNotice = null; };
const changed = () => document.dispatchEvent(new CustomEvent(SESSION_CHANGED_EVENT));
const notice = key => {
  sessionNotice = key;
  document.dispatchEvent(new CustomEvent(SESSION_NOTICE_EVENT));
};

const updateUI = (user = getSessionUser(), company = localStorage.getItem("user_company") || "") => {
  if (!elements) return;
  const loggedIn = Boolean(user);
  if (elements.loginButton) elements.loginButton.hidden = loggedIn;
  if (elements.userMenu) elements.userMenu.hidden = !loggedIn;
  if (elements.userName) elements.userName.textContent = user?.full_name || user?.email || "";
  if (elements.userCompany) {
    const global = user?.agency_scope === "global";
    elements.userCompany.textContent = loggedIn ? (global ? t("session.scope.global") : company) : "";
    elements.userCompany.hidden = !loggedIn || (!global && !company);
    if (loggedIn && global) elements.userCompany.dataset.i18n = "session.scope.global";
    else delete elements.userCompany.dataset.i18n;
  }
  if (elements.separator) elements.separator.hidden = !loggedIn || (user?.agency_scope !== "global" && !company);
  if (elements.userEmail) elements.userEmail.textContent = user?.email || "";
  if (elements.roleBadge) {
    elements.roleBadge.hidden = !loggedIn;
    if (loggedIn) {
      elements.roleBadge.dataset.i18n = `session.role.${user.role}`;
      elements.roleBadge.textContent = t(`session.role.${user.role}`);
    } else {
      elements.roleBadge.textContent = "";
      delete elements.roleBadge.dataset.i18n;
    }
  }
};

const clearIdentityInfo = () => INFO_KEYS.forEach(key => localStorage.removeItem(key));

export const clearSessionState = () => {
  clearSupervisionAgencyCache();
  identity.clear();
  clearDataCache();
  clearIdentityInfo();
  localStorage.removeItem("access_token");
  localStorage.removeItem("token_type");
  localStorage.removeItem("remember_email");
  updateUI(null);
};

export const handleUnauthorizedSession = () => {
  clearSessionState();
  notice("session.expired");
  changed();
  if (!isRecoveryRoute()) triggerPartialLoad("login");
};

export const requireNewLogin = key => {
  clearSessionState();
  notice(key);
  changed();
  triggerPartialLoad("login");
};

export const loadSessionUserInfo = async ({ signal, notify = false } = {}) => {
  const token = readAccessToken();
  if (!token) return null;
  const previous = getSessionUser();
  const check = identity.begin(token);
  clearIdentityInfo();
  updateUI(null);
  const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000);
  const current = () => !signal?.aborted && identity.isCurrent(check, readAccessToken());
  try {
    const user = await fetchCurrentUser({ signal: requestSignal });
    if (!current()) return null;
    const verified = identity.accept(check, user, readAccessToken());
    if (!verified) return null;
    if (verified.role !== 'supervisor') clearSupervisionAgencyCache();
    if (getCurrentUserId() !== verified.id || previous?.role !== verified.role || previous?.company_id !== verified.company_id) clearDataCache();
    clearIdentityInfo();
    setCurrentUserId(verified.id);
    setCurrentAgencyId(verified.company_id);
    localStorage.setItem("user_email", verified.email);
    localStorage.setItem("user_name", verified.full_name);
    if (verified.company_id !== null) localStorage.setItem("user_agency_id", verified.company_id);
    updateUI(verified, "");
    if (verified.company_id) {
      const agency = await fetchAgencyById(verified.company_id, { signal: requestSignal });
      if (!current()) return null;
      const company = typeof (agency?.agency_name ?? agency?.name) === "string" ? (agency.agency_name ?? agency.name) : "";
      localStorage.setItem("user_company", company);
      localStorage.setItem("user_agency_name", company);
      localStorage.setItem("user_gtfs_agency_id", typeof agency?.gtfs_agency_id === "string" ? agency.gtfs_agency_id : "");
      updateUI(verified, company);
    }
    if (notify) changed();
    return verified;
  } catch (error) {
    if (!current()) return null;
    if (error?.status === 401) {
      handleUnauthorizedSession();
    } else {
      identity.clear();
      clearDataCache();
      clearIdentityInfo();
      updateUI(null);
      if (notify) changed();
    }
    throw error;
  }
};

export const refreshSessionUserInfo = () => loadSessionUserInfo({ notify: true });

export const resolveUserId = async () => {
  if (!getSessionUser()) await loadSessionUserInfo();
  const id = getSessionUser()?.id;
  if (!id) throw new Error("Unable to resolve current user.");
  return id;
};

export const resolveAgencyId = async () => {
  if (!getSessionUser()) await loadSessionUserInfo();
  return getSessionUser()?.company_id ?? "";
};

export const logoutSession = () => {
  // Capture/start the authorized request before erasing the local credential.
  const request = revokeSession({ signal: AbortSignal.timeout(5000) });
  clearSessionState();
  notice(null);
  changed();
  triggerPartialLoad("login");
  return request.catch(() => {
    if (!readAccessToken()) notice("session.logout_unconfirmed");
  });
};

const initializeUserMenu = () => {
  const menu = elements.userMenu;
  const toggle = menu?.querySelector(".user-menu-toggle");
  const dropdown = menu?.querySelector(".user-menu-dropdown");
  if (!toggle || !dropdown) return;
  const close = () => { dropdown.hidden = true; toggle.setAttribute("aria-expanded", "false"); };
  toggle.addEventListener("click", event => {
    event.stopPropagation();
    const expanded = toggle.getAttribute("aria-expanded") === "true";
    toggle.setAttribute("aria-expanded", String(!expanded));
    dropdown.hidden = expanded;
  });
  document.addEventListener("click", event => { if (!menu.contains(event.target)) close(); });
  dropdown.addEventListener("click", event => {
    const action = event.target.closest("button[data-action]")?.dataset.action;
    if (action === "logout") { close(); void logoutSession(); }
    if (action === "account-settings") { close(); triggerPartialLoad("settings"); }
  });
};

export const initializeSession = async loginButton => {
  const menu = document.querySelector(".user-section .user-menu");
  elements = { loginButton, userMenu: menu,
    userName: menu?.querySelector('[data-role="user-name"]'), userCompany: menu?.querySelector('[data-role="user-company"]'),
    separator: menu?.querySelector(".user-separator"), userEmail: menu?.querySelector('[data-role="user-email"]'),
    roleBadge: menu?.querySelector('[data-role="session-role"]'),
  };
  updateUI(null);
  loginButton?.addEventListener("click", () => triggerPartialLoad("login"));
  initializeUserMenu();
  window.addEventListener("storage", async event => {
    if (event.key !== "access_token" && event.key !== null) return;
    identity.clear();
    clearDataCache();
    clearIdentityInfo();
    updateUI(null);
    changed();
    if (!readAccessToken()) {
      clearSessionState();
      if (!isRecoveryRoute()) triggerPartialLoad("login");
      return;
    }
    try { await loadSessionUserInfo({ notify: true }); } catch { /* The retry page keeps a transient failure closed. */ }
  });
  if (readAccessToken()) {
    try { await loadSessionUserInfo(); } catch { /* Navigation renders the retry/login state. */ }
  }
  return isAuthenticated();
};
