import { API_ROOT, authHeaders } from "./client.js";

export class AuthApiError extends Error {
  constructor(message, { code = null, status = null, captchaRequired = null } = {}) {
    super(message);
    this.name = "AuthApiError";
    this.code = code;
    this.status = status;
    this.captchaRequired = captchaRequired;
  }
}

function responseError(payload, status, fallback) {
  const detail = payload?.detail;
  let message = fallback;
  let code = null;
  let captchaRequired = null;
  if (typeof detail === "string" && detail) message = detail;
  else if (Array.isArray(detail)) {
    if (typeof detail[0]?.msg === "string") message = detail[0].msg;
    const captchaError = detail.find(error => error?.loc?.includes?.("captcha_token"));
    if (captchaError) code = captchaError.type === "missing" ? "captcha_required" : "captcha_invalid";
  } else if (detail && typeof detail === "object") {
    if (typeof detail.message === "string" && detail.message) message = detail.message;
    if (typeof detail.code === "string") code = detail.code;
    if (typeof detail.captcha_required === "boolean") captchaRequired = detail.captcha_required;
  }
  // Keep only the public message/code, never the raw validation inputs/body.
  return new AuthApiError(message, { code, status, captchaRequired });
}

export const authenticate = async (email, password, { captcha_token, signal } = {}) => {
  if (captcha_token != null && (typeof captcha_token !== "string" || !captcha_token.trim() || captcha_token.length > 2048)) {
    throw new AuthApiError("Security verification is invalid.", { code: "captcha_invalid" });
  }
  const response = await fetch(`${API_ROOT}/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email, password, ...(captcha_token == null ? {} : { captcha_token }) }),
    signal,
  }).catch(error => {
    if (signal?.aborted || error.name === "AbortError") throw error;
    throw new AuthApiError("Login service unreachable.", { code: "login_network_error" });
  });

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    throw responseError(payload, response.status, "Unable to authenticate.");
  }

  if (response.status !== 200 || typeof payload?.access_token !== "string" ||
      !payload.access_token || /\s/.test(payload.access_token) ||
      typeof payload.token_type !== "string" || payload.token_type.toLowerCase() !== "bearer") {
    throw new AuthApiError("Invalid login response.", { code: "login_invalid_response" });
  }
  return payload;
};

export const revokeSession = async ({ signal } = {}) => {
  const headers = authHeaders();
  if (!headers.Authorization) return;
  const response = await fetch(`${API_ROOT}/auth/logout`, { method: "POST", headers, signal });
  // An expired/already revoked credential no longer grants a session.
  if (response.status === 401) return;
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw responseError(payload, response.status, "Unable to close the session.");
  return payload;
};

export const registerUser = async (
  { full_name, email, language = "en", company_id, captcha_token },
  { signal } = {},
) => {
  if (typeof captcha_token !== "string" || !captcha_token.trim()) {
    throw new AuthApiError("Security verification is required.", { code: "captcha_required" });
  }
  if (captcha_token.length > 2048) {
    throw new AuthApiError("Security verification is invalid.", { code: "captcha_invalid" });
  }
  const requestBody = {
    full_name,
    email,
    language,
    company_id,
    captcha_token,
  };
  
  const response = await fetch(`${API_ROOT}/auth/register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(requestBody),
    signal,
  });
  
  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    throw responseError(payload, response.status, "Registration failed.");
  }

  if (response.status !== 202 || payload?.status !== "accepted") {
    throw new AuthApiError("Registration unavailable.", { status: 502 });
  }
  return payload;
};

