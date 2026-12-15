-- AI assistants as named first-touch sources (Ahmed, 15 Dec 2026 in chat — DECISIONS.md 2026-12-15
-- «AI assistants as first-touch sources»).
--
-- 1. internal.visit_ai_assistant(value, bare): the AI assistant a utm_source value or a referrer host names, or NULL.
--    Lower-cased and trimmed; a host matches exactly or as a subdomain — never as a substring; with bare = true (a
--    utm_source) the assistant's bare name matches too (chatgpt, gemini, perplexity, copilot, claude, deepseek).
--      chatgpt.com, chat.openai.com → ai_chatgpt   gemini.google.com → ai_gemini   perplexity.ai → ai_perplexity
--      copilot.microsoft.com → ai_copilot          claude.ai → ai_claude           chat.deepseek.com → ai_deepseek
-- 2. internal.visit_source: an AI utm_source is read right after the Google free link and BEFORE the Google / Meta /
--    social utm rules; an AI referrer host is read after the ad click IDs (a gclid / gbraid / wbraid still means Google)
--    and BEFORE the search-engine and social referrer rules (gemini.google.com is never «بحث مجاني»). Everything else
--    reads as before: staff-entered → dashboard, no visit → unknown, any other utm_source shown as itself.
-- The source is computed from the stored visit, so past bookings re-classify by themselves; nothing is written.

create function internal.visit_ai_assistant(p_value text, p_bare boolean) returns text
language sql immutable set search_path = '' as $$
  select case
    when v is null or v = '' then null
    when v ~ '(^|\.)(chatgpt\.com|chat\.openai\.com)$' or (p_bare and v = 'chatgpt') then 'ai_chatgpt'
    when v ~ '(^|\.)gemini\.google\.com$' or (p_bare and v = 'gemini') then 'ai_gemini'
    when v ~ '(^|\.)perplexity\.ai$' or (p_bare and v = 'perplexity') then 'ai_perplexity'
    when v ~ '(^|\.)copilot\.microsoft\.com$' or (p_bare and v = 'copilot') then 'ai_copilot'
    when v ~ '(^|\.)claude\.ai$' or (p_bare and v = 'claude') then 'ai_claude'
    when v ~ '(^|\.)chat\.deepseek\.com$' or (p_bare and v = 'deepseek') then 'ai_deepseek'
  end
  from (select lower(btrim(p_value)) as v) x
$$;
revoke execute on function internal.visit_ai_assistant(text, boolean) from public, anon, authenticated;

create or replace function internal.visit_source(p_visit jsonb, p_source text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_source = 'dashboard' then 'dashboard'
    when p_visit is null then 'unknown'
    when nullif(p_visit ->> 'utm_source', '') is not null then
      case
        -- Google's free booking links (10 Dec 2026): their own source, never counted as paid Google
        when lower(btrim(p_visit ->> 'utm_source')) = 'google' and lower(btrim(coalesce(p_visit ->> 'utm_medium', ''))) = 'free_booking_link' then 'google_free'
        -- AI assistants (15 Dec 2026): before the Google / Meta / social rules
        when internal.visit_ai_assistant(p_visit ->> 'utm_source', true) is not null then internal.visit_ai_assistant(p_visit ->> 'utm_source', true)
        when lower(p_visit ->> 'utm_source') ~ '^(google|adwords|gads|google_ads|googleads|youtube)' then 'google'
        when lower(p_visit ->> 'utm_source') ~ '^(meta|facebook|fb|instagram|ig|messenger)' then 'meta'
        when lower(p_visit ->> 'utm_source') ~ '^(snapchat|snap)' then 'snapchat'
        when lower(p_visit ->> 'utm_source') ~ '^(tiktok|tt)$' or lower(p_visit ->> 'utm_source') like 'tiktok%' then 'tiktok'
        when lower(p_visit ->> 'utm_source') ~ '^(whatsapp|wa)$' then 'whatsapp'
        when lower(p_visit ->> 'utm_source') ~ '^(email|e-mail|newsletter|resend|mail)$' then 'email'
        else 'utm:' || left(lower(btrim(p_visit ->> 'utm_source')), 60)
      end
    when (p_visit ->> 'gclid') = 'true' or (p_visit ->> 'gbraid') = 'true' or (p_visit ->> 'wbraid') = 'true' then 'google'
    when (p_visit ->> 'fbclid') = 'true' then 'meta'
    when (p_visit ->> 'ttclid') = 'true' then 'tiktok'
    when (p_visit ->> 'sccid') = 'true' then 'snapchat'
    -- AI assistants by the referrer host (15 Dec 2026): before the search-engine and social referrer rules
    when internal.visit_ai_assistant(p_visit ->> 'referrer', false) is not null then internal.visit_ai_assistant(p_visit ->> 'referrer', false)
    when nullif(p_visit ->> 'referrer', '') is not null then
      case
        when p_visit ->> 'referrer' ~ '(^|\.)(google|bing|yahoo|duckduckgo|yandex|ecosia|baidu)\.' then 'search'
        when p_visit ->> 'referrer' ~ '(^|\.)(facebook|instagram|fb|messenger)\.(com|me)$' then 'meta'
        when p_visit ->> 'referrer' ~ '(^|\.)snapchat\.com$' then 'snapchat'
        when p_visit ->> 'referrer' ~ '(^|\.)tiktok\.com$' then 'tiktok'
        when p_visit ->> 'referrer' ~ '(^|\.)(x\.com|t\.co|twitter\.com)$' then 'x'
        when p_visit ->> 'referrer' ~ '(^|\.)(whatsapp\.com|wa\.me)$' then 'whatsapp'
        else 'referral'
      end
    else 'direct'
  end
$$;
