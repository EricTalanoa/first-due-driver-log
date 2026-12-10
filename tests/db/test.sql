-- Checks the database rules: history is written for every change and can't be written or changed by a driver,
-- signatures are stamped by the server and can't be changed, drivers see only their own, the cycle setting,
-- and account deletion. Run by run.sh after the shim and every migration. Any failed check raises an error.
\set ON_ERROR_STOP on
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');

create function pg_temp.as_driver(u text) returns void language sql as $$
  select set_config('role', 'authenticated', false), set_config('request.jwt.claim.sub', u, false);
$$;
create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin if not ok then raise exception 'FAILED: %', what; end if; raise notice 'ok: %', what; end $$;
create function pg_temp.refused(sql text, what text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then raise notice 'ok: % (%)', what, sqlerrm; return; end;
  raise exception 'FAILED: % was allowed', what;
end $$;

-- Driver A saves, changes and deletes an entry.
select pg_temp.as_driver('00000000-0000-0000-0000-00000000000a');
select public.save_log('[{"id":"e1","status":"Driving","start_at":"2026-12-01T16:00:00Z","end_at":"2026-12-01T18:00:00Z","from_place":"Preston","to_place":"Seattle","miles":30}]'::jsonb, '{}', '{"name":"Sam","carrier":"First Due Movers","terminal":"","office":"","vehicle":"12","coDriver":"","zone":"America/Los_Angeles"}'::jsonb);
select public.save_log('[{"id":"e1","status":"Driving","start_at":"2026-12-01T16:00:00Z","end_at":"2026-12-01T18:30:00Z","from_place":"Preston","to_place":"Tacoma","miles":45}]'::jsonb);
select public.save_log('[]'::jsonb, '{e1}');
select pg_temp.check((select array_agg(op order by id) from public.entry_history) = '{insert,update,delete}', 'history has the insert, the change and the delete');
select pg_temp.check((select old_row->>'to_place' || '>' || (new_row->>'to_place') from public.entry_history where op = 'update') = 'Seattle>Tacoma', 'the change keeps the before and after');
select pg_temp.check((select old_row->>'to_place' from public.entry_history where op = 'delete') = 'Tacoma', 'the delete keeps the deleted row');
select pg_temp.refused($$insert into public.entry_history (user_id, entry_id, op) values (auth.uid(), 'x', 'insert')$$, 'writing history directly');
select pg_temp.refused($$update public.entry_history set op = 'insert'$$, 'changing history');
select pg_temp.refused($$delete from public.entry_history$$, 'deleting history');
select pg_temp.refused($$truncate public.entry_history$$, 'truncating history');

-- Signatures: stamped by the server, never changed.
insert into public.certifications (day, driver_name, vehicle, fingerprint, signed_at, user_id)
  values ('2026-12-01', 'Sam', '12', 'abc', '2020-01-01T00:00:00Z', '00000000-0000-0000-0000-00000000000b');
select pg_temp.check((select signed_at > now() - interval '1 minute' from public.certifications), 'signing time is the server''s, not the one sent');
select pg_temp.check((select user_id from public.certifications) = '00000000-0000-0000-0000-00000000000a', 'a signature is always the signed-in driver''s');
select pg_temp.refused($$update public.certifications set fingerprint = 'zzz'$$, 'changing a signature');
select pg_temp.refused($$delete from public.certifications$$, 'deleting a signature');
select pg_temp.refused($$insert into public.certifications (day, driver_name, fingerprint) values ('2026-12-01', '', 'abc')$$, 'signing without a name');
select pg_temp.refused($$insert into public.certifications (day, driver_name, fingerprint) values ('2026-12-01', 'Sam', '')$$, 'signing without a fingerprint');

-- Cycle: a profile without one (older app) keeps the saved one.
select public.save_log('[]'::jsonb, '{}', '{"name":"Sam","carrier":"First Due Movers","terminal":"","office":"","vehicle":"12","coDriver":"","zone":"America/Los_Angeles","cycle":"60/7"}'::jsonb);
select pg_temp.check((select cycle from public.profiles) = '60/7', 'cycle saves');
select public.save_log('[]'::jsonb, '{}', '{"name":"Sam B","carrier":"First Due Movers","terminal":"","office":"","vehicle":"12","coDriver":"","zone":"America/Los_Angeles"}'::jsonb);
select pg_temp.check((select cycle || '/' || name from public.profiles) = '60/7/Sam B', 'an older app''s save keeps the cycle');
select pg_temp.refused($$select public.save_log('[]'::jsonb, '{}', '{"name":"x","carrier":"","terminal":"","office":"","vehicle":"","coDriver":"","zone":"UTC","cycle":"80/8"}'::jsonb)$$, 'an unknown cycle');

-- Driver B sees none of A's history or signatures, and can't sign for A.
select pg_temp.as_driver('00000000-0000-0000-0000-00000000000b');
select pg_temp.check((select count(*) from public.entry_history) = 0, 'another driver sees no history');
select pg_temp.check((select count(*) from public.certifications) = 0, 'another driver sees no signatures');
select public.save_log('[{"id":"b1","status":"On duty","start_at":"2026-12-01T16:00:00Z","end_at":"2026-12-01T17:00:00Z"}]'::jsonb);
select pg_temp.check((select count(*) from public.entry_history) = 1, 'B sees B''s own history');
with changed as (update public.entries set note = 'x' where user_id = '00000000-0000-0000-0000-00000000000a' returning 1)
  select pg_temp.check((select count(*) from changed) = 0, 'another driver can''t change A''s entries');

-- Signed out: nothing.
select set_config('role', 'anon', false), set_config('request.jwt.claim.sub', '', false);
select pg_temp.refused($$select * from public.entry_history$$, 'reading history signed out');
select pg_temp.refused($$select * from public.certifications$$, 'reading signatures signed out');
select pg_temp.refused($$insert into public.certifications (day, driver_name, fingerprint) values ('2026-12-01', 'x', 'y')$$, 'signing signed out');

-- Deleting A's account removes A's log, signatures and history, and leaves B's.
select pg_temp.as_driver('00000000-0000-0000-0000-00000000000a');
select public.save_log('[{"id":"e2","status":"On duty","start_at":"2026-12-02T16:00:00Z","end_at":"2026-12-02T17:00:00Z"}]'::jsonb);
select public.delete_my_account();
reset role;
select pg_temp.check((select count(*) from public.entries where user_id = '00000000-0000-0000-0000-00000000000a') = 0, 'account deletion removes entries');
select pg_temp.check((select count(*) from public.certifications where user_id = '00000000-0000-0000-0000-00000000000a') = 0, 'account deletion removes signatures');
select pg_temp.check((select count(*) from public.entry_history where user_id = '00000000-0000-0000-0000-00000000000a') = 0, 'account deletion removes history');
select pg_temp.check((select count(*) from public.entry_history where user_id = '00000000-0000-0000-0000-00000000000b') = 1, 'other drivers keep theirs');
