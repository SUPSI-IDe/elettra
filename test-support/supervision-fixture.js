export const AGENCY_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const AGENCY_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const userId = index => `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`;
const now = '2026-11-29T12:00:00Z';
export const supervisionMeta = () => ({
  schema_version: 1, generated_at: now, audit_enabled_at: '2026-11-27T10:00:00Z',
  activity_retained_from: '2026-11-27T10:00:00Z', security_retained_from: '2026-11-27T10:00:00Z', sessions_retained_from: '2026-11-27T10:00:00Z',
  security_counts_are_sampled: true, coverage_complete_for_requested_window: false,
  coverage: Object.fromEntries(['logins', 'submissions', 'security_rejections', 'sessions', 'saved_work'].map(source => [source, {
    available_from: source === 'saved_work' ? null : '2026-11-27T10:00:00Z', available_until: now,
    complete: source === 'saved_work', current_records_only: source === 'saved_work', sampled: source === 'security_rejections',
  }])),
});
const statuses = total => ({ total, pending: 0, running: 1, completed: total - 1, failed: 0, other: 0 });
export const supervisionOverview = () => ({
  from: '2026-10-30T12:00:00Z', to: now, active_users_last_15_minutes: 2, login_successes: 8, simulation_submissions: 3, security_rejections: 9,
  prediction_runs: statuses(5), optimization_runs: statuses(2),
  agency_distribution: [
    { agency_id: AGENCY_A, agency_name: 'Agency Alpha', current_users: 20, active_users_last_15_minutes: 2, login_successes: 8, simulation_submissions: 3, prediction_runs: 4, optimization_runs: 2 },
    { agency_id: null, agency_name: null, current_users: 0, active_users_last_15_minutes: 0, login_successes: 0, simulation_submissions: 0, prediction_runs: 1, optimization_runs: 0 },
  ],
  attribution_bases: { active_users: 'current_affiliation', logins: 'login_time_agency', saved_work: 'recorded_or_explicitly_derived_agency' }, meta: supervisionMeta(),
});
export const supervisionUsers = () => Array.from({ length: 25 }, (_, n) => ({
  id: userId(n + 1), full_name: n === 0 ? 'Alice Alpha' : n === 24 ? 'Literal %_ analyst' : `User ${n + 1}`, email: `user${n + 1}@example.invalid`, role: n === 0 ? 'supervisor' : 'analyst',
  agency_id: n < 20 ? AGENCY_A : AGENCY_B, agency_name: n < 20 ? 'Agency Alpha' : 'Agency Beta',
  created_at: '2025-01-01T12:00:00Z', last_successful_login_at: n === 1 ? null : now, last_seen_at: n === 1 ? null : now, valid_session_count: n === 0 ? 2 : 0,
}));
export const supervisionAgencies = () => Array.from({ length: 125 }, (_, n) => ({
  id: n === 0 ? AGENCY_A : n === 124 ? AGENCY_B : `22222222-2222-4222-8222-${String(n).padStart(12, '0')}`,
  name: n === 0 ? 'Agency Alpha' : n === 124 ? 'Agency Beta' : `Agency ${n + 1}`, timezone: 'Europe/Rome', current_user_count: 1,
}));
export const supervisionSessions = () => Array.from({ length: 25 }, (_, n) => ({
  id: `33333333-3333-4333-8333-${String(n + 1).padStart(12, '0')}`, user_id: userId(n % 2 + 1), user_full_name: n % 2 === 0 ? 'Alice Alpha' : 'User 2', user_email: `user${n % 2 + 1}@example.invalid`, agency_id_at_login: AGENCY_B, agency_name_at_login: 'Agency Beta at login',
  created_at: '2026-11-28T11:00:00Z', expires_at: '2026-12-01T11:00:00Z', last_seen_at: now,
  status: n % 3 === 0 ? 'valid' : n % 3 === 1 ? 'revoked' : 'expired', ended_at: n % 3 === 1 ? now : null, end_reason: n % 3 === 1 ? 'logout' : null,
}));
export const supervisionEvents = () => Array.from({ length: 25 }, (_, n) => ({
  id: `44444444-4444-4444-8444-${String(n + 1).padStart(12, '0')}`, schema_version: 1, occurred_at: now, recorded_at: now,
  category: n % 3 === 0 ? 'security' : 'activity', action: n % 3 === 0 ? 'auth.login_failed' : 'simulation.submitted', outcome: n % 3 === 0 ? 'failed' : 'succeeded',
  actor_kind: n % 3 === 0 ? 'anonymous' : 'user', actor_user_id: n % 3 === 0 ? null : userId(1), actor_role: n % 3 === 0 ? null : 'analyst', actor_agency_id: AGENCY_A, actor_agency_name: 'Actor agency Alpha',
  actor_full_name: n % 3 === 0 ? null : 'Alice Alpha', actor_email: n % 3 === 0 ? null : 'user1@example.invalid',
  owner_user_id: userId(2), owner_full_name: 'User 2', owner_email: 'user2@example.invalid', resource_name: 'Depot overnight charging', resource_agency_id: AGENCY_B, resource_agency_name: 'Work agency Beta',
  resource_type: 'optimization', resource_id: '55555555-5555-4555-8555-555555555555', session_id: null, request_id: null, operation_id: null, reason_code: null, metadata: {},
}));
export function supervisionResponse(section, params = new URLSearchParams(), override = {}) {
  if (section === 'agency-options') return { schema_version: 1, items: (override.agencies ?? supervisionAgencies()).map(({ id, name }) => ({ id, name })) };
  if (section === 'overview') return { ...supervisionOverview(),
    current_work_counts: params.has('agency_id') ? { prediction: 12, optimization: 2, analysis: 1, 'bus-models': 1,
      buses: 5, depots: 3, shifts: 9, 'auxiliary-trips': 5, 'gtfs-routes': 2 } : null, ...(params.get('from') ? { from: params.get('from'), to: params.get('to') } : {}) };
  let items = override[section] ?? ({ users: supervisionUsers, agencies: supervisionAgencies, sessions: supervisionSessions, events: supervisionEvents }[section]?.() || []);
  if (params.get('q')) items = items.filter(row => [row.full_name, row.email, row.name].filter(Boolean).join(' ').toLowerCase().includes(params.get('q').toLowerCase()));
  for (const field of ['status', 'category', 'action', 'actor_user_id']) if (params.get(field)) items = items.filter(row => row[field] === params.get(field));
  if (section === 'agencies' && params.has('user_id')) {
    const workspaces = override.workspaces ?? {};
    items = items.filter(row => workspaces[params.get('user_id')]?.includes(row.id));
  } else if (params.get('user_id')) items = items.filter(row => (section === 'events' ? row.owner_user_id : row.user_id) === params.get('user_id'));
  if (params.get('agency_id')) items = items.filter(row => (section === 'events' ? row.resource_agency_id : section === 'sessions' ? row.agency_id_at_login : row.agency_id) === params.get('agency_id'));
  const total = items.length, skip = Number(params.get('skip') || 0), limit = Number(params.get('limit') || 20);
  items = items.slice(skip, skip + limit);
  return { items, total, skip, limit, count: items.length, has_next: skip + items.length < total, has_previous: skip > 0, meta: supervisionMeta() };
}
