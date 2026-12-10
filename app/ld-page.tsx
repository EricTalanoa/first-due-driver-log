import { useState, type FormEvent } from 'react';
import { Plus, Printer, ShieldCheck, Pencil, Trash2, ClipboardList } from 'lucide-react';
import { Modal, Field } from './ui';
import { HosChart } from './hos-chart';
import { cityNames } from '../lib/simple-day';
import { bounds, dayKey, epoch, OFFICE_ADDRESS, type Entry, type Log } from '../lib/log';
import { classifyDay, logDaysIn30, shifts, SHORT_HAUL } from '../lib/compliance';
import { signatureState, CERTIFY_TEXT, type Certification, type SignatureState } from '../lib/signature';
import { activities, activityOf, nextSteps, estimateMiles, hosClocks, toEntries, toSteps, stepTime, stepAt, hhmm, PRESTON, LD_MARK, type Activity, type Step } from '../lib/hos';

type Act = Activity | 'clockout';
const H = 3600000;
const shortPlace = (p: string) => (p === PRESTON ? 'Preston office' : p);
const hm = (ms: number) => { const m = Math.max(0, Math.round(Math.abs(ms) / 60000)); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
const shiftDay = (d: string, n: number) => new Date(Date.parse(d + 'T12:00Z') + n * 86400000).toISOString().slice(0, 10);
const dayLabel = (d: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...opts }).format(Date.parse(d + 'T12:00Z'));

/** The button label for a step, which reads differently depending on what the driver is doing now. */
function stepLabel(act: Act, now: Activity | null) {
  if (act === 'clockout') return 'Clock out';
  if (act === 'pretrip') return 'Clock in';
  if (act === 'drive') return now === 'riding' ? 'Take the wheel' : 'Start driving';
  if (act === 'posttrip') return now === 'drive' || now === 'riding' ? 'Arrive · post-trip' : 'Post-trip inspection';
  if (act === 'work') return now === 'drive' ? 'Stop · other work' : 'Back to work';
  return activities[act].label;
}

/** Where the driver ended yesterday, for suggesting this morning's hotel. Older days are ignored. */
function lastPlace(entries: Entry[], before: number) {
  const prev = entries.filter(e => e.end !== null && e.end <= before && e.end > before - 24 * H).sort((a, b) => b.end! - a.end!)[0];
  return prev ? (prev.to || prev.from).trim() : '';
}

/** Shipping details for the log (49 CFR 395.8(d)): bill of lading or job number, or shipper and commodity. */
export type Shipping = { document: string; shipper: string; commodity: string };
/** The shipping details from the last LD clock-in in the past few days, so a trip's later mornings start filled in. */
function lastShipping(entries: Entry[], before: number): Shipping {
  const prev = entries.filter(e => e.start < before && e.start > before - 4 * 24 * H && e.note.includes(LD_MARK) && (e.document || e.shipper || e.commodity)).sort((a, b) => b.start - a.start)[0];
  return { document: prev?.document ?? '', shipper: prev?.shipper ?? '', commodity: prev?.commodity ?? 'Household goods' };
}

/** The suggested places, then Other with a box for any city or address. */
function PlaceInput({ value, onChange, suggestions, label }: { value: string; onChange: (p: string) => void; suggestions: string[]; label: string }) {
  const chips = [...new Set(suggestions.filter(Boolean))].slice(0, 5);
  const [other, setOther] = useState(!chips.length || (!!value && !chips.includes(value)));
  return <div className="field place-input"><span>{label}</span>
    <div className="place-options" role="group" aria-label={label}>
      {chips.map(c => <button type="button" key={c} aria-pressed={!other && value === c} onClick={() => { setOther(false); onChange(c); }}>{shortPlace(c)}</button>)}
      <button type="button" aria-pressed={other} onClick={() => { if (!other) { setOther(true); onChange(''); } }}>Other</button>
    </div>
    {other && <input list="city-list" autoComplete="off" autoFocus={chips.length > 0} placeholder="City, address or hotel" value={value} onChange={e => onChange(e.target.value)} />}
  </div>;
}

