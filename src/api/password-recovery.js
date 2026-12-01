import { API_ROOT } from "./client.js";

export class RecoveryApiError extends Error {
  constructor(status, code, reason, retryAfter = 0) {
    super("Password recovery request failed");
    Object.assign(this, { status, code, reason, retryAfter });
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
    : path === "request" ? response.status === 202 && payload?.status === "accepted"
      : response.status === 200 && payload?.status === "completed";
  if (!valid) throw new RecoveryApiError(502, "password_reset_unavailable");
  return payload;
};

export const recoveryAvailability = signal => call("config", null, signal);
export const requestRecovery = (body, signal) => call("request", body, signal);
export const confirmRecovery = (body, signal) => call("confirm", body, signal);
