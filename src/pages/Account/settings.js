import "./settings.css";
import { verificationRequest } from "../../api/email-verification.js";
import { getCurrentLang } from "../../i18n/index.js";
import { initializeCompanySettings } from "./workspace-settings.js";
import { currentWorkspace } from "../../workspace-context.js";
import {
  changePassword,
  fetchAgencyById,
  fetchCurrentUser,
  updateCurrentUser,
} from "../../api/user";
import {
  handleUnauthorizedSession,
  refreshSessionUserInfo,
  requireNewLogin,
} from "../../api/session";
import { readAccessToken } from "../../api/client.js";
import { normalizeSessionUser } from "../../utils/session-identity.js";
import { getCurrentUserId, getCurrentAgencyId } from "../../store.js";
import { t } from "../../i18n";
import { toggleFormDisabled, updateFeedback } from "../../ui-helpers";
import { meetsPasswordMinimumLength } from "../../utils/password-policy";

const setSettingsDisabled = (form, disabled) => {
  toggleFormDisabled(form, disabled);
  const agency = form?.querySelector("#settings-agency");
  if (agency) agency.disabled = true;
};

const isUnauthorizedError = (error) => error?.status === 401;

const resolveDisplayName = (user) =>
  user?.full_name ||
  user?.name ||
  user?.username ||
  "";

const resolveAgencyName = async (user) => {
  if (user.agency_scope === "global") return "";
  const companyId = user.company_id;
  if (currentWorkspace()?.owner === user.id) return currentWorkspace().items.find(item => item.agency_id === companyId)?.agency_name ?? "";
  const cachedAgencyName =
    localStorage.getItem("user_company") ||
    localStorage.getItem("user_agency_name") ||
    "";

  if (cachedAgencyName && getCurrentUserId() === user.id && getCurrentAgencyId() === companyId && localStorage.getItem("user_agency_id") === companyId) {
    return cachedAgencyName;
  }

  if (!companyId) {
    return "";
  }

  try {
    const agency = await fetchAgencyById(companyId);
    return agency?.agency_name || agency?.name || "";
  } catch {
    return "";
  }
};

const fillForms = async (section, user) => {
  const profileForm = section.querySelector('[data-form="profile-settings"]');
  const agencyInput = profileForm?.querySelector("#settings-agency");

  if (profileForm) {
    const nameInput = profileForm.querySelector("#settings-name");
    const emailInput = profileForm.querySelector("#settings-email");

    if (nameInput) {
      nameInput.value = resolveDisplayName(user);
    }

    if (emailInput) {
      emailInput.value = user?.email || "";
    }
  }

  if (agencyInput) {
    agencyInput.closest(".form-group").hidden = user.agency_scope === "global";
    agencyInput.value = await resolveAgencyName(user);
  }
  const scope = section.querySelector('[data-role="settings-scope"]');
  if (scope) scope.hidden = user.agency_scope !== "global";
};

