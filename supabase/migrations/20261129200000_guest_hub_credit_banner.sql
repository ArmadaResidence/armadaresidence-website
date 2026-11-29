-- Guest Hub — the credit hold, part 2 (Ahmed, 29 Nov 2026 — DECISIONS.md 2026-11-29 «Guest Hub: the credit hold —
-- the staff banner and the test mode»). Every UPDATE has a WHERE.
--
-- 1. The staff banner: while a hold is open, EVERY staff user's dashboard (every unit, every branch, every role) shows
--    «المساعد متوقف مؤقتًا — رد على الضيوف من جوال الفرع». public.hub_credit_banner() answers any signed-in staff user
--    (internal.me() — the email-code session) with the hold's state only: held, since. Nothing about a guest.
-- 2. The test mode: the hold's whole life (open, the held notice, the probe, the recovered notice, the release) on a TEST
--    hold (is_test) — the one-open-hold index already keeps a test hold apart, and internal.hub_credit_hold() (the live
--    hold every unit reads) never sees it, so a test never stops a unit. hub-agent's QA action qa-credit (the test token)
--    drives it; its emails go to Resend's sink and its WhatsApp is built and logged, never sent.
-- The live path is unchanged: the deployed functions call these with their old arguments (p_test defaults to false).

create or replace function public.hub_credit_banner() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare h public.hub_credit_holds := internal.hub_credit_hold();
begin
  if (internal.me()).user_id is null then raise exception 'not allowed' using errcode = '42501'; end if;
  return jsonb_build_object('held', h.id is not null, 'started_at', h.started_at);
end;
$$;
revoke execute on function public.hub_credit_banner() from public, anon;
grant execute on function public.hub_credit_banner() to authenticated;

-- the hold of one kind (live / test)
create or replace function internal.hub_credit_hold_of(p_test boolean) returns public.hub_credit_holds
language sql stable security definer set search_path = '' as $$
  select h.* from public.hub_credit_holds h where h.released_at is null and h.is_test = p_test order by h.started_at desc limit 1
$$;
revoke execute on function internal.hub_credit_hold_of(boolean) from public, anon, authenticated;

