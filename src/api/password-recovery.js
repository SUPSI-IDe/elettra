import { API_ROOT } from "./client.js";

const publicCodes = new Set(["password_reset_invalid", "password_reset_validation", "password_reset_unavailable", "captcha_required", "captcha_invalid", "captcha_expired_or_duplicate", "captcha_unavailable"]);
const publicReasons = new Set(["password_mismatch", "password_policy", "password_too_long"]);

export class RecoveryApiError extends Error {
  constructor(status, code, reason, retryAfter = 0) {
    super("Password recovery request failed");
    Object.assign(this, { status, code: publicCodes.has(code) ? code : null, reason: publicReasons.has(reason) ? reason : null, retryAfter });
  }
}

const call = async (path, body, signal) => {
  const response = await fetch(`${API_ROOT}/auth/password-reset/${path}`, {
    method: body ? "POST" : "GET", cache: "no-store", referrerPolicy: "no-referrer",
    headers: { accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const retry = Number(response.headers.get("Retry-After"));
    throw new RecoveryApiError(response.status, payload?.detail?.code, payload?.detail?.reason,
      Number.isSafeInteger(retry) && retry > 0 ? Math.min(retry, 86400) : 0);
  }
  const valid = path === "config" ? response.status === 200 && typeof payload?.enabled === "boolean"
    : path === "context" ? response.status === 200 && typeof payload?.email === "string" && payload.email.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(payload.email)
    : path === "request" ? response.status === 202 && payload?.status === "accepted"
      : response.status === 200 && payload?.status === "completed";
  if (!valid) throw new RecoveryApiError(502, "password_reset_unavailable");
  return payload;
};

export const recoveryAvailability = signal => call("config", null, signal);
export const requestRecovery = (body, signal) => call("request", body, signal);
export const recoveryContext = (body, signal) => call("context", body, signal);
export const confirmRecovery = (body, signal) => call("confirm", body, signal);
