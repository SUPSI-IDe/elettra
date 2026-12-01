import { fetchSupervision } from '../../api/supervision.js';
import { I18N_CHANGE_EVENT, t } from '../../i18n/index.js';

// Registration-style autocomplete, backed only by privileged read endpoints.
export const initializeAgencyPicker = (host, { current, selection, onSelect, onDenied }) => {
  const input = host.querySelector('[data-monitor="agency-search"]');
  const dropdown = host.querySelector('[data-monitor="agency-dropdown"]');
  const list = host.querySelector('[role="listbox"]');
  const status = host.querySelector('[data-monitor="agency-status"]');
  const clear = host.querySelector('[data-monitor="clear-agency"]');
  const lifetime = new AbortController(), cache = new Map();
  let request, timer, generation = 0, expanded = false, busy = false, error = false;
  let payload = null, query = '', active = -1, options = [], suppressFocus = false;
  const valid = () => !lifetime.signal.aborted && host.isConnected && current();
  const listen = (node, event, handler) => node.addEventListener(event, handler, { signal: lifetime.signal });
  const paintActive = () => {
    [...list.children].forEach((node, index) => {
      node.classList.toggle('highlighted', index === active);
      node.setAttribute('aria-selected', String(index === active));
    });
    if (active >= 0) {
      input.setAttribute('aria-activedescendant', list.children[active].id);
      list.children[active].scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  };
  const sync = () => {
    if (!valid()) return;
    input.placeholder = t('monitor.all_agencies');
    if (!expanded) input.value = selection()?.name || '';
    clear.hidden = !input.value && !selection();
  };
  const close = (restore = true) => {
    expanded = false; dropdown.hidden = true; active = -1;
    input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant');
    clearTimeout(timer); request?.abort(); ++generation;
    busy = false; input.setAttribute('aria-busy', 'false');
    if (restore) sync();
  };
  const choose = agency => {
    if (!valid()) return;
    close(false); input.value = agency?.name || '';
    suppressFocus = true; input.focus({ preventScroll: true }); suppressFocus = false;
    onSelect(agency); sync();
  };
  const render = () => {
    if (!valid() || !expanded) return;
    dropdown.hidden = false; input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-busy', String(busy)); list.setAttribute('aria-busy', String(busy));
    list.replaceChildren(); status.replaceChildren(); active = -1;
    options = [null, ...(busy || error ? [] : payload?.items ?? [])];
    options.forEach((agency, index) => {
      const row = document.createElement('li');
      row.className = 'autocomplete-item'; row.id = `${list.id}-${index}`;
      row.setAttribute('role', 'option'); row.setAttribute('aria-selected', 'false');
      row.textContent = agency?.name || t('monitor.all_agencies');
      row.dataset.agencyOption = agency?.id || 'all';
      row.addEventListener('mousedown', event => event.preventDefault());
      row.addEventListener('click', () => choose(agency)); list.append(row);
    });
    if (busy) {
      const spinner = document.createElement('span'); spinner.className = 'monitor-agency-spinner';
      spinner.setAttribute('role', 'status'); spinner.setAttribute('aria-label', t('common.loading_data')); status.append(spinner);
    } else if (error) {
      status.append(document.createTextNode(t('monitor.agency_search_error') + ' '));
      const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'list-secondary-action';
      retry.textContent = t('monitor.retry'); retry.addEventListener('click', () => void search(query)); status.append(retry);
    } else if (!payload?.items.length) status.textContent = t('register.no_agencies');
    else if (payload.has_next) status.textContent = t('monitor.agency_search_more');
    status.hidden = !status.hasChildNodes(); paintActive(); sync();
  };
  const search = async value => {
    if (!valid() || !expanded) return;
    clearTimeout(timer); request?.abort(); const revision = ++generation;
    query = value; payload = null; error = false; busy = true; render();
    if (cache.has(value)) { payload = cache.get(value); busy = false; render(); return; }
    request = new AbortController();
    try {
      const result = await fetchSupervision('agencies', { q: value, skip: 0, limit: 20 }, { signal: request.signal });
      if (!valid() || revision !== generation || !expanded) return;
      if (cache.size >= 20) cache.delete(cache.keys().next().value);
      cache.set(value, result); payload = result;
    } catch (failure) {
      if (!valid() || revision !== generation || !expanded) return;
      if ([401, 403].includes(failure.status)) { close(); onDenied(failure); return; }
      error = true;
    } finally { if (valid() && revision === generation && expanded) { busy = false; render(); } }
  };
  const open = () => {
    if (!valid() || suppressFocus) return;
    expanded = true;
    const value = input.value === selection()?.name ? '' : input.value.trim().slice(0, 100);
    void search(value);
  };
  listen(input, 'focus', open);
  listen(input, 'click', () => { if (!expanded) open(); });
  listen(input, 'input', () => {
    if (!valid()) return;
    expanded = true; query = input.value.trim().slice(0, 100);
    request?.abort(); ++generation; clearTimeout(timer);
    payload = null; busy = true; error = false; render();
    timer = setTimeout(() => void search(query), 200);
  });
  listen(input, 'keydown', event => {
    if (!['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape') { close(); return; }
    if (!expanded) { open(); return; }
    if (event.key === 'Enter') { if (!busy && active >= 0) choose(options[active]); return; }
    if (busy || !options.length) return;
    if (event.key === 'ArrowDown') active = active < 0 ? (query && options.length > 1 ? 1 : 0) : Math.min(active + 1, options.length - 1);
    else active = active < 0 ? options.length - 1 : Math.max(active - 1, 0);
    paintActive();
  });
  listen(clear, 'click', () => choose(null));
  listen(document, 'pointerdown', event => { if (expanded && !host.contains(event.target)) close(); });
  listen(host, 'focusout', event => { if (expanded && event.relatedTarget && !host.contains(event.relatedTarget)) close(); });
  listen(document, I18N_CHANGE_EVENT, () => { sync(); if (expanded) render(); });
  sync();
  return { sync, destroy: () => { close(false); lifetime.abort(); cache.clear(); list.replaceChildren(); status.replaceChildren(); } };
};
