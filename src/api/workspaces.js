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
