import { describe, expect, it } from 'vitest';
import { classifyDay, eldWarning, logDaysIn30, shifts, shiftDate } from '../../lib/compliance';
import { toEntries, stepTime, hotel, LD_MARK, PRESTON, type Step } from '../../lib/hos';
import { planSimpleDay } from '../../lib/simple-day';
import { epoch, type Entry } from '../../lib/log';

const z = 'America/Los_Angeles';
const H = 3600000;
const later = Date.parse('2027-06-01T00:00Z');
const at = (day: string, t: string) => epoch(`${day}T${t}`, z);

function steps(day: string, list: [string, Step['act'], string][]): Step[] {
  const out: Step[] = [];
  for (const [t, act, place] of list) out.push({ id: crypto.randomUUID(), time: stepTime(day, t, z, out.at(-1)?.time), act, place, miles: null });
  return out;
}
const local = (date: string, clockIn = '07:45', clockOut = '16:00', load = 'Issaquah', unload = 'Seattle') =>
  planSimpleDay({ date, office: 'Preston', jobs: [{ load, unload }], clockIn, clockOut, lunch: 30 }, z).entries;
/** A three-day LD trip: Preston to a Spokane hotel, a day at the hotel city, then home. */
const trip = (day: string) => [
  ...toEntries(steps(day, [['06:30', 'pretrip', PRESTON], ['06:45', 'drive', PRESTON], ['11:30', 'unload', 'Spokane'], ['15:00', 'drive', 'Spokane'], ['15:30', 'posttrip', hotel('Spokane Valley')], ['15:45', 'clockout', hotel('Spokane Valley')]]), LD_MARK),
  ...toEntries(steps(shiftDate(day, 1), [['07:00', 'pretrip', hotel('Spokane Valley')], ['07:15', 'load', 'Spokane'], ['12:00', 'posttrip', hotel('Spokane Valley')], ['12:15', 'clockout', hotel('Spokane Valley')]]), LD_MARK),
  ...toEntries(steps(shiftDate(day, 2), [['06:00', 'pretrip', hotel('Spokane Valley')], ['06:15', 'drive', hotel('Spokane Valley')], ['11:00', 'posttrip', PRESTON], ['11:15', 'clockout', PRESTON]]), LD_MARK),
];

