import { t } from '../../i18n/index.js';
import { element, button } from './read-view.js';

// Only materialize requested portions of the saved structure. No domain
// renderer, data fetch or calculation is involved in expanding a value.
export const savedValue = (value, treeState, path = []) => {
  const label = field => {
    const key = `inspect.field.${field}`, translated = t(key);
    return translated === key ? String(field).replaceAll('_', ' ') : translated;
  };
  if (value === null) return element('span', t('inspect.null'), 'inspection-null');
  if (value === '') return element('span', t('inspect.empty_text'), 'inspection-null');
  if (typeof value !== 'object') return element('span', String(value), 'inspection-value');
  const id = JSON.stringify(path), state = treeState.get(id) ?? { open: path.length === 1, count: 20 };
  treeState.set(id, state);
  const entries = Object.entries(value), details = element('details', null, 'inspection-value-group');
  const children = element('div', null, 'inspection-children');
  const caption = Array.isArray(value) ? 'inspect.entries' : 'inspect.fields';
  details.append(element('summary', t(entries.length === 1 ? `${caption}_one` : caption, { count: entries.length })), children);
  let populated = false;
  const populate = () => {
    populated = true; children.replaceChildren();
    if (!entries.length) children.append(element('p', t('inspect.empty')));
    const list = element('dl', null, 'inspection-fields');
    for (const [field, child] of entries.slice(0, state.count)) {
      const dd = element('dd'); dd.append(savedValue(child, treeState, [...path, field]));
      list.append(element('dt', Array.isArray(value) ? String(Number(field) + 1) : label(field)), dd);
    }
    children.append(list);
    if (entries.length > state.count) children.append(button(t('inspect.more', { count: Math.min(20, entries.length - state.count) }), () => { state.count += 20; populate(); }));
  };
  details.addEventListener('toggle', () => { state.open = details.open; if (details.open && !populated) populate(); });
  details.open = state.open;
  if (state.open) populate();
  return details;
};
