import "./settings.css";
import { verificationRequest } from "../../api/email-verification.js";
import { getCurrentLang } from "../../i18n/index.js";
import {
  changePassword,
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
import { t } from "../../i18n";
import { setLocalizedText } from "../../i18n/localized-text.js";
import { toggleFormDisabled, updateFeedback } from "../../ui-helpers";
import { meetsPasswordMinimumLength } from "../../utils/password-policy";

const isUnauthorizedError = (error) => error?.status === 401;

const showAccount = (section, user) => {
  section.querySelector("#settings-name").value = user.full_name;
  section.querySelector('[data-role="current-email"]').textContent = user.email;
  section.querySelector(".settings-current-email").hidden = !user.email;
  section.querySelector('[data-role="settings-scope"]').hidden = user.agency_scope !== "global";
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
  toggleFormDisabled(profileForm, true);
  toggleFormDisabled(passwordForm, true);

  try {
    currentUser = normalizeSessionUser(await fetchCurrentUser({ signal: controller.signal }));
    if (!active()) return () => controller.abort();
    showAccount(section, currentUser);
    toggleFormDisabled(profileForm, false);
    toggleFormDisabled(passwordForm, false);
  } catch (error) {
    if (!active()) return () => controller.abort();
    if (isUnauthorizedError(error)) {
      handleUnauthorizedSession();
      return null;
    }

    updateFeedback(
      profileFeedback,
      () => error?.message || t("settings.load_error"),
      "error"
    );
    return () => controller.abort();
  }

  const emailChange = section.querySelector('[data-form="email-change"]');
  const emailDialog = section.querySelector(".settings-email-notice");
  let noticeFocusTarget = emailChange.elements.email;
  const dismissEmailNotice = event => {
    event.preventDefault();
    emailDialog.close();
    noticeFocusTarget.focus();
  };
  emailDialog.addEventListener("submit", dismissEmailNotice, {signal: controller.signal});
  emailDialog.addEventListener("cancel", dismissEmailNotice, {signal: controller.signal});
  const showEmailNotice = (message, remaining, focusTarget = emailChange.elements.email) => {
    noticeFocusTarget = focusTarget;
    setLocalizedText(emailDialog.querySelector("#settings-email-notice-message"), () =>
      message() + (remaining === undefined ? "" : " " + t("verification.attempts_remaining", {count: remaining})));
    emailDialog.showModal();
  };
  emailChange.addEventListener("submit", async event => {
    event.preventDefault();
    if (!active() || emailChange.inert) return;
    const feedback = emailChange.querySelector('[data-role="email-feedback"]');
    const body = {email:emailChange.elements.email.value.trim(), current_password:emailChange.elements.current_password.value,
                  language:getCurrentLang()};
    emailChange.inert = true;
    setLocalizedText(feedback, "");
    try {
      const result = await verificationRequest("email-change/request", body, controller.signal, {authenticated:true});
      if (!active()) return;
      emailChange.reset();
      const email = body.email;
      const notice = () => t("verification.pending_change", {email});
      setLocalizedText(feedback, notice);
      if (result.remainingAttempts !== undefined) showEmailNotice(notice, result.remainingAttempts);
    } catch (error) {
      if (!active()) return;
      const addressInUse = error.status === 409 && error.code === "email_verification_address_in_use";
      if (error.code === "email_verification_reauthentication") {
        showEmailNotice(() => t("verification.reauthenticate"), error.remainingAttempts, emailChange.elements.current_password);
        return;
      }
      let message = () => t("verification.unavailable");
      if (addressInUse) message = () => t("verification.address_in_use");
      else if (error.status === 429) {
        const minutes = Math.ceil(error.retryAfter / 60);
        message = () => minutes > 0
          ? t(minutes === 1 ? "verification.retry_one_minute" : "verification.retry_minutes", {minutes})
          : t("verification.limited");
      }
      if (addressInUse || error.status === 429 || error.remainingAttempts !== undefined) {
        showEmailNotice(message, error.remainingAttempts);
      } else {
        setLocalizedText(feedback, message);
      }
    } finally { emailChange.inert = false; emailChange.elements.current_password.value = ""; }
  }, {signal: controller.signal});
  emailChange.inert = false;

  const handleProfileSubmit = async (event) => {
    event.preventDefault();
    if (!active()) return;

    const formData = new FormData(profileForm);
    const fullName = formData.get("full_name")?.toString().trim() || "";

    if (!fullName) {
      updateFeedback(profileFeedback, () => t("account.display_name_required"), "error");
      return;
    }

    updateFeedback(profileFeedback, () => t("settings.profile_saving"), "info");
    toggleFormDisabled(profileForm, true);

    try {
      const updated = await updateCurrentUser({
        full_name: fullName,
      }, { signal: controller.signal });
      if (!active()) return;
      if (updated?.email && updated.email.trim().toLowerCase() !== currentUser.email.trim().toLowerCase()) {
        requireNewLogin("session.email_changed");
        return;
      }
      currentUser = await refreshSessionUserInfo();
      if (!active() || !currentUser) return;
      showAccount(section, currentUser);

      updateFeedback(profileFeedback, () => t("settings.profile_success"), "success");
    } catch (error) {
      if (!active()) return;
      if (isUnauthorizedError(error)) {
        handleUnauthorizedSession();
        return;
      }

      updateFeedback(
        profileFeedback,
        () => error?.message || t("settings.profile_error"),
        "error"
      );
    } finally {
      if (active()) toggleFormDisabled(profileForm, false);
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
      updateFeedback(passwordFeedback, () => t("password.mismatch"), "error");
      return;
    }

    if (!meetsPasswordMinimumLength(newPassword)) {
      updateFeedback(passwordFeedback, () => t("password.too_short"), "error");
      return;
    }

    updateFeedback(passwordFeedback, () => t("settings.password_saving"), "info");
    toggleFormDisabled(passwordForm, true);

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
        () => error?.message || t("settings.password_error"),
        "error"
      );
    } finally {
      if (active()) toggleFormDisabled(passwordForm, false);
    }
  };

  profileForm.addEventListener("submit", handleProfileSubmit);
  passwordForm.addEventListener("submit", handlePasswordSubmit);

  return cleanup;
};
