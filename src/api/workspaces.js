import { validateWorkspaceItem, validateWorkspaceList, currentWorkspace, publishWorkspaceRemoval } from '../workspace-context.js';
import { API_ROOT, authHeaders, readAccessToken } from './client.js';

const path = API_ROOT + '/api/v1/workspaces';

export async function listWorkspaces(signal) {
  const response = await fetch(path, { headers: authHeaders(), cache: 'no-store', signal });
  if (!response.ok) throw new Error('Workspace list unavailable');
  return response.json();
}

export async function saveWorkspacePreference(id, signal) {
  const response = await fetch(path + '/preference/' + encodeURIComponent(id), {
    method: 'PUT', headers: authHeaders(), signal,
  });
  if (response.status !== 204) throw new Error('Workspace preference unavailable');
}

export async function addWorkspace(agencyId, signal) {
  const response = await fetch(path, {
    method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ agency_id: agencyId }), signal,
  });
  if (!response.ok) throw new Error('Could not add the selected company');
  const row = validateWorkspaceItem(await response.json());
  if (row.agency_id !== agencyId) throw new Error('Unexpected company');
  return row;
}

const removalReasonCodes = new Set(['last_workspace', 'has_resources', 'pending_work']);

const removalError = (payload, status) => {
  const error = new Error('Company removal unavailable');
  error.status = status;
  error.code = payload?.detail?.code;
  error.reasons = Array.isArray(payload?.detail?.reasons)
    ? payload.detail.reasons.filter(reason => removalReasonCodes.has(reason)) : [];
  return error;
};

export async function listWorkspaceRemovalEligibility(signal) {
  const response = await fetch(path + '/removal', {
    headers: authHeaders(), cache: 'no-store', signal,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw removalError(payload, response.status);
  if (!Array.isArray(payload?.workspaces)) throw new Error('Invalid removal eligibility');
  const rows = new Map();
  for (const row of payload.workspaces) {
    if (typeof row?.workspace_id !== 'string' || rows.has(row.workspace_id)
        || !Array.isArray(row.reasons) || row.reasons.some(reason => !removalReasonCodes.has(reason))
        || typeof row.removable !== 'boolean' || row.removable !== (row.reasons.length === 0)) {
      throw new Error('Invalid removal eligibility');
    }
    rows.set(row.workspace_id, { removable: row.removable, reasons: row.reasons });
  }
  return rows;
}

export async function removeWorkspace(id, signal) {
  const context = currentWorkspace();
  const response = await fetch(path + '/' + encodeURIComponent(id), {
    method: 'DELETE', headers: authHeaders(), signal,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw removalError(payload, response.status);
  const { items } = validateWorkspaceList(payload);
  if (items.some(row => row.id === id)
      || !items.some(row => row.id === payload.replacement_workspace_id)
      || !items.some(row => row.agency_id === payload.account_company_id)) {
    throw new Error('Invalid removal result');
  }
  if (context && readAccessToken() === context.token && currentWorkspace()?.owner === context.owner) {
    publishWorkspaceRemoval(context.owner, id);
  }
  return payload;
}
