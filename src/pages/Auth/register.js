import { AuthApiError, registerUser } from "../../api/auth";
import { triggerPartialLoad } from "../../events";
import { initializeAgencyPicker } from "../../components/agency-picker.js";
import { verificationAvailability } from "../../api/email-verification.js";
import { getCurrentLang, t } from "../../i18n/index.js";
import { createTurnstileWidget } from "../../utils/turnstile-widget.js";

const CAPTCHA_ERROR_KEYS = {
  captcha_required: "captcha.required",
  captcha_invalid: "captcha.error",
  captcha_expired_or_duplicate: "captcha.expired",
  captcha_unavailable: "captcha.unavailable",
};

// Show feedback message
const showFeedback = (element, message, tone, translationKey = null) => {
  if (!element) return;
  element.textContent = message;
  element.dataset.tone = tone;
  element.hidden = false;
  if (translationKey) element.dataset.i18n = translationKey;
  else delete element.dataset.i18n;
};

// Hide feedback message
const hideFeedback = (element) => {
  if (!element) return;
  element.hidden = true;
};

// Set loading state
const setLoading = (form, isLoading, lockInputs = isLoading) => {
  const spinner = form.querySelector('[type="submit"] .spinner');
  const inputs = form.querySelectorAll("input");

  if (spinner) {
    spinner.hidden = !isLoading;
  }

  inputs.forEach((input) => {
    input.disabled = lockInputs;
  });
};

// Handle registration form submission
const handleRegister = async (form, feedback, context) => {
  const formData = new FormData(form);
  const firstName = formData.get("first_name")?.toString().trim();
  const lastName = formData.get("last_name")?.toString().trim();
  const email = formData.get("email")?.toString().trim();
  const companyId = formData.get("agency_id")?.toString().trim(); // This is the UUID

  // Validation
  if (!firstName || !lastName) {
    showFeedback(feedback, t("register.name_required"), "error", "register.name_required");
    return;
  }

  if (!email) {
    showFeedback(feedback, t("login.email"), "error", "login.email");
    return;
  }

  if (!companyId) {
    showFeedback(feedback, t("register.company_required"), "error", "register.company_required");
    return;
  }

  const captchaToken = context.captcha.getToken();
  if (!captchaToken) {
    showFeedback(feedback, t("captcha.required"), "error", "captcha.required");
    feedback?.focus();
    return;
  }

  hideFeedback(feedback);
  context.setPending(true);

  // Combine first and last name into full_name as expected by the API
  const fullName = `${firstName} ${lastName}`;

  try {
    await registerUser({
      full_name: fullName,
      email,
      language: getCurrentLang(),
      company_id: companyId,
      captcha_token: captchaToken,
    }, { signal: context.signal });

    if (!context.isActive()) return;
    context.succeed();

    showFeedback(
      feedback,
      t("verification.receipt"),
      "success",
      "verification.receipt",
    );

  } catch (error) {
    if (!context.isActive()) return;
    const translationKey = Object.hasOwn(CAPTCHA_ERROR_KEYS, error?.code)
      ? CAPTCHA_ERROR_KEYS[error.code]
      : (error instanceof AuthApiError ? null : "register.error");
    showFeedback(
      feedback,
      translationKey ? t(translationKey)
        : (error instanceof AuthApiError ? error.message : t("register.error")),
      "error",
      translationKey,
    );
    feedback?.focus();
    // Any failed submission may already have redeemed its token. Keep the
    // account fields but require a new challenge before sending another one.
    void context.captcha.reset();
  } finally {
    if (context.isActive()) context.setPending(false);
  }
};

// Initialize registration page
export const initializeRegister = (container, options = {}) => {
  const form = container.querySelector('[data-form="register"]');
  const feedback = container.querySelector('[data-role="register-feedback"]');
  const backBtn = container.querySelector('[data-action="back-to-landing"]');
  const loginLink = container.querySelector('[data-action="go-to-login"]');

  if (!form) {
    console.warn("Register form not found");
    return;
  }

  const submitButton = form.querySelector('[type="submit"]');
  const captchaHost = form.querySelector('[data-role="register-captcha"]');
  const requestController = new AbortController();
  let destroyed = false;
  let submitting = false;
  let completed = false;
  let available = false;
  let captcha;
  let agencyAutocomplete;
  const syncForm = () => {
    if (destroyed) return;
    setLoading(form, submitting, submitting || completed);
    agencyAutocomplete?.syncDisabled(submitting || completed);
    form.setAttribute("aria-busy", String(submitting));
    if (submitButton) {
      submitButton.disabled = submitting || completed || !available || !captcha?.getToken();
    }
    captchaHost.querySelectorAll("button").forEach(button => {
      button.disabled = submitting || completed;
    });
  };
  captcha = createTurnstileWidget(captchaHost, { action: "register", onChange: syncForm });
  const captchaStatus = captchaHost.querySelector('[data-role="captcha-status"]');
  if (captchaStatus) {
    captchaStatus.id = "register-captcha-status";
    submitButton?.setAttribute("aria-describedby", captchaStatus.id);
  }
  syncForm();
  void verificationAvailability(requestController.signal).then(config => {
    if (destroyed) return;
    available = config.registration_enabled;
    if (!available) throw new Error("Registration unavailable");
    syncForm();
    return captcha.mount();
  }).catch(() => {
    if (!destroyed) showFeedback(feedback, t("verification.unavailable"), "error", "verification.unavailable");
  });
  const context = {
    captcha,
    signal: requestController.signal,
    isActive: () => !destroyed,
    setPending(value) { submitting = value; syncForm(); },
    succeed() {
      completed = true;
      captcha.destroy();
      submitButton?.removeAttribute("aria-describedby");
      syncForm();
    },
  };


  // Setup agency autocomplete
  agencyAutocomplete = initializeAgencyPicker(container);

  // Handle form submission
  const handleSubmit = async (event) => {
    event.preventDefault();
    if (destroyed || submitting || completed || !available) return;
    await handleRegister(form, feedback, context);
  };

  // Navigate back to landing
  const handleBack = (event) => {
    event.preventDefault();
    triggerPartialLoad("landing");
  };

  // Navigate to login
  const handleLoginClick = (event) => {
    event.preventDefault();
    triggerPartialLoad("login");
  };

  form.addEventListener("submit", handleSubmit);

  if (backBtn) {
    backBtn.addEventListener("click", handleBack);
  }

  if (loginLink) {
    loginLink.addEventListener("click", handleLoginClick);
  }

  // Focus first name input on load
  const firstNameInput = form.querySelector("#register-first-name");
  firstNameInput?.focus();

  // Cleanup function
  return () => {
    destroyed = true;
    requestController.abort();
    captcha.destroy();
    agencyAutocomplete?.destroy();
    form.removeEventListener("submit", handleSubmit);
    if (backBtn) {
      backBtn.removeEventListener("click", handleBack);
    }
    if (loginLink) {
      loginLink.removeEventListener("click", handleLoginClick);
    }
  };
};
