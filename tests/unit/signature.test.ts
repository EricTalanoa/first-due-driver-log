import { describe, expect, it } from 'vitest';
import { fingerprint, fnv64, signatureState, type Certification } from '../../lib/signature';
import { hosClocks } from '../../lib/hos';
import { epoch, type Entry } from '../../lib/log';

const z = 'America/Los_Angeles';
const H = 3600000;
const at = (day: string, t: string) => epoch(`${day}T${t}`, z);
const entry = (id: string, day: string, a: string, b: string, extra: Partial<Entry> = {}): Entry =>
  ({ id, status: 'On duty', start: at(day, a), end: at(day, b), from: 'Preston', to: '', miles: null, note: 'Loading', partial: false, source: 'manual', ...extra });
const D = '2026-12-01';
const day = [entry('a', D, '07:00', '09:00'), entry('b', D, '09:00', '11:00', { status: 'Driving', to: 'Seattle', miles: 30.04 })];
const cert = (fp: string, signedAt = at(D, '17:00')): Certification => ({ day: D, signedAt, driverName: 'Sam', vehicle: '12', fingerprint: fp, reason: null });

describe('fingerprint', () => {
  it('is standard FNV-1a 64 (the iPhone gets the same numbers)', () => {
    expect(fnv64('')).toBe('cbf29ce484222325');
    expect(fnv64('a')).toBe('af63dc4c8601ec8c');
    expect(fnv64('foobar')).toBe('85944171f73967e8');
    expect(fnv64('Hotel – Spokane')).toBe(fnv64('Hotel – Spokane'));
    expect(fnv64('é')).not.toBe(fnv64('e'));
  });
  it('fixes the value shared with the Swift tests', () => {
    expect(fingerprint(day, D, z)).toBe('09e579270780614b');
  });
  it('ignores order and other days, but not any field the log shows', () => {
    const fp = fingerprint(day, D, z);
    expect(fingerprint([...day].reverse(), D, z)).toBe(fp);
    expect(fingerprint([...day, entry('c', '2026-12-02', '07:00', '08:00')], D, z)).toBe(fp);
    expect(fingerprint([day[0], { ...day[1], miles: 30.0 }], D, z)).toBe(fp); // tenths only
    for (const change of [{ miles: 31 }, { to: 'Tacoma' }, { note: 'x' }, { end: at(D, '11:15') }, { document: 'BL-1' }, { status: 'On duty' as const }])
      expect(fingerprint([day[0], { ...day[1], ...change }], D, z)).not.toBe(fp);
    expect(fingerprint(day.slice(0, 1), D, z)).not.toBe(fp);
  });
});

describe('signature state', () => {
  const fp = fingerprint(day, D, z);
  it('none, unsigned, signed, changed', () => {
    expect(signatureState([], [], null, D, z)).toEqual({ state: 'none' });
    expect(signatureState([], day, null, D, z)).toEqual({ state: 'unsigned' });
    expect(signatureState([cert(fp)], day, null, D, z)).toMatchObject({ state: 'signed' });
    expect(signatureState([cert(fp)], [day[0], { ...day[1], miles: 40 }], null, D, z)).toMatchObject({ state: 'changed' });
    expect(signatureState([cert(fp)], day, null, '2026-12-02', z)).toEqual({ state: 'none' });
  });
  it('the newest signature counts', () => {
    const edited = [day[0], { ...day[1], miles: 40 }];
    const again = { ...cert(fingerprint(edited, D, z), at(D, '18:00')), reason: 'Odometer miles' };
    expect(signatureState([again, cert(fp)], edited, null, D, z)).toMatchObject({ state: 'signed', latest: { reason: 'Odometer miles' } });
    expect(signatureState([again, cert(fp)], day, null, D, z)).toMatchObject({ state: 'changed' });
  });
  it('a day still being recorded is open', () => {
    const open = { ...entry('o', D, '12:00', '13:00'), end: null };
    expect(signatureState([], day, open, D, z)).toEqual({ state: 'open' });
    expect(signatureState([], day, open, '2026-11-30', z)).toEqual({ state: 'none' });
  });
});

describe('weekly limit', () => {
  it('60 hours in 7 days, or 70 in 8', () => {
    const days = ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30'];
    const es = days.map((d, i) => entry(`w${i}`, d, '06:00', '15:00'));
    const now = at('2026-11-30', '16:00');
    expect(hosClocks(es, now).cycle / H).toBe(70 - 63);
    expect(hosClocks(es, now, '70/8').cycle / H).toBe(7);
    expect(hosClocks(es, now, '60/7').cycle / H).toBe(-3);
  });
});
