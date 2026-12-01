export const SUPERVISION_VIEWS = Object.freeze(['overview', 'users', 'sessions', 'events', 'agencies', 'runs', 'analyses', 'resources']);
export const supervisionView = value => SUPERVISION_VIEWS.includes(value) ? value : 'overview';
