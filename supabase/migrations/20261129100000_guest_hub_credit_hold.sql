-- Guest Hub — the credit hold (Ahmed, 29 Nov 2026 — DECISIONS.md 2026-11-29 «Guest Hub: the credit hold»). Every UPDATE
-- has a WHERE.
--
-- Before: an Anthropic answer that the credit / billing / usage limit is exhausted handed THAT guest the no-source notice
-- and the team, opened the api_credit alert (one email to the active admins), sent every other new conversation to the team
-- for 30 minutes, then let the next guest's message try again — every failed try another guest with a notice — and cleared
-- itself on the first success.
--
-- Now (Ahmed's brief, 29 Nov 2026): the first such answer opens ONE hold (public.hub_credit_holds). While it is open:
--   - no unit's assistant runs (internal.hub_assistant_state → inactive, reason api_credit); no guest gets a notice or a
--     hand-off line; messages are still stored (the storage switch is untouched); a conversation goes to the team silently
--     (api_credit is not alertable — no staff WhatsApp, no hand-off row);
--   - the system admin(s) are alerted ONCE: an email and a WhatsApp (inside their 24-hour window with a branch number; a
--     template is needed outside it — none approved yet, so the email alone then);
--   - hub-agent probes the API with one tiny call every 30 minutes; the first success marks the hold recovered and the
--     system admin is told ONCE (email + WhatsApp) — the hold stays open;
--   - the lab cannot start or claim items (lab_capped);
--   - only the system admin releases it («استئناف المساعد», public.hub_credit_release) — nothing switches back by itself.
-- The unit modes are never changed: releasing the hold restores exactly what was on before.

create table public.hub_credit_holds (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  reason text not null default 'credit' check (reason in ('credit', 'manual')),
  held_notified_at timestamptz,
  held_email text check (held_email in ('sent', 'failed', 'none')),
  held_wa text,
  last_probe_at timestamptz,
  probes integer not null default 0,
  recovered_at timestamptz,
  recovered_notified_at timestamptz,
  recovered_email text check (recovered_email in ('sent', 'failed', 'none')),
  recovered_wa text,
  released_at timestamptz,
  released_by uuid references auth.users (id) on delete set null,
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- one open hold at a time (a test hold apart)
create unique index hub_credit_holds_open on public.hub_credit_holds (is_test) where released_at is null;
alter table public.hub_credit_holds enable row level security;
create policy hub_credit_holds_read on public.hub_credit_holds for select to authenticated using (internal.can('assistant', 'view'));
revoke insert, update, delete on public.hub_credit_holds from anon, authenticated;
create trigger hub_credit_holds_touch before update on public.hub_credit_holds for each row execute function internal.touch();
create trigger hub_credit_holds_audit after insert or update or delete on public.hub_credit_holds
  for each row execute function internal.audit('started_at', 'reason', 'recovered_at', 'released_at', 'released_by');

create or replace function internal.hub_credit_hold() returns public.hub_credit_holds
language sql stable security definer set search_path = '' as $$
  select h.* from public.hub_credit_holds h where h.released_at is null and not h.is_test order by h.started_at desc limit 1
$$;
revoke execute on function internal.hub_credit_hold() from public, anon, authenticated;

-- internal.hub_budget_state (20261115400000_guest_hub_media.sql) — the credit keys read the hold (api_credit = an open
-- hold; api_credit_since = its start; api_credit_last_try = its last probe) + credit_hold, credit_recovered_at; the lab is
-- capped while a hold is open
create or replace function internal.hub_budget_state(p_now timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := (p_now at time zone 'Asia/Riyadh')::date;
  v_month date := date_trunc('month', (p_now at time zone 'Asia/Riyadh')::date)::date;
  v_d jsonb := (select s.value from public.settings s where s.key = 'hub_budget_daily_usd');
  v_m jsonb := (select s.value from public.settings s where s.key = 'hub_budget_monthly_usd');
  v_pct integer := internal.hub_setting_int('hub_budget_alert_pct', 80);
  v_ds numeric;
  v_ms numeric;
  v_tds numeric;
  v_tms numeric;
  v_dl numeric;
  v_ml numeric;
  v_hold public.hub_credit_holds := internal.hub_credit_hold();
begin
  -- the live guests' budget counts live turns and the staff tools only — never the test lab or the simulator (Ahmed,
  -- 14 Nov 2026); the totals (every source) bound the lab, which may never push the live spend over the cap
  select coalesce(sum(u.cost_usd) filter (where u.day = v_today and u.source not in ('test_lab', 'simulator')), 0),
         coalesce(sum(u.cost_usd) filter (where u.source not in ('test_lab', 'simulator')), 0),
         coalesce(sum(u.cost_usd) filter (where u.day = v_today), 0), coalesce(sum(u.cost_usd), 0)
    into v_ds, v_ms, v_tds, v_tms from public.hub_usage_daily u where u.day >= v_month and u.day <= v_today
     -- H7: OpenAI's transcription is not Anthropic's credit: its own line in «الميزانية», never in the Claude budget
     and u.layer <> 'transcribe';
  v_dl := case when jsonb_typeof(v_d) = 'number' then (v_d #>> '{}')::numeric end;
  v_ml := case when jsonb_typeof(v_m) = 'number' then (v_m #>> '{}')::numeric end;
  return jsonb_build_object(
    'day', v_today, 'month', to_char(v_month, 'YYYY-MM'), 'alert_pct', v_pct,
    'daily_budget', v_dl, 'monthly_budget', v_ml, 'daily_spent', round(v_ds, 6), 'monthly_spent', round(v_ms, 6),
    'total_daily_spent', round(v_tds, 6), 'total_monthly_spent', round(v_tms, 6), 'lab_daily_spent', round(v_tds - v_ds, 6),
    'lab_capped', (v_dl is not null and v_tds >= v_dl) or (v_ml is not null and v_tms >= v_ml) or v_hold.id is not null,
    'unset', v_dl is null or v_ml is null,
    'daily_capped', v_dl is not null and v_ds >= v_dl, 'monthly_capped', v_ml is not null and v_ms >= v_ml,
    'capped', (v_dl is not null and v_ds >= v_dl) or (v_ml is not null and v_ms >= v_ml),
    'daily_alert', v_dl is not null and v_dl > 0 and v_ds >= v_dl * v_pct / 100.0,
    'monthly_alert', v_ml is not null and v_ml > 0 and v_ms >= v_ml * v_pct / 100.0,
    'api_credit', v_hold.id is not null,
    'api_credit_since', v_hold.started_at,
    'api_credit_last_try', v_hold.last_probe_at,
    'credit_hold', v_hold.id is not null,
    'credit_recovered_at', v_hold.recovered_at);
end;
$$;

-- internal.hub_assistant_state (20261114200000_guest_hub_assistant.sql, as on production 29 Nov 2026) — an open hold stops
-- every unit until the system admin releases it; no try every 30 minutes any more (the probe does that, without a guest)
create or replace function internal.hub_assistant_state(u public.hub_units, p_now timestamptz default now()) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare b jsonb;
begin
  if not internal.hub_engine_ready() then return jsonb_build_object('active', false, 'reason', 'assistant_off'); end if;
  if not internal.hub_setting_bool('hub_assistant_on') then return jsonb_build_object('active', false, 'reason', 'assistant_off'); end if;
  if u.status <> 'active' or u.assistant_mode = 'off' then return jsonb_build_object('active', false, 'reason', 'unit_off'); end if;
  b := internal.hub_budget_state(p_now);
  if (b ->> 'unset')::boolean then return jsonb_build_object('active', false, 'reason', 'budget_unset'); end if;
  if (b ->> 'capped')::boolean then return jsonb_build_object('active', false, 'reason', 'budget_cap'); end if;
  if (b ->> 'credit_hold')::boolean then return jsonb_build_object('active', false, 'reason', 'api_credit'); end if;
  return jsonb_build_object('active', true, 'mode', u.assistant_mode, 'credit_try', false);
end;
$$;

-- public.hub_api_credit_mark (H5) — true: opens the hold once (new_hold / new_alert); false (a model call succeeded): the
-- open hold is marked recovered — never released
create or replace function public.hub_api_credit_mark(p_exhausted boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_exhausted then
    insert into public.hub_credit_holds (reason) values ('credit') on conflict do nothing returning id into v_id;
    if v_id is null then
      -- a hold already open: a new failure after a recovery means it is not recovered after all
      update public.hub_credit_holds set recovered_at = null
       where released_at is null and not is_test and recovered_at is not null and recovered_notified_at is null;
    end if;
    return jsonb_build_object('ok', true, 'new_hold', v_id is not null, 'new_alert', v_id is not null);
  end if;
  update public.hub_credit_holds set recovered_at = now() where released_at is null and not is_test and recovered_at is null;
  return jsonb_build_object('ok', true, 'recovered', found);
end;
$$;
revoke execute on function public.hub_api_credit_mark(boolean) from public, anon, authenticated;
grant execute on function public.hub_api_credit_mark(boolean) to service_role;

-- hub-agent's probe: one tiny model call every 30 minutes while an open hold is not recovered (its time reserved here)
create or replace function public.hub_credit_probe_claim(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  update public.hub_credit_holds set last_probe_at = p_now, probes = probes + 1
   where released_at is null and not is_test and recovered_at is null
     and coalesce(last_probe_at, started_at) <= p_now - interval '30 minutes'
  returning id into v_id;
  return jsonb_build_object('probe', v_id is not null, 'hold_id', v_id);
end;
$$;
revoke execute on function public.hub_credit_probe_claim(timestamptz) from public, anon, authenticated;
grant execute on function public.hub_credit_probe_claim(timestamptz) to service_role;

-- the system admin's notices, ONCE each (held, recovered): claimed here (the time stamped first, so a crash never sends
-- twice), the outcome recorded by hub_credit_notice_finish. Recipients: the email of every active staff user with the role
-- admin; WhatsApp: each such user's active «التقارير» number with a 24-hour window open on a branch number (the window and
-- its channel from the latest message they sent us), else no WhatsApp (no approved template for this alert yet)
create or replace function public.hub_credit_notices_claim(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  h public.hub_credit_holds;
  v_kind text;
  v_emails text[];
  v_wa jsonb;
begin
  select * into h from public.hub_credit_holds x where x.released_at is null and not x.is_test order by x.started_at desc limit 1 for update;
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
                            'emails', to_jsonb(v_emails), 'whatsapp', v_wa);
end;
$$;
revoke execute on function public.hub_credit_notices_claim(timestamptz) from public, anon, authenticated;
grant execute on function public.hub_credit_notices_claim(timestamptz) to service_role;

create or replace function public.hub_credit_notice_finish(p_hold uuid, p_kind text, p_email text, p_wa text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_kind not in ('held', 'recovered') or coalesce(p_email, '') not in ('sent', 'failed', 'none') then raise exception 'invalid' using errcode = '22023'; end if;
  if p_kind = 'held' then
    update public.hub_credit_holds set held_email = p_email, held_wa = left(p_wa, 60) where id = p_hold;
  else
    update public.hub_credit_holds set recovered_email = p_email, recovered_wa = left(p_wa, 60) where id = p_hold;
  end if;
  return jsonb_build_object('ok', found);
end;
$$;
revoke execute on function public.hub_credit_notice_finish(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.hub_credit_notice_finish(uuid, text, text, text) to service_role;

-- «استئناف المساعد»: the system admin only; the units go back to the modes they kept; one audit batch; never undone (a new
-- credit error opens a new hold)
create or replace function public.hub_credit_release() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_batch uuid;
  v_id uuid;
begin
  if not internal.is_system_admin() then raise exception 'hub_system_admin_only' using errcode = '42501'; end if;
  v_batch := internal.begin_batch();
  update public.hub_credit_holds set released_at = now(), released_by = auth.uid()
   where released_at is null and not is_test
  returning id into v_id;
  if v_id is null then raise exception 'nothing to change' using errcode = '22023'; end if;
  -- the old H5 alert row, if one is still open, closes with it
  update public.hub_alerts set acknowledged_at = now(), acknowledged_by = auth.uid()
   where kind = 'api_credit' and acknowledged_at is null and not is_test;
  return jsonb_build_object('ok', true, 'batch_id', v_batch, 'hold_id', v_id);
end;
$$;
revoke execute on function public.hub_credit_release() from public, anon;
grant execute on function public.hub_credit_release() to authenticated;

-- «إعدادات المساعد»: the hold as the page shows it (assistant: view)
create or replace function public.hub_credit_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare h public.hub_credit_holds := internal.hub_credit_hold();
begin
  if not internal.can('assistant', 'view') then raise exception 'not allowed' using errcode = '42501'; end if;
  return jsonb_build_object('held', h.id is not null, 'started_at', h.started_at, 'reason', h.reason, 'last_probe_at', h.last_probe_at,
                            'probes', coalesce(h.probes, 0), 'recovered_at', h.recovered_at,
                            'held_email', h.held_email, 'held_wa', h.held_wa, 'recovered_email', h.recovered_email, 'recovered_wa', h.recovered_wa,
                            'system_admin', internal.is_system_admin());
end;
$$;
revoke execute on function public.hub_credit_status() from public, anon;
grant execute on function public.hub_credit_status() to authenticated;

-- public.hub_agent_kick (20261126200000_guest_hub_comments.sql, as on production 29 Nov 2026) + the credit hold: while a
-- hold is open no turn is queued, so the minute's kick also wakes hub-agent for the hold's notice that is due and for its
-- probe every 30 minutes
create or replace function public.hub_agent_kick() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_due integer;
  v_lab integer;
  v_jobs integer;
  v_alerts integer;
  v_req bigint;
begin
  select count(*) into v_due from public.hub_turns t
   where (t.status = 'pending' and t.due_at <= now() - interval '20 seconds') or (t.status = 'running' and t.claimed_at < now() - interval '3 minutes');
  select count(*) into v_lab from public.hub_eval_results r join public.hub_eval_runs u on u.id = r.run_id
   where u.status in ('queued', 'running') and (r.status = 'pending' or (r.status = 'running' and r.claimed_at < now() - interval '4 minutes'));
  select count(*) into v_jobs from public.hub_card_jobs j where j.status = 'pending' or (j.status = 'running' and j.claimed_at < now() - interval '4 minutes');
  -- H7b: a «تعلّم:» the router's call missed
  v_jobs := v_jobs + (select count(*) from public.hub_teach_jobs t where t.status = 'pending' or (t.status = 'running' and t.claimed_at < now() - interval '4 minutes'));
  select count(*) into v_alerts from public.hub_alerts a where a.kind in ('flagged_wrong', 'spike') and a.sent_at is null and a.acknowledged_at is null and not a.is_test;
  -- the credit hold (29 Nov 2026): a notice due (held / recovered) or a probe due
  v_alerts := v_alerts + (select count(*) from public.hub_credit_holds h
                           where h.released_at is null and not h.is_test
                             and (h.held_notified_at is null or (h.recovered_at is not null and h.recovered_notified_at is null)
                                  or (h.recovered_at is null and coalesce(h.last_probe_at, h.started_at) <= now() - interval '30 minutes')));
  -- S2: a comment the inbound call missed, or a stuck one
  v_due := v_due + (select count(*) from public.hub_comments c where (c.state = 'new' and c.received_at <= now() - interval '20 seconds')
                                                                  or (c.state = 'processing' and c.claimed_at < now() - interval '3 minutes' and c.attempts < 3));
  if v_due + v_lab + v_jobs + v_alerts > 0 then v_req := internal.hub_agent_post('sweep'); end if;
  return jsonb_build_object('ok', true, 'due', v_due, 'lab', v_lab, 'jobs', v_jobs, 'alerts', v_alerts, 'request', v_req);
end;
$$;
