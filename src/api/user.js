import { authHeaders, API_ROOT } from "./client";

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
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to load current user.";
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  return payload;
};

export const changePassword = async (currentPassword, newPassword) => {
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
    body: JSON.stringify({
      current_password: currentPassword,
      new_password: newPassword,
    }),
  });

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to change password.";
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  return payload;
};

export const updateCurrentUser = async (profile = {}) => {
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
    body: JSON.stringify(profile),
  });

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    const message =
      payload?.detail?.[0]?.msg ??
      payload?.detail ??
      "Unable to update profile.";
    const error = new Error(message);
    error.status = response.status;
    throw error;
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
