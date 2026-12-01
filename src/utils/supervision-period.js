const DAY = 86400000;
export const supervisionUsesDates = view => ['overview', 'sessions', 'events', 'runs', 'analyses'].includes(view);
export const supervisionAllowsAllDates = view => ['sessions', 'runs', 'analyses'].includes(view);
export const localDateInput = value => {
  const date = new Date(value);
  return `${date.getFullYear().toString().padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const calendarDate = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) throw new Error('Invalid calendar date.');
  const [year, month, day] = value.split('-').map(Number), date = new Date(0);
  if (year < 1) throw new Error('Invalid calendar date.');
  date.setHours(0, 0, 0, 0); date.setFullYear(year, month - 1, day);
  if (localDateInput(date) !== value) throw new Error('Invalid calendar date.');
  return date;
};
export const europeanDateInput = value => value ? localDateInput(calendarDate(value)).split('-').reverse().join('.') : '';
export const parseEuropeanDate = value => {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value?.trim() ?? '');
  if (!match) throw new Error('Use DD.MM.YYYY.');
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  calendarDate(iso);
  return iso;
};
const shiftDay = (value, days) => { const date = new Date(value); date.setDate(date.getDate() + days); return date; };

// Date fields are local, inclusive calendar days. The API keeps its existing
// UTC [from, to) contract. Calendar arithmetic preserves 23/25-hour DST days.
export const supervisionPeriod = (kind, dates = {}, clock = new Date()) => {
  const now = new Date(clock);
  if (!Number.isFinite(now.getTime())) throw new Error('Invalid clock.');
  const today = calendarDate(localDateInput(now));
  if (kind === 'all') return { from: '', to: '', fromDate: '', toDate: '' };
  let start, end = now;
  if (kind === 'today') start = today;
  else if (kind === 'yesterday') { start = shiftDay(today, -1); end = today; }
  else if (kind === 'last7' || kind === 'last30') start = shiftDay(today, kind === 'last7' ? -6 : -29);
  else if (kind === 'month') start = calendarDate(`${localDateInput(today).slice(0, 7)}-01`);
  else if (kind === 'year') start = calendarDate(`${today.getFullYear()}-01-01`);
  else if (kind === 'custom') {
    start = calendarDate(dates.from);
    const last = calendarDate(dates.to);
    if (start > last || last > today) throw new Error('Invalid calendar interval.');
    end = new Date(Math.min(shiftDay(last, 1).getTime(), now.getTime()));
  } else throw new Error('Unknown period.');
  // At the first millisecond of a day, keep the interval nonempty.
  if (start.getTime() === end.getTime()) end = new Date(end.getTime() + 1);
  if (start >= end || end - start > 366 * DAY) throw new Error('Invalid calendar interval.');
  return { from: start.toISOString(), to: end.toISOString(), fromDate: localDateInput(start), toDate: localDateInput(new Date(end.getTime() - 1)) };
};

export const displaySupervisionPeriod = (from, to) => {
  const start = europeanDateInput(localDateInput(from)), end = europeanDateInput(localDateInput(new Date(Date.parse(to) - 1)));
  return start === end ? start : `${start} – ${end}`;
};