describe('local or log day', () => {
  it('a Simple day around Seattle is short-haul, with its time record', () => {
    const es = local('2026-12-01');
    const k = classifyDay(es, '2026-12-01', z, later);
    expect(k.kind).toBe('short-haul');
    expect(k.reasons).toEqual([]);
    expect(k.reported).toBe(at('2026-12-01', '07:45'));
    expect(k.released).toBe(at('2026-12-01', '16:00'));
    expect(k.onDuty).toBe(7.75 * H);
  });
  it('a day with no work is none', () => {
    expect(classifyDay(local('2026-12-01'), '2026-12-02', z, later).kind).toBe('none');
  });
  it('a job past 150 air-miles needs a log', () => {
    const k = classifyDay(local('2026-12-01', '05:00', '18:00', 'Issaquah', 'Spokane'), '2026-12-01', z, later);
    expect(k.kind).toBe('log');
    expect(k.reasons.join()).toMatch(/Spokane, WA is more than 150 air-miles from Preston/);
  });
  it('Portland is within reach; Yakima too', () => {
    expect(classifyDay(local('2026-12-01', '06:00', '19:00', 'Seattle', 'Portland'), '2026-12-01', z, later).kind).toBe('short-haul');
    expect(classifyDay(local('2026-12-01', '06:00', '17:00', 'Issaquah', 'Yakima'), '2026-12-01', z, later).kind).toBe('short-haul');
  });
  it('a 15-hour day is fine twice in 7 days, not a third time', () => {
    const es = ['2026-12-01', '2026-12-02', '2026-12-03'].flatMap(d => local(d, '05:00', '20:00'));
    // 15 hours each, with 9 hours off between: too little rest, so they run together. Space them out instead.
    expect(shifts(es, later)).toHaveLength(1);
    const spaced = ['2026-12-01', '2026-12-03', '2026-12-05'].flatMap(d => local(d, '05:00', '20:00'));
    expect(classifyDay(spaced, '2026-12-01', z, later).kind).toBe('short-haul');
    expect(classifyDay(spaced, '2026-12-03', z, later).kind).toBe('short-haul');
    const third = classifyDay(spaced, '2026-12-05', z, later);
    expect(third.kind).toBe('log');
    expect(third.reasons[0]).toMatch(/third day over 14 hours/);
    // A week later the allowance is back.
    const next = [...spaced, ...local('2026-12-12', '05:00', '20:00')];
    expect(classifyDay(next, '2026-12-12', z, later).kind).toBe('short-haul');
  });
  it('over 16 hours always needs a log', () => {
    const k = classifyDay(local('2026-12-01', '04:00', '20:30'), '2026-12-01', z, later);
    expect(k.kind).toBe('log');
    expect(k.reasons[0]).toMatch(/Released after 16h 30m/);
  });
  it('less than 10 hours off joins two days into one long shift', () => {
    const es = [...local('2026-12-01', '07:00', '17:00'), ...local('2026-12-02', '02:00', '10:00')];
    expect(classifyDay(es, '2026-12-02', z, later).kind).toBe('log');
  });
  it('finishing away from Preston needs a log', () => {
    const e: Entry = { id: 'a', status: 'Driving', start: at('2026-12-01', '08:00'), end: at('2026-12-01', '10:00'), from: PRESTON, to: 'Tacoma, WA', miles: 40, note: '', partial: false, source: 'manual' };
    const k = classifyDay([e], '2026-12-01', z, later);
    expect(k.kind).toBe('log');
    expect(k.reasons[0]).toMatch(/Ended at Tacoma, WA/);
  });
  it('an LD-tab day that comes home the same day is still short-haul', () => {
    const es = toEntries(steps('2026-12-01', [['07:00', 'pretrip', PRESTON], ['07:15', 'drive', PRESTON], ['09:00', 'unload', 'Ellensburg'], ['12:00', 'drive', 'Ellensburg'], ['14:00', 'posttrip', PRESTON], ['14:15', 'clockout', PRESTON]]), LD_MARK);
    expect(classifyDay(es, '2026-12-01', z, later).kind).toBe('short-haul');
  });
  it('every day of an overnight trip needs a log', () => {
    const es = trip('2026-12-01');
    expect(['2026-12-01', '2026-12-02', '2026-12-03'].map(d => classifyDay(es, d, z, later).kind)).toEqual(['log', 'log', 'log']);
    expect(classifyDay(es, '2026-12-01', z, later).reasons.join()).toMatch(/Hotel stop/);
  });
  it('an entry being recorded counts up to now', () => {
    const open: Entry = { id: 'b', status: 'On duty', start: at('2026-12-01', '07:00'), end: null, from: PRESTON, to: '', miles: null, note: '', partial: false, source: 'manual' };
    const k = classifyDay([open], '2026-12-01', z, at('2026-12-01', '09:00'));
    expect(k.kind).toBe('short-haul');
    expect(k.onDuty).toBe(2 * H);
  });
});

describe('8 log days in 30', () => {
  it('counts the days of each trip in a rolling 30 days', () => {
    const es = [...trip('2026-11-02'), ...trip('2026-11-20'), ...trip('2026-12-05'), ...local('2026-12-10')];
    expect(logDaysIn30(es, '2026-11-22', z, later)).toEqual(['2026-11-22', '2026-11-21', '2026-11-20', '2026-11-04', '2026-11-03', '2026-11-02']);
    // Dec 2: the window is Nov 3 to Dec 2, so Nov 2 has dropped out.
    expect(logDaysIn30(es, '2026-12-02', z, later)).toHaveLength(5);
    expect(logDaysIn30(es, '2026-12-07', z, later)).toHaveLength(6);
    expect(logDaysIn30(es, '2026-12-10', z, later)).toHaveLength(6);
  });
  it('warns from the 5th log day, and says ELD past 8', () => {
    expect(eldWarning(0)).toBeNull();
    expect(eldWarning(4)).toBeNull();
    expect(eldWarning(5)).toMatchObject({ level: 'warn', title: '5 of 8 log days used' });
    expect(eldWarning(6)!.text).toMatch(/After 2 more/);
    expect(eldWarning(8)!.text).toMatch(/The next log day/);
    expect(eldWarning(9)).toMatchObject({ level: 'over', title: 'An ELD is needed' });
  });
  it('two 3-day trips reach the warning', () => {
    const es = [...trip('2026-12-01'), ...trip('2026-12-10')];
    const n = logDaysIn30(es, '2026-12-12', z, later).length;
    expect(n).toBe(6);
    expect(eldWarning(n)?.level).toBe('warn');
    expect(eldWarning(logDaysIn30(es, '2026-12-03', z, later).length)).toBeNull();
  });
});
