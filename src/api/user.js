import { authHeaders, API_ROOT } from "./client.js";

const apiError = (payload, status, fallback) => {
  const detail = payload?.detail;
  const message = typeof detail === "string" ? detail :
    (Array.isArray(detail) ? detail[0]?.msg : detail?.message);
  const error = new Error(typeof message === "string" ? message : fallback);
  error.status = status;
  error.code = typeof detail?.code === "string" ? detail.code : null;
  return error;
};

const CURRENT_USER_PATH = `${API_ROOT}/auth/me`;
const PASSWORD_PATH = `${API_ROOT}/auth/me/password`;
const AGENCIES_PATH = `${API_ROOT}/api/v1/agency/agencies`;

export const fetchCurrentUser = async ({ signal } = {}) => {
  const headers = authHeaders();

  if (!headers.Authorization) {
    throw new Error("Missing access token.");
  }

  const response = await fetch(CURRENT_USER_PATH, {
    method: "GET",
    headers,
    signal,
  });

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    throw apiError(payload, response.status, "Unable to load current user.");
  }

  return payload;
};

export const changePassword = async (currentPassword, newPassword, { signal } = {}) => {
  const headers = {
    ...authHeaders(),
    "Content-Type": "application/json",
  };

  if (!headers.Authorization) {
    throw new Error("Missing access token.");
  }

  const response = await fetch(PASSWORD_PATH, {
    method: "PUT",
    headers,
    signal,
    body: JSON.stringify({
      current_password: currentPassword,
      new_password: newPassword,
    }),
  });

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    throw apiError(payload, response.status, "Unable to change password.");
  }

  return payload;
};

export const updateCurrentUser = async (profile = {}, { signal } = {}) => {
  const headers = {
    ...authHeaders(),
    "Content-Type": "application/json",
  };

  if (!headers.Authorization) {
    throw new Error("Missing access token.");
  }

  const response = await fetch(CURRENT_USER_PATH, {
    method: "PUT",
    headers,
    signal,
    body: JSON.stringify(profile),
  });

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    throw apiError(payload, response.status, "Unable to update profile.");
  }

  return payload;
};

export const fetchAgencyById = async (agencyId, { signal } = {}) => {
  if (!agencyId) {
    return null;
  }

  const headers = authHeaders();

  if (!headers.Authorization) {
    return null;
  }

  try {
    const response = await fetch(`${AGENCIES_PATH}/${agencyId}`, {
      method: "GET",
      headers,
      signal,
    });

    if (!response.ok) {
      return null;
    }

    const payload = await response.json().catch(() => null);
    return payload;
  } catch {
    return null;
  }
};
