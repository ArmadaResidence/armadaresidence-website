// «صوت الموظفين» (30 Dec 2026 — docs/your-voice/SPEC.md): the data calls of /voice and of the comment reader's key screen (/voice-key).
// Nothing here ever carries an answer or a comment: the database gives none before a round is closed, and closing comes with
// the next session. Of an open round the system admin alone gets the participation, taken at most once an hour. A card's codes come back once from voiceCards.issue and live in the open dialog's memory only.
import { supabase } from './supabase';
import * as api from './api';
import { withTimeout } from './errors';
import { longDate, monthTitle, countWord, type CountNoun } from './format';
import type { WrappedKey } from '../../../src/lib/voice-crypto';

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await withTimeout(Promise.resolve(supabase.rpc(fn, args)));
  if (error) api.fail(error, fn);
  return data as T;
}

export type Names = { ar: string; en?: string };
export interface VoiceBranch { key: string; names: Names }
export interface Target { id: string; kind: 'management' | 'department' | 'supervisor'; branch: string | null; names: Names; sort: number }
export interface Reader { id: string; title: Names; name: string | null; active: boolean; has_key: boolean; me: boolean }
export interface Setup {
  can_edit: boolean;
  system_admin: boolean;
  branches: VoiceBranch[];
  targets: Target[];
  colleagues: Record<string, string[]>;
  contact: Names | null;
  readers: Reader[];
  /** the system admin alone: the accounts that may be named a reader */
  staff: { user_id: string; name: string; email: string }[] | null;
}
export type RoundType = 'short' | 'full';
export interface Round {
  id: string;
  test: boolean;
  date: string;
  type: RoundType;
  state: 'draft' | 'scheduled' | 'running' | 'stopped' | 'closed';
  armed: boolean;
  opens_at: string;
  closes_at: string;
  cards: Record<string, number>;
  comments: boolean | null;
  /** used cards per branch: only after the round has stopped (Ahmed, 30 Dec 2026) */
  used: Record<string, number> | null;
  /** who opens this round's comments: the title the staff page shows and the account behind it (an armed round) */
  readers: RoundReader[] | null;
}
export interface RoundReader { title: Names; name: string | null }
export const readersText = (list: RoundReader[]): string => list.map((r) => `${r.title.ar} (حساب ${r.name ?? 'محذوف'})`).join(' و');
export interface Rounds {
  can_edit: boolean;
  system_admin: boolean;
  now: string;
  branches: VoiceBranch[];
  rounds: Round[];
  missing: { supervisors: string[]; colleagues: string[]; contact: boolean; reader_key: boolean; readers_without_key: number };
  /** the readers who have a key now: they are frozen into the next armed round */
  readers: RoundReader[];
  /** null while a round is open */
  wrong_codes_24h: number | null;
}
/** the participation of an open round (Ahmed, 1 Jan 2027): as it was last taken, at most once an hour */
export interface Participation {
  taken_at: string;
  total: number;
  /** both branches together; null when only one branch has cards (it would be that branch's own number) */
  used: number | null;
  /** fewer than 5 in the whole round */
  few: boolean;
  /** per branch a yes or a no, never a number */
  five_or_more: Record<string, boolean>;
}
export interface IssuedCards { branch: string; codes: string[] }
export interface MyKey { reader: boolean; title?: Names; has_key?: boolean; created_at?: string | null; public_key?: string | null; wrapped_pass?: WrappedKey | null; wrapped_recovery?: WrappedKey | null; readers?: (RoundReader & { has_key: boolean })[] | null }

export const setup = () => call<Setup>('voice_setup');
export const targetSave = (t: { id: string | null; kind: Target['kind']; branch: string | null; names: Names; active?: boolean }) =>
  call<{ ok: boolean; id: string; previous: { id: string; kind: Target['kind']; branch: string | null; names: Names; active: boolean } | null }>('voice_target_save', { p_id: t.id, p_kind: t.kind, p_branch: t.branch, p_names: t.names, p_active: t.active ?? true });
export const colleaguesSet = (branch: string, names: string[]) => call<{ ok: boolean; count: number }>('voice_colleagues_set', { p_branch: branch, p_names: names });
export const contactSet = (c: Names | null) => call<{ ok: boolean; previous: Names | null }>('voice_contact_set', { p_contact: c });
export const readerSave = (user: string, title: Names) => call<{ ok: boolean; id: string }>('voice_reader_save', { p_user: user, p_title: title });
export const readerRemove = (id: string) => call<{ ok: boolean }>('voice_reader_remove', { p_id: id });

