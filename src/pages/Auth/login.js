import { authenticate, AuthApiError } from "../../api/auth";
import { notifySessionAuthenticated, triggerPartialLoad } from "../../events";
import { setCurrentUserId, setCurrentAgencyId, clearDataCache } from "../../store";
import { fetchCurrentUser, fetchAgencyById } from "../../api/user";
import { markSessionActive } from "../../api/session";
import { t } from "../../i18n";
import { createTurnstileWidget } from "../../utils/turnstile-widget.js";

const CAPTCHA_ERROR_KEYS = {
  captcha_required: "captcha.login_required",
  captcha_invalid: "captcha.error",
  captcha_expired_or_duplicate: "captcha.expired",
  captcha_unavailable: "captcha.unavailable",
};
const normalizedEmail = value => value.trim().toLowerCase();

// Token persistence
const persistTokens = ({ access_token = "", token_type = "" } = {}) => {
  if (access_token) {
    localStorage.setItem("access_token", access_token);
  }
  if (token_type) {
    localStorage.setItem("token_type", token_type);
  }
  return { access_token, token_type };
};

// User info persistence
const persistUserInfo = ({
  email = "",
  name = "",
  company = "",
  agencyId = "",
  gtfsAgencyId = "",
  agencyName = "",
} = {}) => {
  if (email) localStorage.setItem("user_email", email);
  if (name) localStorage.setItem("user_name", name);
  if (company) localStorage.setItem("user_company", company);
  if (agencyId) localStorage.setItem("user_agency_id", agencyId);
  if (gtfsAgencyId) localStorage.setItem("user_gtfs_agency_id", gtfsAgencyId);
  if (agencyName) localStorage.setItem("user_agency_name", agencyName);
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
  const inputs = form.querySelectorAll('input');
  
  if (spinner) {
    spinner.hidden = !isLoading;
  }
  
  inputs.forEach(input => {
    input.disabled = lockInputs;
  });
};

// Fetch user details after login
const loadUserDetails = async (email, context) => {
  try {
    const user = await fetchCurrentUser({ signal: context.signal });
    if (!context.isActive()) return;
    
    let userInfo = {
      email: user?.email || email,
      name: user?.full_name || user?.name || user?.username || email?.split("@")[0] || "",
      company: "",
      agencyId: "",
      gtfsAgencyId: "",
      agencyName: "",
    };

    // Fetch company details if available
    const companyId = user?.company_id || user?.agency_id;
    if (companyId) {
      userInfo.agencyId = String(companyId);
      
      try {
        const agency = await fetchAgencyById(companyId, { signal: context.signal });
        if (!context.isActive()) return;
        if (agency) {
          const agencyName = agency?.agency_name || agency?.name || "";
          userInfo.company = agency?.name || agencyName || "";
          userInfo.agencyName = agencyName || userInfo.company || "";
          userInfo.gtfsAgencyId = String(agency?.gtfs_agency_id || "").trim();
          userInfo.agencyId = String(agency?.id || companyId || "").trim();
        }
      } catch (agencyError) {
        if (!context.isActive()) return;
        console.warn("Could not fetch agency details:", agencyError);
      }
    }

    if (!context.isActive()) return;
    if (user?.id) setCurrentUserId(user.id);
    if (companyId) setCurrentAgencyId(companyId);
    persistUserInfo(userInfo);
    return userInfo;
  } catch (error) {
    if (!context.isActive()) return;
    console.warn("Could not fetch user details:", error);
    const userInfo = { email, name: email?.split("@")[0] || "", company: "" };
    persistUserInfo(userInfo);
    return userInfo;
  }
};

