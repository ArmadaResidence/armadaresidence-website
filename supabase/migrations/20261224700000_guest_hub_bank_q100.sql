-- Guest Hub — the lab item q100 («أبغى غرفة بجاكوزي ليلة الخميس») follows Ahmed's rule of 30 Nov 2026: dates from relative words
-- are confirmed first (his answer of 24 Dec 2026, option A — DECISIONS.md 2026-12-24; tests/hub-bank/corrections.json).
-- The bank only: no assistant text, mode, audience, licence or switch changes. The UPDATE names the row's old expectation.

update public.hub_test_items
   set expect = '{"action": "ask", "state": "collecting", "must_include": ["هل هذا صحيح؟"]}'::jsonb
 where key = 'q100' and expect = '{"action": "answer", "cards": ["k-shafa-jacuzzi-balcony"], "state": "collecting"}'::jsonb;

do $chk$
begin
  if not exists (select 1 from public.hub_test_items where key = 'q100' and expect ->> 'action' = 'ask') then
    raise exception 'guest_hub_bank_q100: the item was not changed';
  end if;
end
$chk$;