-- public.hub_api_credit_mark (20261129100000) + p_test
drop function public.hub_api_credit_mark(boolean);
create function public.hub_api_credit_mark(p_exhausted boolean, p_test boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_exhausted then
    insert into public.hub_credit_holds (reason, is_test) values ('credit', coalesce(p_test, false)) on conflict do nothing returning id into v_id;
    if v_id is null then
      -- a hold already open: a new failure after a recovery means it is not recovered after all
      update public.hub_credit_holds set recovered_at = null
       where released_at is null and is_test = coalesce(p_test, false) and recovered_at is not null and recovered_notified_at is null;
    end if;
    return jsonb_build_object('ok', true, 'new_hold', v_id is not null, 'new_alert', v_id is not null);
  end if;
  update public.hub_credit_holds set recovered_at = now() where released_at is null and is_test = coalesce(p_test, false) and recovered_at is null;
  return jsonb_build_object('ok', true, 'recovered', found);
end;
$$;
revoke execute on function public.hub_api_credit_mark(boolean, boolean) from public, anon, authenticated;
grant execute on function public.hub_api_credit_mark(boolean, boolean) to service_role;

-- public.hub_credit_probe_claim (20261129100000) + p_test
drop function public.hub_credit_probe_claim(timestamptz);
create function public.hub_credit_probe_claim(p_now timestamptz default now(), p_test boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  update public.hub_credit_holds set last_probe_at = p_now, probes = probes + 1
   where released_at is null and is_test = coalesce(p_test, false) and recovered_at is null
     and coalesce(last_probe_at, started_at) <= p_now - interval '30 minutes'
  returning id into v_id;
  return jsonb_build_object('probe', v_id is not null, 'hold_id', v_id);
end;
$$;
revoke execute on function public.hub_credit_probe_claim(timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.hub_credit_probe_claim(timestamptz, boolean) to service_role;

-- public.hub_credit_notices_claim (20261129100000) + p_test (the recipients are the same; the caller sends a test notice to
-- Resend's sink and builds the WhatsApp without sending it)
drop function public.hub_credit_notices_claim(timestamptz);
create function public.hub_credit_notices_claim(p_now timestamptz default now(), p_test boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  h public.hub_credit_holds;
  v_kind text;
  v_emails text[];
  v_wa jsonb;
begin
  select * into h from public.hub_credit_holds x where x.released_at is null and x.is_test = coalesce(p_test, false) order by x.started_at desc limit 1 for update;
  if h.id is null then return jsonb_build_object('notice', null); end if;
  if h.held_notified_at is null then
    v_kind := 'held';
    update public.hub_credit_holds set held_notified_at = p_now where id = h.id;
  elsif h.recovered_at is not null and h.recovered_notified_at is null then
    v_kind := 'recovered';
    update public.hub_credit_holds set recovered_notified_at = p_now where id = h.id;
  else
    return jsonb_build_object('notice', null);
  end if;
  v_emails := array(select u.email from public.staff s join auth.users u on u.id = s.user_id where s.active and s.role = 'admin' and u.email is not null order by u.email);
  select coalesce(jsonb_agg(jsonb_build_object('recipient_id', z.rid, 'to', z.phone, 'channel_id', z.channel_id, 'from', z.address,
                                               'sending_enabled', z.sending_enabled, 'window_expires_at', z.win)), '[]'::jsonb)
    into v_wa
    from (select r.id as rid, r.phone, w.channel_id, ch.address, ch.sending_enabled, w.win
            from public.hub_report_recipients r
            join public.staff s on s.user_id = r.staff_user_id and s.active and s.role = 'admin'
            left join lateral (select m.channel_id, m.created_at + interval '24 hours' as win
                                 from public.hub_staff_messages m
                                where m.direction = 'in' and not m.is_test and m.created_at > p_now - interval '24 hours' and m.created_at <= p_now
                                  and m.who_id in (select r.id union select sl.id from public.hub_staff_slots sl where sl.phone = r.phone
                                                   union select r2.id from public.hub_report_recipients r2 where r2.phone = r.phone)
                                order by m.created_at desc limit 1) w on true
            left join public.hub_channels ch on ch.id = w.channel_id
           where r.active and r.phone is not null) z;
  return jsonb_build_object('notice', v_kind, 'hold_id', h.id, 'started_at', h.started_at, 'recovered_at', h.recovered_at,
                            'is_test', h.is_test, 'emails', to_jsonb(v_emails), 'whatsapp', v_wa);
end;
$$;
revoke execute on function public.hub_credit_notices_claim(timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.hub_credit_notices_claim(timestamptz, boolean) to service_role;

-- the test mode's end: the open TEST hold released (a live hold is never touched here)
create or replace function public.hub_credit_test_clear() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  update public.hub_credit_holds set released_at = now() where released_at is null and is_test returning id into v_id;
  return jsonb_build_object('ok', true, 'released', v_id is not null, 'hold_id', v_id);
end;
$$;
revoke execute on function public.hub_credit_test_clear() from public, anon, authenticated;
grant execute on function public.hub_credit_test_clear() to service_role;

-- the QA read of the test (service role): the test hold's row, and whether a live hold exists (it must not, from a test)
create or replace function public.hub_credit_test_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  t public.hub_credit_holds := internal.hub_credit_hold_of(true);
  l public.hub_credit_holds := internal.hub_credit_hold();
begin
  return jsonb_build_object('test_open', t.id is not null, 'hold_id', t.id, 'held_notified', t.held_notified_at is not null,
                            'held_email', t.held_email, 'held_wa', t.held_wa, 'probes', coalesce(t.probes, 0), 'recovered', t.recovered_at is not null,
                            'recovered_notified', t.recovered_notified_at is not null, 'recovered_email', t.recovered_email, 'recovered_wa', t.recovered_wa,
                            'live_open', l.id is not null,
                            'budget_credit_hold', (internal.hub_budget_state(now()) ->> 'credit_hold')::boolean);
end;
$$;
revoke execute on function public.hub_credit_test_state() from public, anon, authenticated;
grant execute on function public.hub_credit_test_state() to service_role;
