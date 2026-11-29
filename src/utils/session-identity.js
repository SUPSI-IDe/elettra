const ROLES = new Set(["admin", "analyst", "viewer", "supervisor"]);

// Normalize only a verified /auth/me response. An explicit canonical null must
// never fall back to an affiliation left in an older alias or browser cache.
export const normalizeSessionUser = user => {
  if (typeof user?.id !== "string" || !user.id.trim() || !ROLES.has(user?.role)) {
    throw new Error("Session identity is unavailable.");
  }
  const agency = Object.hasOwn(user, "company_id") ? user.company_id : user.agency_id;
  const global = user.role === "supervisor" && agency === null;
  if (!global && (typeof agency !== "string" || !agency.trim())) {
    throw new Error("Session identity is unavailable.");
  }
  return Object.freeze({
    id: user.id, role: user.role,
    email: typeof user.email === "string" ? user.email : "",
    full_name: typeof user.full_name === "string" ? user.full_name : "",
    company_id: global ? null : agency.trim(),
    agency_scope: global ? "global" : "agency",
  });
};

// Display/navigation identity is bound to a verified /auth/me response and to
// its credential. Neither persisted role strings nor JWT claims grant access.
export class SessionIdentity {
  #generation = 0;
  #identity = null;
  #token = "";

  begin(token) {
    this.#identity = null;
    this.#token = "";
    return { generation: ++this.#generation, token };
  }

  isCurrent(check, token) {
    return Boolean(check?.token && check.token === token && check.generation === this.#generation);
  }

  accept(check, user, token) {
    if (!this.isCurrent(check, token)) return null;
    this.#identity = null;
    this.#token = "";
    const verified = normalizeSessionUser(user);
    this.#token = token;
    this.#identity = verified;
    return this.#identity;
  }

  get(token) {
    return token && token === this.#token ? this.#identity : null;
  }

  clear() {
    this.#generation += 1;
    this.#identity = null;
    this.#token = "";
  }
}
