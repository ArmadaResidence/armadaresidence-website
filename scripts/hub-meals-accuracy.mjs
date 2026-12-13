// Meal plans in the chat (Ahmed, 7 Dec 2026): the assistant's total must equal the website form's for the same inputs.
// READ-ONLY — only the public RPCs the website itself calls (quote_stay, meal_plans_quote, site_room_catalog) with the
// publishable key; nothing is written, nothing is sent.
//   the FORM's arguments  = src/lib/booking-form.ts quoteParams / runPlans (the plan code, room_only by default; the children
//                           and their ages only with meals; meal_plans_quote with the ages only once all are known)
//   the ASSISTANT's       = the real code: adapter/index.ts dashboardAdapter (mealPlans, quote) fed by booking.ts mealEff
//                           and meals.ts (offered, legacy) — exactly as engine.ts quoteCards / stayPlans call them
// Samples per branch: a 2026 stay, a 2027 stay (every plan offered), a stay across 31 Dec, full board with children of
// different ages, a guest who declines meals; a plan switched off and a plan discount are compared whenever production has
// one (else covered by supabase/tests/guest_hub_meal_plans.sql A6 / A7 and scripts/hub-meals-check.mjs).
// Target: --production (the live database, the deliberate read-only check), else a preview branch through the environment
// (HUB_BRANCH_URL + HUB_BRANCH_ANON, in memory only); a production URL without --production is refused.
//   node scripts/hub-meals-accuracy.mjs --production
import { readFileSync } from 'node:fs';
import { dashboardAdapter } from '../supabase/functions/_shared/hub/adapter/index.ts';
import { mealEff } from '../supabase/functions/_shared/hub/booking.ts';
import { legacy, offered } from '../supabase/functions/_shared/hub/meals.ts';

