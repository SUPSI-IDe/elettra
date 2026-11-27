import { API_ROOT } from "./client.js";

export class AuthApiError extends Error {
  constructor(message, { code = null, status = null } = {}) {
    super(message);
    this.name = "AuthApiError";
    this.code = code;
    this.status = status;
  }
}

function responseError(payload, status, fallback) {
  const detail = payload?.detail;
  let message = fallback;
  let code = null;
  if (typeof detail === "string" && detail) message = detail;
  else if (Array.isArray(detail)) {
    if (typeof detail[0]?.msg === "string") message = detail[0].msg;
    const captchaError = detail.find(error => error?.loc?.includes?.("captcha_token"));
    if (captchaError) code = captchaError.type === "missing" ? "captcha_required" : "captcha_invalid";
  } else if (detail && typeof detail === "object") {
    if (typeof detail.message === "string" && detail.message) message = detail.message;
    if (typeof detail.code === "string") code = detail.code;
  }
  // Keep only the public message/code, never the raw validation inputs/body.
  return new AuthApiError(message, { code, status });
}

export const authenticate = async (email, password) => {
  const response = await fetch(`${API_ROOT}/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email, password }),
  });

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    throw responseError(payload, response.status, "Unable to authenticate.");
  }

  return payload;
};

export const registerUser = async (
  { full_name, email, password, company_id, captcha_token },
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
    password,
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

  return payload;
};

