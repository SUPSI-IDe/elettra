import { currentWorkspace, isWorkspaceRequest, workspaceRequired, workspaceSignal, WORKSPACE_CHECK_EVENT } from '../workspace-context.js';
import { API_ROOT } from "../config.js";

export const readAccessToken = () =>
  localStorage.getItem("access_token") || "";

export const authHeaders = () => {
  const token = readAccessToken();
  const headers = { accept: "application/json" };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
};

let authRedirectHandlerInstalled = false;

export const shouldRedirectUnauthorizedResponse = ({
  url,
  headers,
  status,
  apiRoot = API_ROOT,
}) =>
  String(url).startsWith(apiRoot) &&
  headers instanceof Headers &&
  headers.has("Authorization") &&
  status === 401;

export const installAuthRedirectHandler = (onUnauthorized) => {
  if (authRedirectHandlerInstalled || typeof onUnauthorized !== "function") {
    return;
  }

  const nativeFetch = globalThis.fetch?.bind(globalThis);
  if (!nativeFetch) {
    return;
  }

  globalThis.fetch = async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof Request
          ? input.url
          : String(input?.url ?? "");
    const headers = new Headers(
      init?.headers ??
        (input instanceof Request ? input.headers : undefined) ??
        undefined
    );

    let options = init;
    let signal;
    if (workspaceRequired() && isWorkspaceRequest(input, API_ROOT, globalThis.location.href)) {
      const workspace = currentWorkspace();
      if (!workspace || headers.get("Authorization") !== `Bearer ${workspace.token}` ||
          workspace.token !== readAccessToken()) throw new DOMException("Workspace unavailable", "AbortError");
      const callerSignal = init?.signal ?? (input instanceof Request ? input.signal : null);
      signal = callerSignal ? AbortSignal.any([workspaceSignal(), callerSignal]) : workspaceSignal();
      signal.throwIfAborted();
      headers.set("X-Workspace-ID", workspace.active.id);
      options = { ...init, headers, signal, cache: "no-store" };
    }
    const response = await nativeFetch(input, options);
    signal?.throwIfAborted();
    if (signal && response.status === 404) {
      const payload = await response.clone().json().catch(() => null);
      signal.throwIfAborted();
      if (payload?.detail === 'Workspace not found') {
        document.dispatchEvent(new CustomEvent(WORKSPACE_CHECK_EVENT));
        throw new DOMException('Workspace unavailable', 'AbortError');
      }
    }
    if (shouldRedirectUnauthorizedResponse({
      url,
      headers,
      status: response.status,
    }) && headers.get("Authorization") === `Bearer ${readAccessToken()}`) {
      onUnauthorized();
    }

    return response;
  };

  authRedirectHandlerInstalled = true;
};

export { API_ROOT };