export const initializeSettings = async (root = document) => {
  const section = root.querySelector("section.settings-page");
  if (!section) {
    return null;
  }

  const profileForm = section.querySelector('[data-form="profile-settings"]');
  const passwordForm = section.querySelector('[data-form="password-settings"]');
  const profileFeedback = section.querySelector('[data-role="profile-feedback"]');
  const passwordFeedback = section.querySelector('[data-role="password-feedback"]');

  if (!profileForm || !passwordForm) {
    return null;
  }

  let currentUser = null;
  const controller = new AbortController();
  const token = readAccessToken();
  const active = () => !controller.signal.aborted && readAccessToken() === token && section.isConnected;
  const cleanup = () => {
    controller.abort();
    profileForm.removeEventListener("submit", handleProfileSubmit);
    passwordForm.removeEventListener("submit", handlePasswordSubmit);
  };
  setSettingsDisabled(profileForm, true);
  setSettingsDisabled(passwordForm, true);

  try {
    currentUser = normalizeSessionUser(await fetchCurrentUser({ signal: controller.signal }));
    if (!active()) return () => controller.abort();
    await fillForms(section, currentUser);
    if (active() && currentWorkspace()?.owner === currentUser.id && currentUser.role !== 'supervisor') {
      const label = section.querySelector('label[for="settings-agency"]');
      label.dataset.i18n = "workspace.primary";
      label.textContent = t("workspace.primary");
      initializeCompanySettings(section, currentUser, token, controller.signal);
    }
    if (!active()) return () => controller.abort();
    setSettingsDisabled(profileForm, false);
    setSettingsDisabled(passwordForm, false);
  } catch (error) {
    if (!active()) return () => controller.abort();
    if (isUnauthorizedError(error)) {
      handleUnauthorizedSession();
      return null;
    }

    updateFeedback(
      profileFeedback,
      error?.message || t("settings.load_error"),
      "error"
    );
    return () => controller.abort();
  }

  const emailChange = section.querySelector('[data-form="email-change"]');
  emailChange.addEventListener("submit", async event => {
    event.preventDefault();
    if (!active() || emailChange.inert) return;
    const feedback = emailChange.querySelector('[data-role="email-feedback"]');
    const body = {email:emailChange.elements.email.value.trim(), current_password:emailChange.elements.current_password.value,
                  language:getCurrentLang()};
    emailChange.inert = true;
    feedback.textContent = "";
    try {
      await verificationRequest("email-change/request", body, controller.signal, {authenticated:true});
      if (active()) { emailChange.reset(); feedback.textContent = t("verification.pending_change"); }
    } catch (error) {
      if (active()) feedback.textContent = t(error.code === "email_verification_reauthentication" ? "verification.reauthenticate" :
        error.status === 429 ? "verification.limited" : "verification.unavailable");
    } finally { emailChange.inert = false; emailChange.elements.current_password.value = ""; }
  }, {signal: controller.signal});

  const handleProfileSubmit = async (event) => {
    event.preventDefault();
    if (!active()) return;

    const formData = new FormData(profileForm);
    const fullName = formData.get("full_name")?.toString().trim() || "";
    const email = formData.get("email")?.toString().trim() || "";

    if (!fullName) {
      updateFeedback(profileFeedback, t("settings.name_required"), "error");
      return;
    }

    if (!email) {
      updateFeedback(profileFeedback, t("settings.email_required"), "error");
      return;
    }

    updateFeedback(profileFeedback, t("settings.profile_saving"), "info");
    setSettingsDisabled(profileForm, true);

    try {
      const updated = await updateCurrentUser({
        full_name: fullName,
      }, { signal: controller.signal });
      if (!active()) return;
      if ((updated?.email ?? email).trim().toLowerCase() !== currentUser.email.trim().toLowerCase()) {
        requireNewLogin("session.email_changed");
        return;
      }
      currentUser = await refreshSessionUserInfo();
      if (!active() || !currentUser) return;
      await fillForms(section, currentUser);

      updateFeedback(profileFeedback, t("settings.profile_success"), "success");
    } catch (error) {
      if (!active()) return;
      if (isUnauthorizedError(error)) {
        handleUnauthorizedSession();
        return;
      }

      updateFeedback(
        profileFeedback,
        error?.message || t("settings.profile_error"),
        "error"
      );
    } finally {
      if (active()) setSettingsDisabled(profileForm, false);
    }
  };

  const handlePasswordSubmit = async (event) => {
    event.preventDefault();
    if (!active()) return;

    const formData = new FormData(passwordForm);
    const currentPassword =
      formData.get("current_password")?.toString() || "";
    const newPassword =
      formData.get("new_password")?.toString() || "";
    const confirmPassword =
      formData.get("confirm_password")?.toString() || "";

    if (newPassword !== confirmPassword) {
      updateFeedback(passwordFeedback, t("password.mismatch"), "error");
      return;
    }

    if (!meetsPasswordMinimumLength(newPassword)) {
      updateFeedback(passwordFeedback, t("password.too_short"), "error");
      return;
    }

    updateFeedback(passwordFeedback, t("settings.password_saving"), "info");
    setSettingsDisabled(passwordForm, true);

    try {
      await changePassword(currentPassword, newPassword, { signal: controller.signal });
      if (!active()) return;
      passwordForm.reset();
      requireNewLogin("session.password_changed");
    } catch (error) {
      if (!active()) return;
      if (isUnauthorizedError(error)) {
        handleUnauthorizedSession();
        return;
      }

      updateFeedback(
        passwordFeedback,
        error?.message || t("settings.password_error"),
        "error"
      );
    } finally {
      if (active()) setSettingsDisabled(passwordForm, false);
    }
  };

  profileForm.addEventListener("submit", handleProfileSubmit);
  passwordForm.addEventListener("submit", handlePasswordSubmit);

  return cleanup;
};