function StepDialog({ act, current, active, zone, suggestions, shipping, busy, now: shown, onClose, onSave }: { now: number; act: Act; current: Activity | null; active: Entry | null; zone: string; suggestions: string[]; shipping: Shipping; busy: boolean; onClose: () => void; onSave: (at: number, place: string, miles: number | null, ship?: Shipping) => Promise<void> }) {
  const ending = active?.status === 'Driving';
  const [time, setTime] = useState(hhmm(shown, zone));
  const [place, setPlace] = useState(ending || !active ? (active ? '' : suggestions[0] ?? '') : active.from);
  const [miles, setMiles] = useState(''), [error, setError] = useState(''), [ship, setShip] = useState(shipping);
  const estimate = ending ? estimateMiles(active!.from, place) : null;
  async function submit(e: FormEvent) {
    e.preventDefault(); setError('');
    const now = Date.now();
    try {
      const at = stepAt(time, zone, now, active?.start);
      if (!place.trim()) throw new Error('Enter where you are. The log needs the city at every change.');
      await onSave(at, place.trim(), miles === '' ? null : Number(miles), act === 'pretrip' ? { document: ship.document.trim(), shipper: ship.shipper.trim(), commodity: ship.commodity.trim() } : undefined);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); }
  }
  return <Modal title={stepLabel(act, current)} onClose={onClose}><form onSubmit={submit} className="simple-day">
    <Field label="Time"><input type="time" required value={time} onChange={e => setTime(e.target.value)} /></Field>
    <PlaceInput label={act === 'clockout' ? 'Where you finished' : act === 'pretrip' ? 'Starting from' : ending ? 'Where you stopped' : 'Where you are'} value={place} onChange={setPlace} suggestions={suggestions} />
    {ending && <Field label={`Miles for this drive${estimate !== null ? ` · estimate ${estimate.toFixed(1)}` : ''}`}><input type="number" inputMode="decimal" min="0" max="100000" step="0.1" placeholder={estimate !== null ? 'Leave blank to use the estimate' : !place ? 'Estimated once you pick where you stopped' : 'City not recognized: enter miles'} value={miles} onChange={e => setMiles(e.target.value)} /></Field>}
    {act === 'pretrip' && <fieldset className="shipping"><legend>Shipping details <small>(for the log)</small></legend>
      <Field label="Bill of lading or job number"><input maxLength={1000} autoComplete="off" value={ship.document} onChange={e => setShip({ ...ship, document: e.target.value })} /></Field>
      <div className="form-grid"><Field label="Shipper (customer)"><input maxLength={1000} autoComplete="off" value={ship.shipper} onChange={e => setShip({ ...ship, shipper: e.target.value })} /></Field><Field label="Commodity"><input maxLength={1000} autoComplete="off" value={ship.commodity} onChange={e => setShip({ ...ship, commodity: e.target.value })} /></Field></div>
      <p className="subtle">A log needs the shipping document number, or the shipper and what you're hauling.</p></fieldset>}
    {act === 'riding' && <p className="subtle">Riding in the passenger seat while your co-driver drives is logged as On duty.</p>}
    {act === 'fuel' && <p className="subtle">Fueling is On duty under DOT rules. Use Quick break for a stop where you are off work.</p>}
    {error && <p className="alert" role="alert">{error}</p>}
    <div className="modal-actions"><button className="secondary" type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
  </form></Modal>;
}

function Clocks({ entries, now, onClock, cycle }: { entries: Entry[]; now: number; onClock: boolean; cycle: '70/8' | '60/7' }) {
  const c = hosClocks(entries, now, cycle);
  const tile = (label: string, left: number, of: string, idle?: string) => <div className={left < 0 ? 'over' : left < H ? 'warn' : ''}><span>{label}</span><strong>{idle ?? (left < 0 ? `Over ${hm(left)}` : hm(left))}</strong><small>{of}</small></div>;
  return <div className="hos-clocks" aria-label="Hours of service">
    {tile('Driving left', c.drive, 'of 11 hours', c.shiftStart === null ? '11h 00m' : undefined)}
    {tile('Work window left', c.window, 'of 14 hours', c.shiftStart === null ? '14h 00m' : undefined)}
    {tile('Break due in', c.breakDue, '30 min after 8 h driving', !onClock && c.shiftStart === null ? '8h 00m' : undefined)}
    {tile('Week left', c.cycle, cycle === '60/7' ? 'of 60 hours in 7 days' : 'of 70 hours in 8 days')}
  </div>;
}