export const rounds = () => call<Rounds>('voice_rounds');
export const roundSave = (id: string | null, date: string, type: RoundType, test: boolean) => call<{ ok: boolean; round: Round }>('voice_round_save', { p_id: id, p_date: date, p_type: type, p_test: test });
export const cardsIssue = (id: string, counts: Record<string, number>) => call<{ ok: boolean; round: Round; cards: IssuedCards[] }>('voice_cards_issue', { p_round: id, p_counts: counts });
export const roundArm = (id: string, withoutComments: boolean) => call<{ ok: boolean; round: Round }>('voice_round_arm', { p_round: id, p_without_comments: withoutComments });
export const roundDisarm = (id: string) => call<{ ok: boolean; round: Round }>('voice_round_disarm', { p_round: id });
export const roundExtend = (id: string, hours: number) => call<{ ok: boolean; round: Round }>('voice_round_extend', { p_round: id, p_hours: hours });
export const participation = (id: string) => call<Participation>('voice_participation', { p_round: id });
export const roundDelete = (id: string) => call<{ ok: boolean }>('voice_round_delete', { p_round: id });

export const myKey = () => call<MyKey>('voice_me');
export const keyCreate = (k: { public_key: string; wrapped_pass: WrappedKey; wrapped_recovery: WrappedKey }) =>
  call<{ ok: boolean }>('voice_key_create', { p_public_key: k.public_key, p_wrapped_pass: k.wrapped_pass, p_wrapped_recovery: k.wrapped_recovery });
export const keyRewrap = (w: WrappedKey) => call<{ ok: boolean }>('voice_key_rewrap', { p_wrapped_pass: w });

// ── words ──
export const TYPE: Record<RoundType, string> = { short: 'قصيرة', full: 'كاملة' };
export const STATE: Record<Round['state'], string> = { draft: 'مسودة', scheduled: 'جاهزة', running: 'مفتوحة الآن', stopped: 'انتهت', closed: 'مغلقة' };
export const CARD: CountNoun = { zero: 'بلا بطاقات', one: 'بطاقة واحدة', two: 'بطاقتان', few: 'بطاقات', many: 'بطاقة', gen: 'بطاقة' };
export const NAME: CountNoun = { zero: 'لا أسماء', one: 'اسم واحد', two: 'اسمان', few: 'أسماء', many: 'اسمًا', gen: 'اسم' };
export const HOUR: CountNoun = { zero: 'لا ساعات', one: 'ساعة واحدة', two: 'ساعتين', few: 'ساعات', many: 'ساعة', gen: 'ساعة' };
export const cardsWord = (n: number) => countWord(n, CARD);
/** Full in January, April, July and October */
export const typeOf = (date: string): RoundType => ([1, 4, 7, 10].includes(Number(date.slice(5, 7))) ? 'full' : 'short');
export const roundName = (r: { date: string; test?: boolean }): string => `${r.test ? 'جولة تجريبية — ' : 'جولة '}${monthTitle(r.date)}`;
/** «الجمعة 1 يناير 2027», its parts never parted by a line break */
export const solidDate = (iso: string): string => longDate(iso).replace(/ /g, '\u00a0');
/** «Friday, 1 January 2027» as the staff page writes it; day, month and year never parted by a line break */
export function solidDateEn(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const part = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...o, timeZone: 'UTC' }).format(d);
  return `${part({ weekday: 'long' })}, ${d.getUTCDate()}\u00a0${part({ month: 'long' })}\u00a0${d.getUTCFullYear()}`;
}
export const branchName = (list: VoiceBranch[], key: string): string => list.find((b) => b.key === key)?.names.ar ?? key;
export const total = (c: Record<string, number>): number => Object.values(c).reduce((a, b) => a + b, 0);
/** the end as staff read it: «11:59 مساءً» of the last day it is open */
export function endText(r: Round): string {
  const { day, clock } = riyadhClock(new Date(new Date(r.closes_at).getTime() - 60_000));
  return `${clock}${day === r.date ? '' : ` يوم ${longDate(day)}`}`;
}
/** «3:05 مساءً» in Riyadh */
export const clockText = (ts: string): string => riyadhClock(new Date(ts)).clock;
function riyadhClock(at: Date): { day: string; clock: string } {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(at);
  const p = (k: string) => parts.find((x) => x.type === k)?.value ?? '';
  const h = Number(p('hour')) % 24;
  return { day: `${p('year')}-${p('month')}-${p('day')}`, clock: `${h % 12 || 12}:${p('minute')} ${h < 12 ? 'صباحًا' : 'مساءً'}` };
}
/** pasted names, one per line: trimmed, each once */
export const nameLines = (text: string): string[] => [...new Set(text.split(/\r?\n/).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean))];

/** what the QR opens: the code after «#», so it never reaches a server log */
export const SITE = 'https://armadaresidence.com';
export const cardUrl = (code: string): string => `${SITE}/your-voice/#${code}`;
export const shownCode = (code: string): string => code.replace(/(.{4})(?=.)/g, '$1-');
