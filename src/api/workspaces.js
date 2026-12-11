import { validateWorkspaceItem } from '../workspace-context.js';
import { API_ROOT, authHeaders } from './client.js';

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