// Handle login form submission
const handleLogin = async (form, feedback, context) => {
  const formData = new FormData(form);
  const email = formData.get("email")?.toString().trim();
  const password = formData.get("password")?.toString();
  const remember = formData.get("remember") === "on";

  if (!email || !password) {
    showFeedback(feedback, t("login.email_password_required"), "error", "login.email_password_required");
    return;
  }

  context.syncEmail();
  const captchaToken = context.getToken();
  if (context.requiresCaptcha() && !captchaToken) {
    showFeedback(feedback, t("captcha.login_required"), "error", "captcha.login_required");
    feedback?.focus();
    return;
  }

  hideFeedback(feedback);
  context.setPending(true);

  try {
    // Authenticate with the API
    const tokens = await authenticate(email, password, {
      captcha_token: captchaToken, signal: context.signal,
    });
    if (!context.isActive()) return;
    context.complete();
    persistTokens(tokens);
    
    // Store remember preference
    if (remember) {
      localStorage.setItem("remember_email", email);
    } else {
      localStorage.removeItem("remember_email");
    }

    // Clear any cached data from previous user to prevent data leakage
    clearDataCache();

    showFeedback(feedback, t("login.success"), "success", "login.success");

    // Load user details
    await loadUserDetails(email, context);
    if (!context.isActive()) return;
    markSessionActive();

    // Redirect to main page after short delay
    context.scheduleRedirect(() => {
      updateHeaderUI();
      
      // Start from the authenticated workspace overview.
      triggerPartialLoad("home");
      notifySessionAuthenticated();
    });

  } catch (error) {
    if (!context.isActive()) return;
    context.failed(error);
    const translationKey = Object.hasOwn(CAPTCHA_ERROR_KEYS, error?.code)
      ? CAPTCHA_ERROR_KEYS[error.code]
      : (error?.captchaRequired === true ? "captcha.login_required"
        : (error?.status === 401 || !(error instanceof AuthApiError) ? "login.error" : null));
    showFeedback(feedback, translationKey ? t(translationKey) : error.message, "error", translationKey);
    feedback?.focus();
  } finally {
    if (context.isActive()) context.setPending(false);
  }
};

// Update header UI after login
const updateHeaderUI = () => {
  const loginButton = document.querySelector('[data-action="login"]');
  const userMenu = document.querySelector('.user-menu');
  const userNameSpan = userMenu?.querySelector('[data-role="user-name"]');
  const userCompanySpan = userMenu?.querySelector('[data-role="user-company"]');
  const userSeparator = userMenu?.querySelector('.user-separator');
  const dropdownEmailSpan = userMenu?.querySelector('.dropdown-email');
  const nav = document.querySelector('nav');

  const userInfo = {
    email: localStorage.getItem("user_email") || "",
    name: localStorage.getItem("user_name") || "",
    company: localStorage.getItem("user_company") || "",
  };

  if (loginButton) {
    loginButton.hidden = true;
  }

  if (userMenu) {
    userMenu.hidden = false;
  }

  // Show nav after login
  if (nav) {
    nav.hidden = false;
  }

  if (userNameSpan) {
    userNameSpan.textContent = userInfo.name || userInfo.email || "";
  }

  const hasCompany = Boolean(userInfo.company);
  
  if (userSeparator) {
    userSeparator.hidden = !hasCompany;
  }

  if (userCompanySpan) {
    userCompanySpan.textContent = userInfo.company || "";
    userCompanySpan.hidden = !hasCompany;
  }

  if (dropdownEmailSpan) {
    dropdownEmailSpan.textContent = userInfo.email || "";
  }
};

// Toggle password visibility
const setupPasswordToggle = (form) => {
  const toggleBtn = form.querySelector('.toggle-password');
  const passwordInput = form.querySelector('#login-password');
  
  if (!toggleBtn || !passwordInput) return;

  const eyeOpen = toggleBtn.querySelector('.eye-open');
  const eyeClosed = toggleBtn.querySelector('.eye-closed');

  const toggle = () => {
    const isPassword = passwordInput.type === 'password';
    passwordInput.type = isPassword ? 'text' : 'password';
    
    if (eyeOpen) eyeOpen.hidden = !isPassword;
    if (eyeClosed) eyeClosed.hidden = isPassword;
  };
  toggleBtn.addEventListener('click', toggle);
  return () => toggleBtn.removeEventListener('click', toggle);
};

// Pre-fill remembered email
const prefillRememberedEmail = (form) => {
  const rememberedEmail = localStorage.getItem("remember_email");
  if (rememberedEmail) {
    const emailInput = form.querySelector('#login-email');
    const rememberCheckbox = form.querySelector('[name="remember"]');
    
    if (emailInput) {
      emailInput.value = rememberedEmail;
    }
    if (rememberCheckbox) {
      rememberCheckbox.checked = true;
    }
  }
};

