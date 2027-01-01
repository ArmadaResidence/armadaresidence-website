-- «صوتك»: the participation of a round while it is open, for the system admin alone (Ahmed, 1 Jan 2027 — DECISIONS.md
-- 2027-01-01 «Your Voice: the participation while a round is open»; docs/your-voice/SPEC.md §1.1, §2 rule 7).
--
-- ONE new table and ONE new function. No existing table, function, trigger, policy or job is changed, and no row of an
-- existing table of «صوتك» is written: a real round was open when this was applied. Undo: docs/your-voice/undo-participation.sql
-- (never docs/your-voice/undo.sql, which deletes the rounds and their answers).
--
-- What it gives: how many cards were used in both branches together, out of how many issued, and for each branch only whether
-- that is under 5 or 5 and more. The exact number of a branch is neither answered nor kept here before the round has stopped.
-- The number is taken at most once in 60 minutes and every press between gives the saved one, so that nobody can watch it
-- move while a colleague is holding a phone.
set lock_timeout = '3s';
select set_config('app.actor', 'migration', true);

-- one saved row per round: the number, its time, and per branch a yes or a no. No foreign key, on purpose: it would put
-- triggers on the rounds' own table. The row of a deleted (test) round is cleared by the next call below
create table internal.voice_participation (
  round_id uuid primary key,
  taken_at timestamptz not null,
  used integer not null check (used >= 0),
  -- {"<branch>": true} = 5 or more of its cards were used; false = fewer. Never a number
  five_or_more jsonb not null check (jsonb_typeof(five_or_more) = 'object')
);
alter table internal.voice_participation enable row level security;
revoke all on internal.voice_participation from public, anon, authenticated, service_role;
comment on table internal.voice_participation is '«صوتك»: the participation of an open round as it was last taken, at most once an hour (docs/your-voice/SPEC.md §1.1). Never add a branch''s number or an earlier value.';

create function public.voice_participation(p_round uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  r internal.voice_rounds;
  s internal.voice_participation;
  v_total integer;
  v_branches integer;
begin
  perform internal.voice_need_admin();
  -- two presses at the same moment take one number. A lock of its own, never the submissions' one, and no lock on a card or
  -- on the round: an employee's evaluation never waits for this, and no card keeps a mark of it
  perform pg_advisory_xact_lock(hashtextextended('voice-participation:' || p_round::text, 0));
  select * into r from internal.voice_rounds x where x.id = p_round;
  if r.id is null then raise exception 'voice_gone' using errcode = '22023'; end if;
  if internal.voice_state(r) <> 'running' then raise exception 'voice_not_running' using errcode = '22023'; end if;

  delete from internal.voice_participation p where not exists (select 1 from internal.voice_rounds x where x.id = p.round_id);
  select * into s from internal.voice_participation p where p.round_id = r.id;
  if s.round_id is null or s.taken_at <= now() - interval '60 minutes' then
    insert into internal.voice_participation as p (round_id, taken_at, used, five_or_more)
    select r.id, now(), coalesce(sum(b.n), 0), coalesce(jsonb_object_agg(b.branch, b.n >= 5), '{}'::jsonb)
      from (select c.branch, count(*) filter (where c.used) as n from internal.voice_cards c where c.round_id = r.id group by c.branch) b
    on conflict (round_id) do update set taken_at = excluded.taken_at, used = excluded.used, five_or_more = excluded.five_or_more
    returning * into s;
  end if;

  -- «السجل»: who looked and when, without the number
  insert into public.audit_log (actor_id, actor_label, entity, entity_id, action, batch_id)
  values (auth.uid(), coalesce((internal.me()).full_name, '—'), 'voice_participation', r.id::text, 'insert', internal.begin_batch());

  select coalesce(sum(x.value::integer), 0), count(*) filter (where x.value::integer > 0) into v_total, v_branches from jsonb_each_text(r.cards) x;
  return jsonb_build_object(
    'taken_at', s.taken_at, 'total', v_total,
    -- cards in one branch only: the sum would be that branch's exact number, so it is left out
    'used', case when v_branches > 1 then s.used end,
    'few', s.used < 5, 'five_or_more', s.five_or_more);
end;
$$;
revoke all on function public.voice_participation(uuid) from public, anon, authenticated, service_role;
grant execute on function public.voice_participation(uuid) to authenticated;

reset lock_timeout;
