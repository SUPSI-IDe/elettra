import test from 'node:test';
import assert from 'node:assert/strict';
import { supervisionPeriod, supervisionUsesDates, supervisionAllowsAllDates, displaySupervisionPeriod, europeanDateInput, parseEuropeanDate } from '../src/utils/supervision-period.js';

process.env.TZ = 'Europe/Rome';
const now = new Date('2026-12-01T12:34:56Z');
test('European date entry has an exact day.month.year format and no month-first guessing', () => {
  assert.equal(europeanDateInput('2026-04-03'), '03.04.2026');
  assert.equal(parseEuropeanDate('03.04.2026'), '2026-04-03');
  assert.equal(parseEuropeanDate('29.02.2024'), '2024-02-29');
  assert.equal(europeanDateInput(''), '');
  for (const value of ['04/03/2026', '2026-04-03', '3.4.2026', '31.04.2026', '29.02.2025', '01.01.0000', '']) {
    assert.throws(() => parseEuropeanDate(value), value);
  }
});
test('active-period summaries use DD.MM.YYYY even for English interfaces', () => {
  assert.equal(displaySupervisionPeriod('2026-11-27T23:00:00Z', '2026-11-28T23:00:00Z', 'en-US'), '28.11.2026');
  assert.equal(displaySupervisionPeriod('2026-11-27T23:00:00Z', '2026-11-29T23:00:00Z', 'en-US'), '28.11.2026 – 29.11.2026');
});
test('custom dates include the complete final day and allow a single day', () => {
  assert.deepEqual(supervisionPeriod('custom', { from: '2026-11-28', to: '2026-11-28' }, now), {
    from: '2026-11-27T23:00:00.000Z', to: '2026-11-28T23:00:00.000Z', fromDate: '2026-11-28', toDate: '2026-11-28',
  });
  const range = supervisionPeriod('custom', { from: '2026-11-28', to: '2026-11-29' }, now);
  assert.equal(range.to, '2026-11-29T23:00:00.000Z');
  assert.equal(displaySupervisionPeriod(range.from, range.to, 'en').includes('30'), false);
});
for (const [date, start, end, hours] of [
  ['2026-03-29', '2026-03-28T23:00:00.000Z', '2026-03-29T22:00:00.000Z', 23],
  ['2026-10-25', '2026-10-24T22:00:00.000Z', '2026-10-25T23:00:00.000Z', 25],
]) test(`local calendar day ${date} respects daylight saving`, () => {
  const range = supervisionPeriod('custom', { from: date, to: date }, now);
  assert.equal(range.from, start); assert.equal(range.to, end);
  assert.equal((Date.parse(end) - Date.parse(start)) / 3600000, hours);
});
test('presets use local days, include today, and stop at the current instant', () => {
  const expected = { today: '2026-11-30T23:00:00.000Z', last7: '2026-11-24T23:00:00.000Z', last30: '2026-11-01T23:00:00.000Z', month: '2026-11-30T23:00:00.000Z', year: '2025-12-31T23:00:00.000Z' };
  for (const [kind, start] of Object.entries(expected)) {
    const range = supervisionPeriod(kind, {}, now);
    assert.equal(range.from, start, kind); assert.equal(range.to, now.toISOString(), kind);
    assert.equal(range.toDate, '2026-12-01');
  }
  assert.equal(supervisionPeriod('yesterday', {}, now).from, '2026-11-29T23:00:00.000Z');
  assert.equal(supervisionPeriod('yesterday', {}, now).to, '2026-11-30T23:00:00.000Z');
  assert.equal(supervisionPeriod('custom', { from: '2026-11-30', to: '2026-12-01' }, now).to, now.toISOString());
});
test('seven calendar days across DST do not assume fixed 24-hour days', () => {
  const range = supervisionPeriod('last7', {}, new Date('2026-03-30T10:00:00Z'));
  assert.equal(range.from, '2026-03-23T23:00:00.000Z');
  assert.equal(range.fromDate, '2026-03-24'); assert.equal(range.toDate, '2026-03-30');
});
test('invalid, incomplete, reversed, future and overlong ranges are rejected', () => {
  for (const dates of [
    { from: '', to: '2026-11-28' }, { from: '2026-11-28', to: '' },
    { from: '2026-02-30', to: '2026-03-01' }, { from: '2025-02-29', to: '2025-03-01' },
    { from: '2026-11-29', to: '2026-11-28' }, { from: '2026-12-02', to: '2026-12-02' },
    { from: '2024-01-01', to: '2026-01-01' }, { from: '2026-11-28T12:30', to: '2026-11-29' },
  ]) assert.throws(() => supervisionPeriod('custom', dates, now));
  assert.throws(() => supervisionPeriod('unknown', {}, now));
  assert.doesNotThrow(() => supervisionPeriod('custom', { from: '2024-02-29', to: '2024-02-29' }, now));
});
test('all dates stays unbounded only on compatible list views', () => {
  assert.deepEqual(supervisionPeriod('all', {}, now), { from: '', to: '', fromDate: '', toDate: '' });
  for (const view of ['users', 'agencies', 'resources']) assert.equal(supervisionUsesDates(view), false);
  for (const view of ['sessions', 'runs', 'analyses']) assert.equal(supervisionAllowsAllDates(view), true);
  for (const view of ['overview', 'events']) assert.equal(supervisionAllowsAllDates(view), false);
});
test('midnight produces a valid nonempty interval without skipping the day', () => {
  const range = supervisionPeriod('today', {}, new Date('2026-11-30T23:00:00Z'));
  assert.equal(range.fromDate, '2026-12-01'); assert.equal(range.toDate, '2026-12-01');
  assert.equal(Date.parse(range.to) - Date.parse(range.from), 1);
});
