-- NEVER ON PRODUCTION since 1 Jan 2027: a real round has cards and answers, and this file deletes them for good.
-- Undo of 20261230140000_your_voice (docs/your-voice/SPEC.md §12): every object of «صوتك» goes, everything else stays as it was.
-- It deletes the rounds, cards, answers and comments for good. On production: copy it into a NEW migration (an applied
-- migration is never edited), dry run, push. The entries of «السجل» about the set-up stay: they are the record of who did what
-- and hold no answer, code or colleague's name.
-- Tested on the local database after the SQL tests: scripts/your-voice-undo-check.sh (server-checks.yml).
begin;
set local lock_timeout = '10s';
do $$
declare f record;
begin
  -- the rounds' guard refuses a started round; the undo is the one exception
  if to_regclass('internal.voice_rounds') is not null then drop trigger if exists voice_rounds_guard on internal.voice_rounds; end if;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname like 'voice\_%' and n.nspname in ('internal', 'public') loop
    execute format('drop function %s cascade', f.sig);
  end loop;
end $$;
drop table if exists internal.voice_comments, internal.voice_inbox, internal.voice_answers, internal.voice_cards, internal.voice_rounds, internal.voice_wrong_codes,
  internal.voice_texts, internal.voice_scales, internal.voice_questions, internal.voice_sections, internal.voice_readers, internal.voice_settings, internal.voice_colleagues,
  internal.voice_targets, internal.voice_branches;
delete from vault.secrets where name = 'voice_card_key';
delete from public.staff_permissions where section = 'voice';
delete from public.sections where key = 'voice';
commit;
