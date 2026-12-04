#!/usr/bin/env node
// Guest data guard (Ahmed, 4 Dec 2026 — DECISIONS.md 2026-12-04 «Git history left as is; guest data guard»).
// Blocks a commit whose staged text ADDS a Saudi mobile number (05…, 9665…, +9665…, 009665…) or a booking reference in
// our real format (AR-YYYYMMDD-XXXX) that is not on the allowlist: the official numbers of content/contact.json, the known
// fake test numbers, and the known test / sample references (scripts/guest-data-allow.json). A reference dated 2090 or
// later is fake by construction. Only ADDED lines are judged, so the older text the repository already holds never
// blocks a commit. It never prints a value it refuses — only the file, the line and the kind.
//
//   node scripts/guest-data-guard.mjs --staged         .githooks/pre-commit (git diff --cached)
//   node scripts/guest-data-guard.mjs --message <file>  .githooks/commit-msg (the commit message)
//   node scripts/guest-data-guard.mjs                   the self-test (FAST_CHECKS): the rules on synthetic samples
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const contact = readFileSync(join(ROOT, 'content/contact.json'), 'utf8');
const allow = JSON.parse(readFileSync(join(ROOT, 'scripts/guest-data-allow.json'), 'utf8'));

/** the official numbers: every +9665… in content/contact.json (public on the website) */
const OFFICIAL = new Set([...contact.matchAll(/\+966\s?5[\d\s]{8,11}/g)].map((m) => sub(m[0])).filter(Boolean));
const FAKE_PHONES = new Set(allow.phones.map(sub));
const FAKE_PREFIXES = allow.fake_prefixes;
const TEST_REFS = new Set(allow.refs);

export const PHONE_RE = /(?<![\d+])(?:\+966|00966|966|0)[\s-]?5\d(?:[\s-]?\d){7}(?!\d)/g;
export const REF_RE = /\bAR-(\d{4})(\d{4})-[A-Z2-9]{4}\b/g;

/** the 9-digit subscriber number (5XXXXXXXX) of any written form */
function sub(s) {
  const d = String(s).replace(/\D/g, '');
  const n = d.slice(-9);
  return /^5\d{8}$/.test(n) ? n : null;
}

export function phoneAllowed(s) {
  const n = sub(s);
  if (!n) return true;
  return OFFICIAL.has(n) || FAKE_PHONES.has(n) || FAKE_PREFIXES.some((p) => n.startsWith(p));
}
export function refAllowed(ref) {
  const y = Number(ref.slice(3, 7));
  return y >= 2090 || TEST_REFS.has(ref);
}

/** the refused values of one text, as kinds only */
export function scan(text) {
  const hits = [];
  for (const m of text.matchAll(PHONE_RE)) if (!phoneAllowed(m[0])) hits.push('phone');
  for (const m of text.matchAll(REF_RE)) if (!refAllowed(m[0])) hits.push('booking reference');
  return hits;
}

const HELP = [
  'Real guest data must never enter the repository, a commit message or a report (CLAUDE.md §14).',
  'Write «booking 1–N» or a count instead of a booking reference, and «[removed]» instead of a phone number.',
  'For a test, use a fake value: a reference dated 2099 (AR-20991231-QARF) or a number like +966500000001.',
  'A new FAKE test value may be added to scripts/guest-data-allow.json — never a real guest\'s.',
];

function report(found) {
  console.error('\n✗ guest data guard: the staged text contains guest data');
  for (const f of found) console.error(`  ${f.where} — ${f.kind}`);
  console.error('');
  for (const l of HELP) console.error('  ' + l);
  process.exit(1);
}

const args = process.argv.slice(2);
if (args[0] === '--staged') {
  const diff = execFileSync('git', ['diff', '--cached', '-U0', '--no-color', '--no-ext-diff'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const found = [];
  let file = '';
  let line = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++ ')) { file = l.slice(4).replace(/^b\//, ''); continue; }
    const h = l.match(/^@@ -\S+ \+(\d+)/);
    if (h) { line = Number(h[1]); continue; }
    if (l.startsWith('+')) {
      for (const kind of scan(l.slice(1))) found.push({ where: `${file}:${line}`, kind });
      line++;
    }
  }
  if (found.length) report(found);
  console.log('guest data guard: no guest phone number or booking reference in the staged changes');
} else if (args[0] === '--message') {
  const msg = readFileSync(args[1], 'utf8').split('\n').filter((l) => !l.startsWith('#')).join('\n');
  const found = scan(msg).map((kind) => ({ where: 'commit message', kind }));
  if (found.length) report(found);
} else {
  // the self-test: synthetic values only
  let fail = 0;
  const check = (ok, name) => { if (!ok) fail++; console.log(`${ok ? '✓' : '✗'} ${name}`); };
  const officialOne = [...OFFICIAL][0];
  check(OFFICIAL.size >= 4, 'the official numbers are read from content/contact.json');
  check(scan(`+966${officialOne}`).length === 0 && scan(`0${officialOne}`).length === 0, 'an official number passes in any form');
  check(scan('+966 50 000 0001 and 0500000002 and 00966500600123').length === 0, 'the known fake test numbers pass');
  check(scan('call 05' + '98765432').join() === 'phone', 'an unknown 05… number is refused');
  check(scan('+9665' + '98765432').join() === 'phone', 'an unknown +9665… number is refused');
  check(scan('9665' + '98765432').join() === 'phone', 'an unknown 9665… number is refused');
  check(scan('+966 59 ' + '876 5432').join() === 'phone', 'a spaced number is refused');
  check(scan('GA4 property 541626231, id 12345059876543210').length === 0, 'a bare 9-digit id or a longer digit run is not a phone');
  check(scan('AR-20991231-QARF').length === 0, 'a reference dated 2099 passes');
  check(scan('AR-2026' + '1205-K7MQ').join() === 'booking reference', 'an unknown 2026 reference is refused');
  check(allow.refs.every((r) => scan(r).length === 0), 'every listed test / sample reference passes');
  check(scan('AR-YYYYMMDD-XXXX and booking 1–6 and [removed]').length === 0, 'placeholders pass');
  if (fail) { console.error(`\n${fail} guest-data-guard check(s) failed`); process.exit(1); }
  console.log('\nguest-data-guard: all checks passed');
}
