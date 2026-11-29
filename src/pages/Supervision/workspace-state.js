import { SupervisionWorkspace } from "../../utils/supervision-workspace.js";
import { getSessionUser } from "../../api/session.js";
import { readAccessToken } from "../../api/client.js";
import { SESSION_CHANGED_EVENT } from "../../events.js";

const memory = new SupervisionWorkspace();
const scope = () => {
  const user = getSessionUser();
  return user?.role === "supervisor" ? JSON.stringify([readAccessToken(), user.id, user.role, user.company_id]) : "";
};
export const rememberWorkspace = snapshot => memory.remember(scope(), snapshot);
export const restoreWorkspace = () => memory.restore(scope());
export const clearWorkspace = () => memory.clear();
document.addEventListener(SESSION_CHANGED_EVENT, () => { memory.restore(scope()); });
