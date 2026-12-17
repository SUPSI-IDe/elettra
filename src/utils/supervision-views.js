export const SUPERVISION_VIEWS = Object.freeze(['overview', 'users', 'sessions', 'events', 'agencies', 'resources', 'shifts', 'depots', 'network', 'runs', 'analyses']);
export const supervisionView = value => SUPERVISION_VIEWS.includes(value) ? value : 'overview';
