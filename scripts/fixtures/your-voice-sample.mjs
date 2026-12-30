// Invented data for the checks of «صوتك» (30 Dec 2026): what voice_open answers for one card, built from the migration's own
// seed — the questions, scales, sections and departments the first round really asks —, with invented positions, names and
// contact. Used by scripts/your-voice-check.mjs and the screenshots; never a real name, code or contact.
import { readFileSync } from 'node:fs';

const MIGRATION = 'supabase/migrations/20261230140000_your_voice.sql';
export function seed() {
  const m = readFileSync(MIGRATION, 'utf8').match(/\$json\$([\s\S]*?)\$json\$/);
  return JSON.parse(m[1]);
}
const names = (r, at) => ({ ar: r[at], en: r[at + 1] });
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const CODE = 'QATESTCARD23';

/** type short | full; readers: [{ id, public_key, title }]; the options empty a part as an unfinished set-up would */
export function openAnswer({ type = 'short', date = '2027-01-01', test = false, readers = [], supervisors = true, colleagues = true, contact = true, oneDay = true, second = false } = {}) {
  const s = seed();
  const scales = {};
  for (const r of s.scales) {
    const [k, o] = r[0].split('.');
    (scales[k] ??= []).push({ key: o, names: names(r, 1) });
  }
  const at = type === 'full' ? 4 : 3;
  const sections = s.sections.map((c) => ({
    key: c[0], names: names(c, 1),
    questions: s.questions.filter((q) => q[at] === c[0] && (readers.length || q[2] !== 'comment') && (second || !q[5]))
      .map((q) => ({ key: q[0], target: q[1], type: q[2], names: names(q, 6), ...(q[2] === 'choice' ? { options: q[8].map((o) => ({ key: o[0], names: names(o, 1) })) } : {}) })),
  })).filter((c) => c.questions.length);
  const dept = [['الاستقبال', 'Reception'], ['التدبير الفندقي', 'Housekeeping'], ['المطعم والمقهى', 'Restaurant and café'], ['الصيانة', 'Maintenance'], ['المبيعات والتسويق', 'Sales and marketing'], ['الإدارة والمحاسبة', 'Administration and accounting']];
  const sup = [['مشرف الاستقبال', 'Reception supervisor'], ['مشرفة التدبير الفندقي', 'Housekeeping supervisor'], ['مدير المطعم', 'Restaurant manager']];
  return {
    state: 'ok', round: id(1), test, type, date, one_day: oneDay,
    branch: { key: 'airport-road', names: { ar: 'طريق المطار', en: 'Airport Road' } },
    scales, sections,
    targets: [
      ...dept.map((d, i) => ({ key: `department:${id(10 + i)}`, kind: 'department', names: { ar: d[0], en: d[1] } })),
      { key: 'management', kind: 'management', names: { ar: 'الإدارة العامة', en: 'General management' } },
      ...(supervisors && type === 'full' ? sup.map((d, i) => ({ key: `supervisor:${id(30 + i)}`, kind: 'supervisor', names: { ar: d[0], en: d[1] } })) : []),
    ],
    colleagues: colleagues ? ['سالم التجريبي', 'ليلى المثال', 'هادي النموذج'].map((name, i) => ({ key: `colleague:${id(50 + i)}`, name })) : [],
    readers, contact: contact ? { ar: 'مديرة الموارد البشرية (تحويلة 000)', en: 'the HR manager (ext. 000)' } : null,
  };
}