export function LdPage({ log, now, busy, loaded, certs, onSign, onStep, onEdit, onFill, onClear }: { certs: Certification[] | null; onSign: (day: string) => void; onClear: (day: string) => Promise<void>; log: Log; now: number; busy: boolean; loaded: boolean; onStep: (act: Act, at: number, place: string, miles: number | null, ship?: Shipping) => Promise<void>; onEdit: (e: Entry) => void; onFill: (day: string) => void }) {
  const zone = log.profile.zone, active = log.active;
  const today = dayKey(now, zone), [t0] = bounds(today, zone);
  const all = [...log.entries, ...(active ? [active] : [])];
  const current = active ? activityOf(active) : null;
  const [step, setStep] = useState<Act | null>(null), [inspect, setInspect] = useState(false), [clearing, setClearing] = useState(false);
  const todayCount = log.entries.filter(e => e.start >= t0).length + (active ? 1 : 0);
  const clock = (t: number) => new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(t);
  const prev = lastPlace(log.entries, active?.start ?? t0);
  const todays = all.filter(e => e.start >= t0).flatMap(e => [e.from, e.to]).filter(Boolean).reverse();
  const suggestions = !active ? [prev && prev !== PRESTON ? prev : '', PRESTON].filter(Boolean)
    : step === 'clockout' || step === 'posttrip' ? [...todays.filter(p => p.startsWith('Hotel – ')), PRESTON, ...todays] : [...todays, PRESTON];
  const steps = nextSteps(current);
  return <section className="paper ld-live">
    <div className="ld-head"><div><span className="eyebrow">LD · {dayLabel(today, { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase()}</span><h2>{active ? activities[current!].note : 'Off the clock'}</h2>
      <p className="subtle">{active ? `Since ${clock(active.start)}${active.from ? ` · ${shortPlace(active.from)}` : ''}` : 'Nothing logged yet today. Tap Clock in when you start your day.'}</p></div>
      <span className={`status-pill s${active ? ['Off duty', 'Sleeper berth', 'Driving', 'On duty'].indexOf(active.status) : 0}`}>{active?.status ?? 'Off duty'}</span></div>
    <div className="step-buttons">{steps.map((s, i) => <button key={s} className={i === 0 && current !== 'drive' && current !== 'riding' ? 'primary' : 'secondary'} disabled={!loaded || busy} onClick={() => setStep(s)}>{stepLabel(s, current)}</button>)}</div>
    {(active || all.some(e => e.start >= t0)) && <Clocks entries={all} now={now} onClock={!!active && active.status !== 'Off duty'} cycle={log.profile.cycle ?? '70/8'} />}
    <HosChart entries={all} day={today} zone={zone} now={now} onPick={e => e.id !== active?.id && onEdit(e)} />
    {certs && <SignatureBar state={signatureState(certs, log.entries, active, today, zone)} zone={zone} onSign={() => onSign(today)} />}
    <div className="ld-actions">
      <button className="secondary" disabled={!loaded} onClick={() => setInspect(true)}><ShieldCheck size={18} /> Inspection view</button>
      <button className="text-button" disabled={!loaded} onClick={() => onFill(today)}><ClipboardList size={16} /> Fill in or fix a day</button>
    </div>
    {loaded && <LogDayCount entries={all} day={today} zone={zone} now={now} />}
    <div className="ld-clear"><button className="text-button" disabled={!loaded || busy || !todayCount} onClick={() => setClearing(true)}><Trash2 size={16} /> Clear day</button></div>
    {clearing && <Modal title="Clear today's LD log?" onClose={() => !busy && setClearing(false)}><p>This deletes all {todayCount} {todayCount === 1 ? 'entry' : 'entries'} logged today{active ? `, including what you're recording now (${activities[current!].note.toLowerCase()})` : ''}. The day starts over at Off the clock. It can't be undone.</p>
      <div className="modal-actions"><button className="secondary" onClick={() => setClearing(false)}>Keep entries</button><button className="danger" disabled={busy} onClick={async () => { try { await onClear(today); setClearing(false); } catch { /* the page shows the error */ } }}>Clear day</button></div></Modal>}
    <datalist id="city-list">{cityNames.map(c => <option key={c} value={c} />)}</datalist>
    {step && <StepDialog act={step} current={current} active={active} zone={zone} suggestions={suggestions} shipping={lastShipping(log.entries, now)} busy={busy} now={now} onClose={() => !busy && setStep(null)} onSave={async (at, place, miles, ship) => { await onStep(step, at, place, miles, ship); setStep(null); }} />}
    {inspect && <InspectionView log={log} now={now} certs={certs} onClose={() => setInspect(false)} />}
  </section>;
}

const signedAt = (t: number, zone: string) => new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(t);

/** A day's signature under its chart: signed, not yet, or changed since, with the button to sign. */
export function SignatureBar({ state, zone, onSign }: { state: SignatureState; zone: string; onSign: () => void }) {
  if (state.state === 'none' || state.state === 'open') return null;
  return <div className={`signature-bar ${state.state}`} data-testid="signature-bar">
    {state.state === 'signed' ? <span><ShieldCheck size={16} /> <strong>Signed</strong> by {state.latest.driverName} · {signedAt(state.latest.signedAt, zone)}{state.latest.vehicle ? ` · Truck ${state.latest.vehicle}` : ''}</span>
      : state.state === 'changed' ? <span><strong>Changed after signing.</strong> Signed {signedAt(state.latest.signedAt, zone)}, then edited. Sign again and say what changed.</span>
      : <span><strong>Not signed yet.</strong> Sign each day once it's finished.</span>}
    {state.state !== 'signed' && <button className="secondary no-print" onClick={onSign}><Pencil size={16} /> {state.state === 'changed' ? 'Sign again' : 'Sign this day'}</button>}
  </div>;
}

/** The signature line for a day in the inspection view. */
function SignatureLine({ state, zone }: { state: SignatureState; zone: string }) {
  if (state.state === 'none') return null;
  const text = state.state === 'signed' ? `Signed electronically by ${state.latest.driverName}, ${signedAt(state.latest.signedAt, zone)}${state.latest.vehicle ? ` · Truck ${state.latest.vehicle}` : ''}${state.latest.reason ? ` · Re-signed: ${state.latest.reason}` : ''}`
    : state.state === 'changed' ? `Changed after the driver signed it (${signedAt(state.latest.signedAt, zone)}); not signed again yet`
    : state.state === 'open' ? 'In progress' : 'Not signed';
  return <p className={`signature-line ${state.state}`}>{text}</p>;
}

/** How many of the last 30 days needed a full log, against the 8 allowed without an ELD. */
export function LogDayCount({ entries, day, zone, now }: { entries: Entry[]; day: string; zone: string; now: number }) {
  const n = logDaysIn30(entries, day, zone, now).length, max = SHORT_HAUL.logDaysPer30;
  return <p className={`log-day-count${n > max ? ' over' : n >= 5 ? ' warn' : ''}`} data-testid="log-day-count">
    <strong>{n} of {max}</strong> log days used in the last 30. {n > max ? 'Log days past 8 need a registered ELD.' : 'Local days within 150 air-miles that end back at Preston don\'t count.'}
  </p>;
}

/** Today and the previous 7 days, the way an officer asks to see them, with the header details. */
export function InspectionView({ log, now, certs, onClose }: { log: Log; now: number; certs: Certification[] | null; onClose: () => void }) {
  const zone = log.profile.zone, p = log.profile;
  const all = [...log.entries, ...(log.active ? [log.active] : [])];
  const today = dayKey(now, zone);
  const days = Array.from({ length: 8 }, (_, i) => shiftDay(today, -i));
  const cycle = p.cycle ?? '70/8', c = hosClocks(all, now, cycle), sh = shifts(all, now), logDays = logDaysIn30(all, today, zone, now).length;
  const clock = (t: number, d: string) => new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(t) + (dayKey(t, zone) < d ? ' (day before)' : dayKey(t, zone) > d ? ' (next day)' : '');
  return <Modal title="Record of duty status" onClose={onClose} wide><div className="inspection">
    <dl className="inspect-head">
      <div><dt>Driver</dt><dd>{p.name || 'Not set'}</dd></div><div><dt>Carrier</dt><dd>{p.carrier}</dd></div>
      <div><dt>Truck</dt><dd>{p.vehicle || 'Not set'}</dd></div><div><dt>Main office & home terminal</dt><dd>{OFFICE_ADDRESS}</dd></div>
      <div><dt>24-hour period starts</dt><dd>Midnight, {zone.replaceAll('_', ' ')}</dd></div><div><dt>On duty, last {cycle === '60/7' ? 7 : 8} days</dt><dd>{hm((cycle === '60/7' ? 60 : 70) * H - c.cycle)} of {cycle === '60/7' ? 60 : 70}h</dd></div><div><dt>Log days, last 30</dt><dd>{logDays} of {SHORT_HAUL.logDaysPer30}{logDays > SHORT_HAUL.logDaysPer30 ? ' · ELD required' : ''}</dd></div>
    </dl>
    <div className="modal-actions no-print"><button className="secondary" onClick={() => window.print()}><Printer size={18} /> Print / PDF</button></div>
    {days.map(d => {
      const [s, e] = bounds(d, zone);
      const miles = all.filter(x => x.status === 'Driving' && x.start >= s && x.start < e).reduce((n, x) => n + (x.miles ?? 0), 0);
      const k = classifyDay(all, d, zone, now, sh);
      const touching = all.filter(x => x.start < e && (x.end ?? now) > s);
      const ship = [...new Set(touching.filter(x => x.document || x.shipper || x.commodity).map(x => [x.document && `B/L or job ${x.document}`, x.shipper, x.commodity].filter(Boolean).join(' · ')))];
      return <div key={d} className={`inspect-day ${k.kind}`} data-kind={k.kind}><h3>{dayLabel(d, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}<span>{touching.length ? `${miles.toFixed(1)} mi driving` : 'Off duty all day'}</span></h3>
        {k.kind === 'short-haul' ? <div className="time-record">
          <p><strong>Short-haul day · time record</strong> <small>49 CFR 395.1(e)</small></p>
          <dl><div><dt>Reported for duty</dt><dd>{clock(k.reported!, d)}</dd></div><div><dt>Released from duty</dt><dd>{clock(k.released!, d)}</dd></div><div><dt>Total on duty</dt><dd>{hm(k.onDuty)}</dd></div></dl>
          <p className="subtle">Within 150 air-miles of Preston and released there within the short-haul hours, so no log is required for this day.</p>
        </div> : <>
          <HosChart entries={all} day={d} zone={zone} now={now} />
          {k.kind === 'log' && <p className="log-reason">Log day: {k.reasons.join('; ')}.</p>}
          {k.kind === 'log' && <p className="shipping-line">{ship.length ? `Shipping: ${ship.join(' | ')}` : 'Shipping document: not entered'}</p>}
        </>}
        {certs && <SignatureLine state={signatureState(certs, log.entries, log.active, d, zone)} zone={zone} />}</div>;
    })}
    {certs ? <p className="signature subtle">Days marked Signed were certified electronically by the driver: “{CERTIFY_TEXT}”</p>
      : <p className="signature">{CERTIFY_TEXT} Driver’s signature: ____________________________</p>}
  </div></Modal>;
}

type Row = { id: string; time: string; act: Act; place: string; miles: string };

/** Fill in a day after the fact, or fix one: a list of status changes from clock in to clock out. */
export function TimelineEditor({ day, zone, busy, now, ld, existing, shift, onClose, onSave }: { ld?: boolean; now: number; day: string; zone: string; busy: boolean; existing: (d: string) => Entry[]; shift: (d: string) => Entry[]; onClose: () => void; onSave: (entries: Entry[], date: string, replace: boolean, replacing?: string[]) => Promise<void> }) {
  // Editing works on the whole shift, which can run past midnight.
  const [prior] = useState(() => shift(day));
  const [date, setDate] = useState(day), [error, setError] = useState('');
  const [rows, setRows] = useState<Row[]>(() => prior.length
    ? toSteps(prior).map(s => ({ id: s.id, time: hhmm(s.time, zone), act: s.act, place: s.place, miles: s.miles?.toString() ?? '' }))
    : [{ id: crypto.randomUUID(), time: '07:00', act: 'pretrip', place: PRESTON, miles: '' }]);
  const editing = prior.length > 0;
  const others = existing(date);
  const set = (i: number, k: keyof Row, v: string) => { setError(''); setRows(r => r.map((x, n) => (n === i ? { ...x, [k]: v } : x))); };
  const places = [...new Set([PRESTON, ...rows.map(r => r.place).filter(Boolean)])];
  const steps: Step[] = [];
  let entries: Entry[] = [], problem = '';
  try {
    for (const r of rows) {
      if (!/^\d\d:\d\d$/.test(r.time)) throw new Error('Enter a time for every step.');
      steps.push({ id: r.id, time: stepTime(date, r.time, zone, steps[steps.length - 1]?.time), act: r.act, place: r.place, miles: r.miles === '' ? null : Number(r.miles) });
    }
    entries = toEntries(steps, ld || prior[0]?.note.includes(LD_MARK) ? LD_MARK : '');
  } catch (e) { problem = e instanceof Error ? e.message : 'Check the steps.'; }
  const last = rows[rows.length - 1]?.act;
  const lastAct = last && last !== 'clockout' ? last : null;
  function add(act: Act) {
    const l = rows[rows.length - 1];
    const [h, m] = l.time.split(':').map(Number), t = (h * 60 + m + 30) % 1440;
    setRows([...rows, { id: crypto.randomUUID(), time: `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`, act, place: l.act === 'drive' || l.act === 'riding' ? '' : l.place, miles: '' }]);
  }
  async function submit(e: FormEvent) {
    e.preventDefault(); setError('');
    try {
      if (problem) throw new Error(problem);
      const blank = steps.findIndex(s => !s.place.trim());
      if (blank >= 0) throw new Error(`Step ${blank + 1} needs a place. The log needs the city at every change.`);
      const unknown = entries.find(x => x.status === 'Driving' && x.miles === null);
      if (unknown) throw new Error(`Couldn't estimate the drive from “${unknown.from}” to “${unknown.to}”. Enter its miles.`);
      await onSave(entries, date, !editing && others.length > 0, prior.map(e => e.id));
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save this day.'); }
  }
  return <Modal title={editing ? 'Fix this day' : 'Fill in a day'} onClose={onClose} wide><form onSubmit={submit} className="simple-day timeline">
    <Field label="Date"><input type="date" required disabled={editing} value={date} onChange={e => e.target.value && setDate(e.target.value)} /></Field>
    <datalist id="place-list">{[...places, ...cityNames].map(c => <option key={c} value={c} />)}</datalist>
    <ol className="steps">{rows.map((r, i) => {
      const est = r.act === 'drive' && rows[i + 1] ? estimateMiles(r.place, rows[i + 1].place) : null;
      return <li key={r.id}>
        <input aria-label={`Step ${i + 1} time`} type="time" required value={r.time} onChange={e => set(i, 'time', e.target.value)} />
        <select aria-label={`Step ${i + 1} activity`} value={r.act} onChange={e => set(i, 'act', e.target.value)}>
          {i === 0 ? <option value="pretrip">Clock in · pre-trip</option> : <>{(Object.keys(activities) as Activity[]).map(a => <option key={a} value={a}>{activities[a].label === activities[a].status ? activities[a].label : `${activities[a].label} · ${activities[a].status}`}</option>)}<option value="clockout">Clock out</option></>}
        </select>
        <input aria-label={`Step ${i + 1} place`} list="place-list" autoComplete="off" placeholder="City, address or hotel" value={r.place} onChange={e => set(i, 'place', e.target.value)} />
        {r.act === 'drive' ? <input aria-label={`Step ${i + 1} miles`} type="number" inputMode="decimal" min="0" step="0.1" placeholder={est !== null ? `${est.toFixed(1)} mi` : 'Miles'} value={r.miles} onChange={e => set(i, 'miles', e.target.value)} /> : <span />}
        {i > 0 ? <button type="button" className="icon" aria-label={`Remove step ${i + 1}`} onClick={() => setRows(rows.filter((_, n) => n !== i))}><Trash2 size={17} /></button> : <span />}
      </li>;
    })}</ol>
    {lastAct ? <div className="add-steps"><span className="subtle"><Plus size={14} /> Next:</span>{nextSteps(lastAct).map(a => <button type="button" key={a} className="chip" onClick={() => add(a)}>{stepLabel(a, lastAct)}</button>)}</div>
      : <p className="subtle">Day ends at clock out. Remove it to add more steps.</p>}
    <p className="subtle">Drive miles are estimated from the places on either side; type miles to override. A time earlier than the step before it is read as after midnight.</p>
    {entries.length > 0 && !problem && <HosChart entries={entries} day={date} zone={zone} now={now} />}
    {problem && <p className="inline-note">{problem}</p>}
    {!editing && others.length > 0 && <p className="replace-note"><Pencil size={16} /> This replaces the {others.length} {others.length === 1 ? 'entry' : 'entries'} already logged on this date.</p>}
    {error && <p className="alert" role="alert">{error}</p>}
    <div className="modal-actions"><button className="secondary" type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !!problem}>{busy ? 'Saving…' : 'Save day'}</button></div>
  </form></Modal>;
}