const PROD_REF = 'wwzxwettsuwtakwwbfly';
const production = process.argv.includes('--production');
let url, key;
if (production) {
  const env = Object.fromEntries(readFileSync('.env', 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
  url = env.SUPABASE_URL; key = env.SUPABASE_ANON_KEY;
  if (!url?.includes(PROD_REF) || !key) throw new Error('production URL / publishable key missing');
} else {
  url = process.env.HUB_BRANCH_URL; key = process.env.HUB_BRANCH_ANON;
  if (!url || !key) { console.error('refused: name a preview branch (HUB_BRANCH_URL + HUB_BRANCH_ANON) or pass --production'); process.exit(2); }
  if (url.includes(PROD_REF)) { console.error('refused: the production project needs --production'); process.exit(2); }
}

async function rpc(fn, body) {
  const r = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${fn} ${r.status}`);
  return r.json();
}
const adapter = dashboardAdapter(rpc);

// the form (booking-form.ts): the plan cards and the quote
async function formPlans(s) {
  const r = await rpc('meal_plans_quote', { p_branch: s.branch, p_check_in: s.check_in, p_check_out: s.check_out, p_adults: Math.max(1, s.adults),
    p_children: s.children, p_children_ages: s.children > 0 ? s.ages : null });
  return (r?.ok && r?.prices !== false ? r.plans ?? [] : []).filter((x) => x.ok).map((x) => x.plan);
}
async function formTotal(s, plan) {
  const meals = plan !== 'room_only';
  const q = await rpc('quote_stay', { p_branch: s.branch, p_room: s.room, p_check_in: s.check_in, p_check_out: s.check_out, p_adults: s.adults,
    p_children: meals ? s.children : 0, p_children_ages: meals && s.children > 0 ? s.ages : null, p_extra_beds: 0, p_breakfast: plan });
  const t = Number(q?.quote?.total);
  return Number.isFinite(t) && t > 0 ? t : null;
}
// the assistant (engine.ts): stayPlans → the mode; the draft's fields → mealEff → quoteCards
async function assistant(s, choice) {
  const list = await adapter.mealPlans({ branch: s.branch, check_in: s.check_in, check_out: s.check_out, adults: s.adults, children: s.children, child_ages: s.ages });
  const mode = !list ? 'legacy' : offered(list).length === 0 ? 'none' : legacy(list) ? 'legacy' : 'plans';
  const f = { branch: s.branch, room_type: s.room, adults: s.adults, children: s.children, child_ages: s.ages };
  if (choice === 'room_only') f.breakfast = 'without';
  else if (mode === 'legacy') f.breakfast = 'with';
  else { f.breakfast = 'with'; f.meal_plan = choice; f._plans = offered(list).map((x) => ({ c: x.code, ar: x.name_ar, en: x.name_en })); }
  const eff = mealEff(f);
  const q = await adapter.quote({ branch: s.branch, room_type: s.room, check_in: s.check_in, check_out: s.check_out, adults: s.adults,
    children: s.children, child_ages: eff === 'without' ? null : s.ages, extra_beds: 0, breakfast: eff });
  return { mode, offered: ['room_only', ...offered(list).map((x) => x.code)], eff, total: q.kind === 'quote' ? q.total : null, kind: q.kind };
}

const rows = [];
let fail = 0;
const catalog = await rpc('site_room_catalog', {});
for (const branch of ['airport-road', 'shafa-road']) {
  const room = (catalog ?? []).find((r) => r.branch === branch && !r.hidden && (r.on_site ?? true) && Number(r.capacity ?? 2) >= 2 && !/accessible/.test(String(r.slug ?? r.key)));
  const slug = room?.slug ?? room?.key;
  if (!slug) { console.error(`${branch}: no room type`); fail++; continue; }
  const samples = [
    { name: 'a 2026 stay', check_in: '2026-12-20', check_out: '2026-12-22', children: 0, ages: null, choices: 'all' },
    { name: 'a 2027 stay', check_in: '2027-03-10', check_out: '2027-03-12', children: 0, ages: null, choices: 'all' },
    { name: 'across 31 Dec', check_in: '2026-12-31', check_out: '2027-01-02', children: 0, ages: null, choices: 'all' },
    { name: 'full board, children 4 / 9 / 14', check_in: '2027-03-10', check_out: '2027-03-12', children: 3, ages: [4, 9, 14], choices: ['full_board'] },
    { name: 'declines meals (2 children)', check_in: '2027-03-10', check_out: '2027-03-12', children: 2, ages: null, choices: ['room_only'] },
  ];
  for (const x of samples) {
    const s = { ...x, branch, room: slug, adults: 2 };
    const fp = await formPlans(s);
    const a0 = await assistant(s, 'room_only');
    const sameSet = a0.mode === 'legacy' ? fp.every((p) => ['room_only', 'bed_and_breakfast'].includes(p)) : JSON.stringify(fp) === JSON.stringify(a0.offered);
    if (!sameSet) fail++;
    rows.push({ branch, sample: x.name, plan: '(offered)', form: fp.join(' '), assistant: `${a0.mode}: ${a0.offered.join(' ')}`, equal: sameSet });
    // 13 Dec 2026 (Ahmed): only the plans the form offers for this stay are compared — a plan switched off at the branch (or
    // closed by a period, or unpriced) is no difference; the assistant offering one the form does not is (the set above)
    const choices = x.choices === 'all' ? fp : x.choices;
    for (const plan of choices) {
      if (!fp.includes(plan)) {
        rows.push({ branch, sample: x.name, plan, form: '—', assistant: '—', equal: 'n/a — not offered by the form' });
        continue;
      }
      const formT = await formTotal(s, plan);
      const a = await assistant(s, plan);
      const eq = formT !== null && a.total !== null && Math.abs(formT - a.total) < 0.005;
      if (!eq && !(formT === null && a.total === null)) fail++;
      rows.push({ branch, sample: x.name, plan, form: formT, assistant: `${a.total} (${a.eff})`, equal: formT === null && a.total === null ? 'n/a — no rate' : eq });
    }
  }
}
console.table(rows);
console.log(fail ? `FAIL: ${fail} difference(s)` : 'PASS: every assistant total = the form total; the offered plans match');
process.exit(fail ? 1 : 0);
