import { AGENCY_A, userId, supervisionMeta, supervisionUsers, supervisionEvents } from './supervision-fixture.js';
const now = '2026-11-29T12:00:00Z';
export const workId = n => `66666666-6666-4666-8666-${String(n).padStart(12, '0')}`;
export const savedMeta = () => {
  const meta = supervisionMeta();
  meta.coverage = { saved_work: meta.coverage.saved_work }; meta.coverage_complete_for_requested_window = true;
  return meta;
};
export const savedSummary = (kind, n = 1) => ({
  id: workId(n), kind, name: `Saved ${kind} ${n}`, owner_user_id: userId(1), agency_id: AGENCY_A, agency_name: 'Recorded agency',
  agency_context_source: n % 3 === 0 ? 'unknown' : n % 2 === 0 ? 'derived_current' : 'recorded', integrity_warnings: n % 3 === 0 ? ['unknown_agency', 'conflicting_owners'] : [],
  created_at: ['prediction', 'optimization', 'analysis'].includes(kind) ? now : null, status: 'completed', operation_id: workId(99),
  started_at: null, completed_at: null, duration_seconds: null, result_available: ['prediction', 'optimization', 'analysis'].includes(kind),
});
export const savedList = (section, params) => {
  const resourceKind = section.startsWith('resources/') ? section.slice(10) : null;
  let items = Array.from({ length: 25 }, (_, n) => savedSummary(resourceKind || (section === 'analyses' ? 'analysis' : n % 2 === 0 ? 'optimization' : 'prediction'), n + 1));
  items[4].agency_context_source = 'workspace';
  for (const field of ['kind', 'status', 'owner_user_id', 'agency_context_source']) {
    const filter = field === 'owner_user_id' ? 'user_id' : field;
    if (params.get(filter)) items = items.filter(row => row[field] === params.get(filter));
  }
  const total = items.length, skip = Number(params.get('skip') || 0), limit = Number(params.get('limit') || 20);
  items = items.slice(skip, skip + limit);
  return { items, total, skip, limit, count: items.length, has_next: skip + items.length < total, has_previous: skip > 0, meta: savedMeta() };
};
export const savedDetail = (kind, id = workId(1)) => {
  if (kind === 'users') return { ...supervisionUsers()[0], id, schema_version: 1, read_only: true, links: { events: 'https://external.invalid/forbidden' }, meta: supervisionMeta() };
  if (kind === 'events') return { ...supervisionEvents()[1], id, resource_type: 'optimization_run', resource_id: workId(1), schema_version: 1, read_only: true,
    references: [
      {kind:'optimization', id:workId(1), available:true, detail_url:`/api/v1/supervision/runs/optimization/${workId(1)}`},
      {kind:'prediction', id:workId(2), available:true, detail_url:`/api/v1/supervision/runs/prediction/${workId(2)}`},
      ...[userId(1),userId(2)].map(id=>({kind:'users',id,available:true,detail_url:`/api/v1/supervision/users/${id}`})),
    ], metadata: { run_count: 1, runs: [{ type: 'prediction_run', id: workId(2) }] }, meta: supervisionMeta() };
  const isWork = ['prediction', 'optimization', 'analysis'].includes(kind);
  return { ...savedSummary(kind), id, schema_version: 1, read_only: true,
    inputs: { name: 'Saved scenario', temperature_celsius: -12.5, occupancy_percent: 80, discount_rate: 0.03, zero_saved: 0, missing_saved: null,
      programme: { steps: [{ trip_id: workId(10), departure_time: '25:15:00' }] } },
    results: isWork ? { energy_kwh: 123.456789, selected_packs: 0, assumptions: { saved_rate: 0.03123456789 }, trip_predictions: Array.from({ length: 45 }, (_, n) => ({ sequence: n + 1, consumption_kwh: n + 0.123456789 })) } : null,
    availability: isWork ? 'available' : 'not_applicable', related_data: { saved_snapshot: { stop_name: 'Saved stop', stop_lat: 46.1, stop_lon: 8.9 } },
    references: [
      { kind: 'shifts', id: workId(3), available: true, detail_url: `/api/v1/supervision/resources/shifts/${workId(3)}` },
      { kind: 'bus-models', id: workId(4), available: false, detail_url: `/api/v1/supervision/resources/bus-models/${workId(4)}` },
      { kind: 'weather-series', id: workId(5), available: true, detail_url: null },
      { kind: 'prediction', id: workId(2), available: true, detail_url: `/api/v1/supervision/runs/prediction/${workId(2)}` },
    ], meta: savedMeta(),
  };
};