// Initialize login page
export const initializeLogin = (container, options = {}) => {
  const form = container.querySelector('[data-form="login"]');
  const feedback = container.querySelector('[data-role="login-feedback"]');
  const backBtn = container.querySelector('[data-action="back-to-landing"]');
  const registerLink = container.querySelector('[data-action="go-to-register"]');
  const aboutLink = container.querySelector('[data-action="go-to-about"]');

  if (!form) {
    console.warn("Login form not found");
    return;
  }

  const submitButton = form.querySelector('[type="submit"]');
  const emailInput = form.querySelector('#login-email');
  const captchaHost = form.querySelector('[data-role="login-captcha"]');
  const requestController = new AbortController();
  let destroyed = false;
  let submitting = false;
  let completed = false;
  let challengedEmail = null;
  let captcha;
  let redirectTimer;
  const syncForm = () => {
    if (destroyed) return;
    setLoading(form, submitting, submitting || completed);
    form.setAttribute("aria-busy", String(submitting));
    submitButton.disabled = submitting || completed || (challengedEmail !== null && !captcha?.getToken());
    captchaHost.querySelectorAll("button").forEach(button => { button.disabled = submitting || completed; });
  };
  const clearCaptcha = () => {
    captcha?.destroy();
    captcha = undefined;
    challengedEmail = null;
    captchaHost.hidden = true;
    submitButton.removeAttribute("aria-describedby");
    syncForm();
  };
  const requireCaptcha = () => {
    challengedEmail = normalizedEmail(emailInput.value);
    if (captcha) {
      void captcha.reset();
    } else {
      captchaHost.hidden = false;
      captcha = createTurnstileWidget(captchaHost, { action: "login", onChange: syncForm });
      const status = captchaHost.querySelector('[data-role="captcha-status"]');
      status.id = "login-captcha-status";
      submitButton.setAttribute("aria-describedby", status.id);
      void captcha.mount();
    }
    syncForm();
  };
  const syncEmail = () => {
    if (destroyed || submitting || completed || challengedEmail === null) return;
    if (normalizedEmail(emailInput.value) !== challengedEmail) {
      clearCaptcha();
      hideFeedback(feedback);
    }
  };
  const context = {
    signal: requestController.signal,
    isActive: () => !destroyed,
    getToken: () => captcha?.getToken() ?? null,
    requiresCaptcha: () => challengedEmail !== null,
    syncEmail,
    setPending(value) { submitting = value; syncForm(); },
    complete() { completed = true; clearCaptcha(); },
    failed(error) {
      if (error?.captchaRequired === true || Object.hasOwn(CAPTCHA_ERROR_KEYS, error?.code)) requireCaptcha();
      else if (error?.captchaRequired === false) clearCaptcha();
      else if (captcha) void captcha.reset();
    },
    scheduleRedirect(callback) {
      redirectTimer = setTimeout(() => { if (!destroyed) callback(); }, 500);
    },
  };
  syncForm();

  // Setup password visibility toggle
  const cleanupPasswordToggle = setupPasswordToggle(form);
  
  // Pre-fill remembered email
  prefillRememberedEmail(form);

  // Handle form submission
  const handleSubmit = async (event) => {
    event.preventDefault();
    if (destroyed || submitting || completed) return;
    await handleLogin(form, feedback, context);
  };

  // Navigate back to landing
  const handleBack = (event) => {
    event.preventDefault();
    triggerPartialLoad("landing");
  };

  const handleRegisterClick = (event) => {
    event.preventDefault();
    triggerPartialLoad("register");
  };

  const handleAboutClick = (event) => {
    event.preventDefault();
    triggerPartialLoad("about");
  };

  form.addEventListener("submit", handleSubmit);
  emailInput.addEventListener("input", syncEmail);

  if (backBtn) {
    backBtn.addEventListener("click", handleBack);
  }

  if (registerLink) {
    registerLink.addEventListener("click", handleRegisterClick);
  }

  if (aboutLink) {
    aboutLink.addEventListener("click", handleAboutClick);
  }

  // Focus email input on load
  if (emailInput && !emailInput.value) {
    emailInput.focus();
  } else {
    // If email is pre-filled, focus password
    const passwordInput = form.querySelector('#login-password');
    passwordInput?.focus();
  }

  return () => {
    destroyed = true;
    clearTimeout(redirectTimer);
    requestController.abort();
    captcha?.destroy();
    cleanupPasswordToggle?.();
    emailInput.removeEventListener("input", syncEmail);
    form.removeEventListener("submit", handleSubmit);
    if (backBtn) {
      backBtn.removeEventListener("click", handleBack);
    }
    if (registerLink) {
      registerLink.removeEventListener("click", handleRegisterClick);
    }
    if (aboutLink) {
      aboutLink.removeEventListener("click", handleAboutClick);
    }
  };
};
