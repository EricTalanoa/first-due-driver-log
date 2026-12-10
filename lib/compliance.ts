import { dayKey, type Entry } from './log';
import { cityOf, PRESTON } from './hos';
import { offices, straightMiles } from './simple-day';

// Which days need a full log, and how many of them a driver has had lately.
//
// Short-haul (49 CFR 395.1(e)): a day needs no log, only a time record kept by the company, when the driver
// stays within 150 air-miles of the work reporting location (Preston), returns there and is released within
// 14 hours. Drivers of trucks that need no CDL may go to 16 hours on 2 days in any 7 (395.1(e)(2)); every
// First Due truck is under 26,001 lb. A day that breaks these rules needs a full record of duty status.
// Paper logs (or an app like this one, which is not an ELD) are allowed only while a log is needed on
// 8 or fewer days in any 30 (395.8(a)(1)(ii)).

const H = 3600000;
/** Federal limits used below. */
export const SHORT_HAUL = { radiusMiles: 150, hours: 14, longHours: 16, longDaysPer7: 2, logDaysPer30: 8 } as const;
/** From this many log days in the last 30, finishing a log day shows the ELD warning (about two LD trips). */
export const LOG_DAYS_WARNING = 5;
/** How close a finishing place must be to the Preston office to count as back at the office. */
const HOME_MILES = 10;

/** A stretch of work, from reporting for duty to release, with no 10-hour rest in between. */
export type Shift = { entries: Entry[]; start: number; end: number; reasons: string[] };

const isWork = (e: Entry) => e.status === 'Driving' || e.status === 'On duty';
const placeMiles = (p: string) => { const c = p ? cityOf(p) : null; return c ? straightMiles(c, offices.Preston) : null; };
const HOTEL = 'Hotel – ';

/**
 * Groups work into shifts: a new one starts after 10 or more hours off, as for the hours-of-service clocks.
 * Each shift lists why it isn't short-haul (empty when it is). `now` closes an entry being recorded.
 */
export function shifts(entries: Entry[], now: number): Shift[] {
  const work = entries.filter(isWork).map(e => ({ ...e, end: e.end ?? now })).filter(e => e.end > e.start).sort((a, b) => a.start - b.start);
  const out: Shift[] = [];
  for (const e of work) {
    const last = out[out.length - 1];
    if (last && e.start - last.end < 10 * H) { last.entries.push(e); last.end = Math.max(last.end, e.end); }
    else out.push({ entries: [e], start: e.start, end: e.end, reasons: [] });
  }
  // Off-duty stops inside a shift (a hotel night shorter than 10 hours, lunch) still say where the driver was.
  const all = [...entries].map(e => ({ ...e, end: e.end ?? now }));
  out.forEach((s, i) => {
    const inside = all.filter(e => e.start < s.end && e.end > s.start);
    const places = inside.flatMap(e => [e.from, e.to]).filter(Boolean);
    const far = places.map(p => [p, placeMiles(p)] as const).filter(([, m]) => m !== null && m > SHORT_HAUL.radiusMiles);
    if (places.some(p => p.startsWith(HOTEL))) s.reasons.push('Hotel stop: not back at Preston');
    if (far.length) s.reasons.push(`${far[0][0].replace(/^Hotel – /, '')} is more than ${SHORT_HAUL.radiusMiles} air-miles from Preston`);
    const lastWork = s.entries[s.entries.length - 1];
    const endPlace = (lastWork.to || lastWork.from).trim();
    const endMiles = endPlace === PRESTON ? 0 : placeMiles(endPlace);
    if (endMiles !== null && endMiles > HOME_MILES && !s.reasons.some(r => r.startsWith('Hotel'))) s.reasons.push(`Ended at ${endPlace}, not back at Preston`);
    const span = s.end - s.start;
    if (span > SHORT_HAUL.longHours * H) s.reasons.push(`Released after ${hours(span)} (short-haul allows ${SHORT_HAUL.hours}, or ${SHORT_HAUL.longHours} twice a week)`);
    else if (span > SHORT_HAUL.hours * H) {
      // 395.1(e)(2): up to 16 hours on 2 days in any 7 consecutive days.
      const longBefore = out.slice(0, i).filter(p => p.start > s.start - 7 * 24 * H && p.end - p.start > SHORT_HAUL.hours * H).length;
      if (longBefore >= SHORT_HAUL.longDaysPer7) s.reasons.push(`Released after ${hours(span)}: the third day over ${SHORT_HAUL.hours} hours in 7 days`);
    }
  });
  return out;
}
const hours = (ms: number) => { const m = Math.round(ms / 60000); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };

export type DayKind = {
  /** none: no work that day. short-haul: a time record is enough. log: the day needs a full log. */
  kind: 'none' | 'short-haul' | 'log';
  reasons: string[];
  /** Time record for the day: first report for duty, last release, and time on duty (driving + on duty). */
  reported: number | null; released: number | null; onDuty: number;
};

/** Days (YYYY-MM-DD in `zone`) that a shift's work touches. A shift past midnight touches both days. */
function shiftDays(s: Shift, zone: string) {
  return new Set(s.entries.flatMap(e => [dayKey(e.start, zone), dayKey(Math.max(e.start, e.end! - 1), zone)]));
}

/** Whether `day` needs a full log, why, and its time record. */
export function classifyDay(entries: Entry[], day: string, zone: string, now: number, all: Shift[] = shifts(entries, now)): DayKind {
  const touching = all.filter(s => shiftDays(s, zone).has(day));
  if (!touching.length) return { kind: 'none', reasons: [], reported: null, released: null, onDuty: 0 };
  const reasons = [...new Set(touching.flatMap(s => s.reasons))];
  const work = touching.flatMap(s => s.entries).filter(e => dayKey(e.start, zone) === day || dayKey(e.end! - 1, zone) === day);
  return {
    kind: reasons.length ? 'log' : 'short-haul', reasons,
    reported: Math.min(...touching.map(s => s.start)), released: Math.max(...touching.map(s => s.end)),
    onDuty: work.reduce((n, e) => n + (e.end! - e.start), 0),
  };
}

/** The log days among the 30 days ending on `day` (that day included), newest first. */
export function logDaysIn30(entries: Entry[], day: string, zone: string, now: number): string[] {
  const all = shifts(entries, now);
  const first = shiftDate(day, -29);
  const days = new Set<string>();
  for (const s of all) if (s.reasons.length) for (const d of shiftDays(s, zone)) if (d >= first && d <= day) days.add(d);
  return [...days].sort().reverse();
}

/** What to tell the driver after a log day ends, or null when there's nothing to say yet. */
export function eldWarning(count: number): { level: 'warn' | 'over'; title: string; text: string } | null {
  const max = SHORT_HAUL.logDaysPer30;
  if (count > max) return { level: 'over', title: 'An ELD is needed', text: `You've needed a full log on ${count} days in the last 30. After ${max}, federal rules require those logs on a registered ELD, not on paper or this app. Tell the office before your next LD trip.` };
  if (count >= LOG_DAYS_WARNING) return { level: 'warn', title: `${count} of ${max} log days used`, text: `You've needed a full log on ${count} of the last 30 days. Up to ${max} can be kept on paper or in this app. ${count === max ? 'The next log day' : `After ${max - count} more, the next log day`} in this 30-day window has to go on a registered ELD. Check with the office before taking another LD trip.` };
  return null;
}

export const shiftDate = (d: string, n: number) => new Date(Date.parse(d + 'T12:00Z') + n * 86400000).toISOString().slice(0, 10);
