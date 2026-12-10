-- Daily signatures, a history of every change to the log, and the weekly hours limit.
--
-- certifications: the driver's electronic signature for a day ("I certify these entries are true and correct",
--   49 CFR 395.8(f)(7) and FMCSA guidance 395.8 Q28). Rows are never changed or deleted by the app: signing a
--   day again after a change adds a row with the reason. The latest row for a day is its signature.
-- entry_history: a copy of every insert, change and delete in entries, written by a trigger. Drivers can read
--   their own history but not write it.
-- profiles.cycle: '70/8' (trucks run every day) or '60/7'.
--
-- Safe to apply before the apps that use it ship: older apps ignore the new tables, and save_log keeps the
-- saved cycle when an older app sends a profile without one.

create table public.certifications (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day date not null,
  signed_at timestamptz not null default now(),
  driver_name text not null check (length(driver_name) between 1 and 500),
  vehicle text not null default '' check (length(vehicle) <= 500),
  -- Fingerprint of the day's entries when signed, so a later change shows as "changed after signing".
  fingerprint text not null check (length(fingerprint) between 1 and 100),
  reason text check (length(reason) <= 2000),
  primary key (user_id, day, signed_at)
);

-- The server sets the signing time; a client can't back-date or future-date a signature.
create function public.certifications_stamp() returns trigger language plpgsql set search_path = '' as $$
begin
  new.signed_at := now();
  new.user_id := auth.uid();
  return new;
end $$;
create trigger certifications_stamp before insert on public.certifications for each row execute function public.certifications_stamp();

alter table public.certifications enable row level security;
create policy "Own signatures: read" on public.certifications for select to authenticated using ((select auth.uid()) = user_id);
create policy "Own signatures: add" on public.certifications for insert to authenticated with check ((select auth.uid()) = user_id);
revoke all on table public.certifications from anon;
revoke update, delete, truncate, references, trigger on table public.certifications from authenticated;
grant select, insert on table public.certifications to authenticated;

create table public.entry_history (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  entry_id text not null,
  op text not null check (op in ('insert', 'update', 'delete')),
  old_row jsonb,
  new_row jsonb,
  changed_at timestamptz not null default now()
);
create index entry_history_user_entry on public.entry_history (user_id, entry_id, changed_at);

-- Runs as the table owner, so the history is written even though drivers can't write to it themselves.
create function public.entries_history() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.entry_history (user_id, entry_id, op, new_row) values (new.user_id, new.id, 'insert', to_jsonb(new));
  elsif tg_op = 'UPDATE' then
    insert into public.entry_history (user_id, entry_id, op, old_row, new_row) values (new.user_id, new.id, 'update', to_jsonb(old), to_jsonb(new));
  else
    insert into public.entry_history (user_id, entry_id, op, old_row) values (old.user_id, old.id, 'delete', to_jsonb(old));
  end if;
  return null;
end $$;
revoke execute on function public.entries_history() from public, anon, authenticated;
create trigger entries_history after insert or update or delete on public.entries for each row execute function public.entries_history();

alter table public.entry_history enable row level security;
create policy "Own history: read" on public.entry_history for select to authenticated using ((select auth.uid()) = user_id);
revoke all on table public.entry_history from anon, authenticated;
grant select on table public.entry_history to authenticated;

alter table public.profiles add column cycle text not null default '70/8' check (cycle in ('70/8', '60/7'));

-- save_log, as before, plus the cycle. A profile without a cycle (an older app) keeps the saved one.
create or replace function public.save_log(upserts jsonb default '[]', deletes text[] default '{}', profile jsonb default null)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in to save your log.' using errcode = '42501'; end if;
  delete from public.entries where user_id = auth.uid() and id = any(deletes);
  insert into public.entries as t (id, user_id, status, start_at, end_at, from_place, to_place, miles, note, partial, source, last_point, document, shipper, commodity, updated_at)
  select e.id, auth.uid(), e.status, e.start_at, e.end_at, coalesce(e.from_place, ''), coalesce(e.to_place, ''), e.miles, coalesce(e.note, ''), coalesce(e.partial, false), coalesce(e.source, 'manual'), e.last_point, e.document, e.shipper, e.commodity, now()
  from jsonb_to_recordset(upserts) as e(id text, status text, start_at timestamptz, end_at timestamptz, from_place text, to_place text, miles double precision, note text, partial boolean, source text, last_point jsonb, document text, shipper text, commodity text)
  on conflict (id) do update set status = excluded.status, start_at = excluded.start_at, end_at = excluded.end_at, from_place = excluded.from_place, to_place = excluded.to_place,
    miles = excluded.miles, note = excluded.note, partial = excluded.partial, source = excluded.source, last_point = excluded.last_point,
    document = excluded.document, shipper = excluded.shipper, commodity = excluded.commodity, updated_at = now()
  where t.user_id = auth.uid();
  if profile is not null then
    insert into public.profiles as p (user_id, name, carrier, terminal, office, vehicle, co_driver, zone, cycle, updated_at)
    values (auth.uid(), profile->>'name', profile->>'carrier', profile->>'terminal', profile->>'office', profile->>'vehicle', profile->>'coDriver', profile->>'zone', coalesce(profile->>'cycle', '70/8'), now())
    on conflict (user_id) do update set name = excluded.name, carrier = excluded.carrier, terminal = excluded.terminal, office = excluded.office,
      vehicle = excluded.vehicle, co_driver = excluded.co_driver, zone = excluded.zone, cycle = coalesce(profile->>'cycle', p.cycle), updated_at = now();
  end if;
end $$;

-- Deleting an account also removes its history (the entries' delete trigger writes one last copy of each).
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  delete from auth.users where id = uid;
  delete from public.entry_history where user_id = uid;
end $$;
