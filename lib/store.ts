import { supabase } from './supabase';
import { initialLog, validateLog, type Entry, type Log, type Profile } from './log';
import type { Certification } from './signature';

// Maps the app's in-memory log to the Supabase tables and back.

type Row = {
  id: string; status: Entry['status']; start_at: string; end_at: string | null; from_place: string; to_place: string; miles: number | null;
  note: string; partial: boolean; source: Entry['source']; last_point: Entry['lastPoint'] | null; document: string | null; shipper: string | null; commodity: string | null;
};
type ProfileRow = { name: string; carrier: string; terminal: string; office: string; vehicle: string; co_driver: string; zone: string; cycle?: string };

const iso = (t: number) => new Date(t).toISOString();
function toRow(e: Entry): Row {
  return { id: e.id, status: e.status, start_at: iso(e.start), end_at: e.end === null ? null : iso(e.end), from_place: e.from, to_place: e.to, miles: e.miles, note: e.note,
    partial: e.partial, source: e.source, last_point: e.lastPoint ?? null, document: e.document ?? null, shipper: e.shipper ?? null, commodity: e.commodity ?? null };
}
function fromRow(r: Row): Entry {
  const e: Entry = { id: r.id, status: r.status, start: Date.parse(r.start_at), end: r.end_at === null ? null : Date.parse(r.end_at), from: r.from_place, to: r.to_place,
    miles: r.miles, note: r.note, partial: r.partial, source: r.source };
  if (r.last_point) e.lastPoint = r.last_point;
  if (r.document !== null) e.document = r.document;
  if (r.shipper !== null) e.shipper = r.shipper;
  if (r.commodity !== null) e.commodity = r.commodity;
  return e;
}

/** The server's log no longer matches this page's (it was changed on another device or tab). */
export class StaleLogError extends Error {}

function friendly(error: { code?: string; message: string }) {
  if (error.code === '23P01') return 'Duty periods cannot overlap. Adjust the times first.';
  if (error.code === '42501' || /JWT|not signed in|Sign in/i.test(error.message)) return 'Your sign-in expired. Sign in again; your open form is still here.';
  if (/fetch|network/i.test(error.message)) return 'Could not reach the server. Check your connection and try again. Your open entry is still here.';
  return error.message || 'Your changes were not saved.';
}

export async function loadLog(): Promise<Log> {
  const log = initialLog();
  // Every column, so the cycle setting loads once the database has it and nothing breaks before.
  const { data: profile, error: pe } = await supabase.from('profiles').select('*').maybeSingle<ProfileRow>();
  if (pe) throw new Error(friendly(pe));
  if (profile) log.profile = { name: profile.name, carrier: profile.carrier, terminal: profile.terminal, office: profile.office, vehicle: profile.vehicle, coDriver: profile.co_driver, zone: profile.zone, ...(profile.cycle === '60/7' ? { cycle: '60/7' as const } : {}) };
  // Supabase returns at most 1000 rows per request, so page through.
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('entries').select('id,status,start_at,end_at,from_place,to_place,miles,note,partial,source,last_point,document,shipper,commodity').order('start_at').range(from, from + 999).returns<Row[]>();
    if (error) throw new Error(friendly(error));
    for (const r of data) { const e = fromRow(r); if (e.end === null) log.active = e; else log.entries.push(e); }
    if (data.length < 1000) break;
  }
  return log;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Saves only what changed between two versions of the log, in one transaction. */
export async function saveLog(prev: Log, next: Log) {
  validateLog(next);
  const before = new Map([...prev.entries, ...(prev.active ? [prev.active] : [])].map(e => [e.id, e]));
  const after = [...next.entries, ...(next.active ? [next.active] : [])];
  const ids = new Set(after.map(e => e.id));
  const upserts = after.filter(e => !same(before.get(e.id), e)).map(toRow);
  const deletes = [...before.keys()].filter(id => !ids.has(id));
  const profile: Profile | null = same(prev.profile, next.profile) ? null : next.profile;
  if (!upserts.length && !deletes.length && !profile) return;
  const { error } = await supabase.rpc('save_log', { upserts, deletes, profile });
  // This page already checked for overlaps, so a clash means the saved log moved on without it.
  if (error?.code === '23P01') throw new StaleLogError('Your log changed on another device. It has been refreshed: check it, then try again.');
  if (error) throw new Error(friendly(error));
}


type CertRow = { day: string; signed_at: string; driver_name: string; vehicle: string; fingerprint: string; reason: string | null };
/** Whether an error means the signatures table isn't in the database yet (its migration hasn't been applied). */
const missingTable = (e: { code?: string; message: string }) => e.code === 'PGRST205' || e.code === '42P01' || /could not find the table|does not exist/i.test(e.message);

/** The driver's signatures, or null if this database doesn't have them yet (signing is then hidden). */
export async function loadCertifications(): Promise<Certification[] | null> {
  const { data, error } = await supabase.from('certifications').select('day,signed_at,driver_name,vehicle,fingerprint,reason').order('signed_at').returns<CertRow[]>();
  if (error) { if (missingTable(error)) return null; throw new Error(friendly(error)); }
  return data.map(r => ({ day: r.day, signedAt: Date.parse(r.signed_at), driverName: r.driver_name, vehicle: r.vehicle, fingerprint: r.fingerprint, reason: r.reason }));
}

/** Signs a day. The server sets the time and the driver; returns the saved signature. */
export async function signDay(c: Omit<Certification, 'signedAt'>): Promise<Certification> {
  const { data, error } = await supabase.from('certifications').insert({ day: c.day, driver_name: c.driverName, vehicle: c.vehicle, fingerprint: c.fingerprint, reason: c.reason }).select('day,signed_at,driver_name,vehicle,fingerprint,reason').single<CertRow>();
  if (error) throw new Error(friendly(error));
  return { day: data.day, signedAt: Date.parse(data.signed_at), driverName: data.driver_name, vehicle: data.vehicle, fingerprint: data.fingerprint, reason: data.reason };
}
