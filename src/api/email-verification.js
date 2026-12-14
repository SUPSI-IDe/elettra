import { API_ROOT, authHeaders } from "./client.js";

export async function verificationRequest(path, body, signal, { authenticated = false } = {}) {
  const response = await fetch(API_ROOT + "/auth/" + path, {
    method: body ? "POST" : "GET",
    headers: { ...(body && { "Content-Type": "application/json" }), ...(authenticated && authHeaders()) },
    body: body ? JSON.stringify(body) : undefined,
    credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => null);
  const remaining = path === "email-change/request" ? response.headers.get("X-Email-Change-Attempts-Remaining") : null;
  const remainingAttempts = /^[0-4]$/.test(remaining) ? Number(remaining) : undefined;
  if (!response.ok) {
    const error = new Error("Verification request failed");
    error.status = response.status;
    error.remainingAttempts = remainingAttempts;
    error.code = result?.detail?.code;
    const wait = Number(response.headers.get("Retry-After"));
    error.retryAfter = Number.isSafeInteger(wait) ? Math.max(0, Math.min(wait, 3600)) : 0;
    throw error;
  }
  if (remainingAttempts !== undefined && response.status === 202 && result?.status === "accepted") {
    return {...result, remainingAttempts};
  }
  if (path.endsWith("/config")) {
    if (response.status === 200 && ["registration_enabled","resend_enabled","confirmation_enabled"].every(k => typeof result?.[k] === "boolean")) return result;
  } else if (path.endsWith("/context")) {
    if (response.status === 200 && typeof result?.email === "string" && result.email.length <= 254 &&
        (path === "email-change/context" || (typeof result.full_name === "string" && typeof result.company_id === "string"))) return result;
  } else if (path.endsWith("/confirm") ? response.status === 200 && result?.status === "completed"
                                       : response.status === 202 && result?.status === "accepted") return result;
  throw new Error("Unexpected verification response");
}

export const verificationAvailability = signal => verificationRequest("email-verification/config", null, signal);
