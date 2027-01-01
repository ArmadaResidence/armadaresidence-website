-- Undo of 20270101400000_your_voice_participation (docs/your-voice/SPEC.md §12): the one function and the one table of that
-- migration go; it replaced no function, so there is none to restore. No round, card, answer or comment is touched: it can
-- be run while a round is open. On production: copy it into a NEW migration (an applied migration is never edited), dry run,
-- push. The entries of «السجل» stay: they say who looked and when, and hold no number.
-- NOT docs/your-voice/undo.sql: that one deletes the rounds and everything the staff sent.
-- Tested on the local database: scripts/your-voice-undo-check.sh (server-checks.yml).
begin;
set local lock_timeout = '3s';
drop function if exists public.voice_participation(uuid);
drop table if exists internal.voice_participation;
commit;
