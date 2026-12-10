import { bounds, type Entry } from './log';

// The driver's daily signature: "I certify these entries are true and correct" (49 CFR 395.8(f)(7)).
// FMCSA guidance (395.8 Q28) lets a non-ELD app's log be signed electronically and shown on screen at an
// inspection. Each signature stores a fingerprint of the day's entries, so a later change shows as
// "changed after signing" until the driver signs again and says why. Mirrors DriverLogCore/Signature.swift.

export type Certification = { day: string; signedAt: number; driverName: string; vehicle: string; fingerprint: string; reason: string | null };

export const CERTIFY_TEXT = 'I certify these entries are true and correct.';

/** FNV-1a, 64-bit, over UTF-8: the same number on the website and the iPhone. Not a security measure; the history is. */
export function fnv64(text: string) {
  let h = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(text)) { h ^= BigInt(b); h = (h * 0x100000001b3n) & 0xffffffffffffffffn; }
  return h.toString(16).padStart(16, '0');
}

/** The finished entries that touch `day`, oldest first. */
export function dayEntries(entries: Entry[], day: string, zone: string) {
  const [s, e] = bounds(day, zone);
  return entries.filter(x => x.end !== null && x.start < e && x.end > s).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

/** A fingerprint of what the day says: every field the log shows, in a fixed format. */
export function fingerprint(entries: Entry[], day: string, zone: string) {
  const rows = dayEntries(entries, day, zone).map(e => [e.id, e.status, e.start, e.end, e.from, e.to, e.miles === null ? '' : Math.round(e.miles * 10), e.note, e.document ?? '', e.shipper ?? '', e.commodity ?? ''].join('\u001f'));
  return fnv64(`${day}\u001e${rows.join('\u001e')}`);
}

export type SignatureState =
  /** Nothing logged that day. */
  | { state: 'none' }
  /** Still recording: sign after clocking out. */
  | { state: 'open' }
  | { state: 'unsigned' }
  | { state: 'signed'; latest: Certification }
  /** Signed, then the day changed: sign again with a reason. */
  | { state: 'changed'; latest: Certification };

export function signatureState(certs: Certification[], entries: Entry[], active: Entry | null, day: string, zone: string): SignatureState {
  const [, e] = bounds(day, zone);
  if (active && active.start < e) return { state: 'open' };
  if (!dayEntries(entries, day, zone).length) return { state: 'none' };
  const latest = certs.filter(c => c.day === day).sort((a, b) => b.signedAt - a.signedAt)[0];
  if (!latest) return { state: 'unsigned' };
  return latest.fingerprint === fingerprint(entries, day, zone) ? { state: 'signed', latest } : { state: 'changed', latest };
}
