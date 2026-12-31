/**
 * «صوتك»: the staff page's own module (docs/your-voice/SPEC.md §6). Everything the employee writes lives in this module's
 * memory until it is sent or the page is left: no cookie, no storage, no request but the two card functions. The code
 * arrives in the hash, is taken out of the address bar by the page's first script (your-voice.astro) and travels only in a
 * POST body. Nothing here logs.
 */
import { COMMENT_MAX, cryptoReady, sealComment, type ReaderKey } from './voice-crypto';

type Lang = 'ar' | 'en';
type Names = Partial<Record<string, string>>;
type Copy = Record<string, string> & { months: string[]; days: string[] };
interface Option { key: string; names: Names }
interface Question { key: string; target: string; type: 'agree' | 'quality' | 'freq' | 'choice' | 'comment' | 'thanks'; names: Names; options?: Option[] }
interface Section { key: string; names: Names; questions: Question[] }
interface Target { key: string; kind: 'management' | 'department' | 'supervisor'; names: Names }
interface Round {
  round: string;
  test: boolean;
  type: 'short' | 'full';
  date: string;
  one_day: boolean;
  branch: { key: string; names: Names };
  scales: Record<string, Option[]>;
  sections: Section[];
  targets: Target[];
  colleagues: { key: string; name: string }[];
  readers: (ReaderKey & { title: Names })[];
  contact: Names | null;
}
interface Reply extends Partial<Round> { state: string }

const root = document.getElementById('voice') as HTMLElement;
const copy = JSON.parse((document.getElementById('voice-copy') as HTMLElement).textContent || '{}') as Record<Lang, Copy>;
const origin = root.dataset.origin ?? '';
const apikey = root.dataset.key ?? '';

let lang: Lang = document.documentElement.lang === 'en' ? 'en' : 'ar';
let round: Round | null = null;
let code = '';
/** the code this round was opened with */
let opened = '';
/** 'card' | 'notice' | 0…n-1 (a section) | 'done' */
let screen: 'card' | 'notice' | 'done' | number = 'card';
let steps: Section[] = [];
/** `${target}|${question}` → the option's key; '' = «لا ينطبق», which is never sent */
let answers = new Map<string, string>();
let comments = new Map<string, string>();
let departments = new Set<string>();
/** null = not chosen yet, '' = «لا ينطبق» */
let supervisor: string | null = null;
let colleague = '';
let busy = false;
/** a send was tried and its answer never came: the card may already be used by it */
let lost = false;
let message = '';

const t = (key: string, vars: Record<string, string | number> = {}): string => nb(copy[lang][key].replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? '')));
/** a number never stands alone at a line's end */
const nb = (s: string): string => s.replace(/(\d) (?=\S)/g, '$1\u00a0');
const name = (n: Names | null | undefined): string => nb(n?.[lang] || n?.ar || '');
function dateText(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const c = copy[lang];
  return (c.date as string).replace('{day}', c.days[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]).replace('{d}', String(d)).replace('{month}', c.months[m - 1]).replace('{y}', String(y)).replace(/ /g, '\u00a0');
}

type Child = Node | string | null | false | undefined;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'checked' || k === 'value' || k === 'disabled') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c) el.append(c);
  return el;
}

// ───────────── the network: two POSTs, no cookie, no referrer ─────────────
async function call(fn: string, body: unknown): Promise<Reply> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 25_000);
  try {
    const r = await fetch(`${origin}/rest/v1/rpc/${fn}`, {
      // text/plain: the function reads the body itself, so nothing on the way quotes it in a log
      method: 'POST', headers: { apikey, 'Content-Type': 'text/plain' }, body: JSON.stringify(body),
      credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: stop.signal,
    });
    if (!r.ok) return { state: 'error' };
    const j = (await r.json()) as Reply;
    return j && typeof j.state === 'string' ? j : { state: 'error' };
  } catch {
    return { state: 'error' };
  } finally {
    clearTimeout(timer);
  }
}

const clean = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
const shown = (s: string): string => clean(s).replace(/(.{4})(?=.)/g, '$1-');

async function open(): Promise<void> {
  if (busy) return;
  if (!cryptoReady()) return say(t('unsupported'));
  if (clean(code).length < 12) return say(t('wrong'));
  // back to the card and on again: the same round, the answers kept
  if (round && opened === clean(code)) return go('notice');
  busy = true;
  message = '';
  render();
  const r = await call('voice_open', { p_code: clean(code) });
  busy = false;
  if (r.state !== 'ok') {
    message = r.state === 'not_started' && r.date ? t('not_started', { date: dateText(r.date) }) : t(r.state in { wrong: 1, ended: 1 } ? r.state : 'failed');
    return render('message');
  }
  round = r as Round;
  opened = clean(code);
  steps = round.sections
    .map((s) => ({ ...s, questions: s.questions.filter((q) => has(q)) }))
    .filter((s) => s.questions.length || s.key === 'last');
  if (!steps.some((s) => s.key === 'last')) steps.push({ key: 'last', names: { ar: copy.ar.send, en: copy.en.send }, questions: [] });
  reset();
  go('notice');
}
/** is there anything here for this question to be about? (an empty list simply leaves its part out) */
function has(q: Question): boolean {
  const r = round as Round;
  if (q.type === 'comment' && !r.readers.length) return false;
  if (q.target === 'colleague') return r.colleagues.length > 0;
  if (q.target === 'department' || q.target === 'supervisor' || q.target === 'management') return r.targets.some((x) => x.kind === q.target);
  return true;
}
function reset(): void {
  answers = new Map();
  comments = new Map();
  departments = new Set();
  supervisor = null;
  colleague = '';
  lost = false;
  message = '';
}
const targetOf = (q: Question): string => (q.target === 'workplace' || q.target === 'hotel' ? `${q.target}:${(round as Round).branch.key}` : q.target);

/** what would be sent now: only what is on the screens (a department unticked, another supervisor chosen: left out) */
function outgoing(): { a: { t: string; q: string; v: string }[]; c: { t: string; q: string; text: string }[] } {
  const live = (target: string): boolean => (target.startsWith('department:') ? departments.has(target) : target.startsWith('supervisor:') ? supervisor === target : true);
  const a = [...answers].filter(([k, v]) => v && live(k.split('|')[0])).map(([k, v]) => ({ t: k.split('|')[0], q: k.split('|')[1], v }));
  if (colleague) a.push({ t: colleague, q: 'thanks', v: '1' });
  const c = [...comments].filter(([k, v]) => v.trim() && live(k.split('|')[0])).map(([k, v]) => ({ t: k.split('|')[0], q: k.split('|')[1], text: v.trim() }));
  return { a: shuffle(a), c: shuffle(c) };
}
function shuffle<T>(x: T[]): T[] {
  for (let i = x.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [x[i], x[j]] = [x[j], x[i]];
  }
  return x;
}

async function send(): Promise<void> {
  if (busy || !round) return;
  const out = outgoing();
  if (!out.a.length && !out.c.length) return say(t('empty'));
  busy = true;
  message = '';
  render();
  let r: Reply = { state: 'error' };
  try {
    const sealed = [];
    for (const x of out.c) sealed.push({ t: x.t, q: x.q, c: await sealComment(x.text, round.round, round.readers) });
    r = await call('voice_submit', { p_code: clean(code), p_answers: out.a, p_comments: sealed });
  } catch {
    /* the comment could not be sealed: nothing was sent */
  }
  busy = false;
  if (r.state === 'ok') {
    code = '';
    opened = '';
    round = null;
    steps = [];
    reset();
    screen = 'done';
    history.replaceState({ voice: -2 }, '');
    return render('heading');
  }
  if (r.state === 'used') message = t(lost ? 'used_retry' : 'used');
  else if (r.state === 'ended') message = t('ended');
  else {
    if (r.state === 'error') lost = true;
    message = t('failed_send');
  }
  render('message');
}

// ───────────── moving between screens: the phone's Back is «السابق»; the history holds a number, nothing else ─────────────
const index = (): number => (screen === 'card' ? 0 : screen === 'notice' ? 1 : screen === 'done' ? -2 : screen + 2);
function go(to: typeof screen): void {
  screen = to;
  message = '';
  history.pushState({ voice: index() }, '');
  render('heading');
}
addEventListener('popstate', (e) => {
  // a card's link opened in this tab: hashchange below
  if (location.hash.length > 1) return;
  const i = (e.state as { voice?: number } | null)?.voice ?? 0;
  if (screen === 'done' || (!round && i > 0)) return;
  if (busy) return history.pushState({ voice: index() }, '');
  screen = i <= 0 ? 'card' : i === 1 ? 'notice' : Math.min(i - 2, steps.length - 1);
  message = '';
  render('heading');
});
const dirty = (): boolean => round !== null && (answers.size > 0 || [...comments.values()].some((x) => x.trim()) || colleague !== '');
addEventListener('beforeunload', (e) => {
  if (!dirty()) return;
  e.preventDefault();
  e.returnValue = '';
});
// a page kept in memory by the browser after it was left starts again, empty
addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
// another card scanned into the same tab
addEventListener('hashchange', () => {
  const c = clean(location.hash.slice(1));
  if (!location.hash) return;
  history.replaceState(history.state, '', location.pathname);
  if (!c || dirty() || busy) return;
  round = null;
  reset();
  code = c;
  screen = 'card';
  render('heading');
});

function say(m: string): void {
  message = m;
  render('message');
}
const messageLine = (): HTMLElement => h('p', { class: 'v-message', role: 'alert', tabindex: '-1', id: 'v-message', hidden: !message }, message);
const logo = root.querySelector('header') as HTMLElement;

// ───────────── the screens ─────────────
function heading(text: string, eyebrow?: string): HTMLElement {
  return h('div', { class: 'v-head' }, eyebrow && h('p', { class: 'v-eyebrow' }, eyebrow), h('h1', { tabindex: '-1', id: 'v-title' }, text));
}
function cardScreen(): Child[] {
  const input = h('input', {
    id: 'v-code', class: 'v-code', type: 'text', dir: 'ltr', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: 14, placeholder: 'XXXX-XXXX-XXXX',
    'aria-describedby': 'v-code-hint v-message', value: shown(code), disabled: busy,
    oninput: (e: Event) => {
      const el = e.target as HTMLInputElement;
      code = clean(el.value);
      // the hyphens follow only while typing at the end, so a correction in the middle keeps its place
      if (el.selectionStart === el.value.length) el.value = shown(code);
    },
  });
  return [
    heading(t('name')),
    h('p', { class: 'v-lead' }, t('card_intro')),
    h('form', { class: 'v-form', novalidate: true, onsubmit: (e: Event) => { e.preventDefault(); void open(); } },
      h('label', { for: 'v-code' }, t('code')), input, h('p', { class: 'v-hint', id: 'v-code-hint' }, t('code_hint')),
      messageLine(),
      h('button', { class: 'v-primary', type: 'submit', disabled: busy }, t(busy ? 'opening' : 'start'))),
  ];
}
function noticeScreen(): Child[] {
  const r = round as Round;
  const readers = r.readers.map((x) => name(x.title)).filter(Boolean);
  const lines = [
    r.one_day && t('one_day', { date: dateText(r.date) }), t('notice_phone'), t('notice_identity'), t('notice_results'),
    readers.length > 0 && t('notice_readers', { readers: readers.join(copy[lang].list as string) }), r.contact && t('notice_contact', { report_contact: name(r.contact) }),
  ];
  return [
    heading(t('notice_title'), name(r.branch.names)),
    h('ul', { class: 'v-notice' }, ...lines.filter(Boolean).map((x) => h('li', {}, x as string))),
    h('div', { class: 'v-actions' }, h('button', { class: 'v-primary', type: 'button', onclick: () => go(0) }, t('continue'))),
  ];
}

function radios(q: Question, target: string): HTMLElement {
  const id = `${target}|${q.key}`;
  const group = `q-${id.replace(/[^\w]/g, '-')}`;
  const scale = q.type !== 'choice';
  const options = q.type === 'choice' ? (q.options as Option[]) : (round as Round).scales[q.type];
  const one = (value: string, label: string, cls: string): HTMLElement =>
    h('label', { class: cls }, h('input', { type: 'radio', name: group, value, checked: answers.get(id) === value, onchange: () => { answers.set(id, value); refresh(); } }), h('span', {}, label));
  return h('fieldset', { class: 'v-q', 'data-q': q.key },
    h('legend', {}, name(q.names)),
    h('div', { class: scale ? 'v-scale' : 'v-choice', style: scale ? `--n:${options.length}` : false }, ...options.map((o) => one(o.key, name(o.names), 'v-opt'))),
    one('', t('na'), 'v-na'));
}
function commentField(q: Question, target: string, label = name(q.names)): HTMLElement {
  const id = `${target}|${q.key}`;
  const el = `c-${id.replace(/[^\w]/g, '-')}`;
  const count = h('span', { class: 'v-count', 'aria-hidden': 'true', dir: 'ltr' }, `${(comments.get(id) ?? '').length}/${COMMENT_MAX}`);
  const area = h('textarea', {
    id: el, rows: 3, maxlength: COMMENT_MAX, spellcheck: 'false', autocomplete: 'off', 'aria-describedby': `${el}-h`, value: comments.get(id) ?? '',
    oninput: (e: Event) => {
      const v = (e.target as HTMLTextAreaElement).value.slice(0, COMMENT_MAX);
      comments.set(id, v);
      count.textContent = `${v.length}/${COMMENT_MAX}`;
      refresh();
    },
  });
  return h('div', { class: 'v-comment', 'data-q': q.key }, h('label', { for: el }, label), h('p', { class: 'v-hint', id: `${el}-h` }, t('comment_hint')), area, count);
}
const field = (q: Question, target: string): HTMLElement => (q.type === 'comment' ? commentField(q, target) : radios(q, target));

/** the questions of a section, in their groups: the fixed ones, the management, one group per department, the supervisor */
function sectionScreen(i: number): Child[] {
  const r = round as Round;
  const s = steps[i];
  const last = i === steps.length - 1;
  const of = (target: string): Question[] => s.questions.filter((q) => q.target === target);
  const body: Child[] = [];
  for (const q of s.questions) if (['workplace', 'hotel', 'management', 'general'].includes(q.target)) body.push(field(q, targetOf(q)));

  const dept = of('department');
  if (dept.length) {
    const list = r.targets.filter((x) => x.kind === 'department');
    const groups = h('div', { class: 'v-groups' });
    const draw = () => groups.replaceChildren(...list.filter((x) => departments.has(x.key)).map((x) => h('section', { class: 'v-group', 'aria-label': name(x.names) }, h('h2', {}, name(x.names)), ...dept.map((q) => field(q, x.key)))));
    body.push(
      h('fieldset', { class: 'v-q' }, h('legend', {}, t('departments')),
        h('div', { class: 'v-chips' }, ...list.map((x) => h('label', { class: 'v-chip' },
          h('input', { type: 'checkbox', checked: departments.has(x.key), onchange: (e: Event) => { if ((e.target as HTMLInputElement).checked) departments.add(x.key); else departments.delete(x.key); draw(); refresh(); } }),
          h('span', {}, name(x.names)))))),
      groups);
    draw();
  }
  const sup = of('supervisor');
  if (sup.length) {
    const list = r.targets.filter((x) => x.kind === 'supervisor');
    const groups = h('div', { class: 'v-groups' });
    const draw = () => groups.replaceChildren(...list.filter((x) => supervisor === x.key).map((x) => h('section', { class: 'v-group', 'aria-label': name(x.names) }, h('h2', {}, name(x.names)), ...sup.map((q) => field(q, x.key)))));
    body.push(
      h('fieldset', { class: 'v-q' }, h('legend', {}, t('supervisor')),
        h('div', { class: 'v-choice' }, ...[...list, null].map((x) => h('label', { class: 'v-opt' },
          h('input', { type: 'radio', name: 'supervisor', checked: supervisor === (x?.key ?? ''), onchange: () => { supervisor = x?.key ?? ''; draw(); refresh(); } }),
          h('span', {}, x ? name(x.names) : t('na')))))),
      groups);
    draw();
  }
  for (const q of of('colleague')) {
    body.unshift(h('div', { class: 'v-comment', 'data-q': q.key }, h('label', { for: 'v-colleague' }, name(q.names)),
      h('select', { id: 'v-colleague', 'aria-describedby': 'v-thanks', onchange: (e: Event) => { colleague = (e.target as HTMLSelectElement).value; refresh(); } },
        h('option', { value: '' }, t('colleague_none')), ...r.colleagues.map((c) => h('option', { value: c.key, selected: c.key === colleague }, c.name))),
      h('p', { class: 'v-hint', id: 'v-thanks' }, t('thanks_hint'))));
  }

  const done = (i + 1) / steps.length;
  const skip = h('button', { class: 'v-skip', type: 'button', onclick: () => go(i + 1) }, t('skip'));
  const count = h('p', { class: 'v-hint' });
  /** «تخطّي» stands only while nothing of this section is answered */
  onRefresh = () => {
    skip.hidden = last || touched(s);
    count.textContent = t('answered', { n: outgoing().a.length + outgoing().c.length });
  };
  const failed = Boolean(message) && lost;
  return [
    h('div', { class: 'v-progress' }, h('p', { id: 'v-step' }, t('progress', { n: i + 1, total: steps.length })),
      h('div', { role: 'progressbar', 'aria-labelledby': 'v-step', 'aria-valuemin': 1, 'aria-valuemax': steps.length, 'aria-valuenow': i + 1 }, h('span', { style: `--done:${done}` }))),
    heading(name(s.names)),
    !last && h('p', { class: 'v-hint' }, t('optional')), !last && skip,
    ...body,
    last && count,
    messageLine(),
    h('div', { class: 'v-actions' },
      last ? h('button', { class: 'v-primary', type: 'button', disabled: busy, onclick: () => void send() }, t(busy ? 'sending' : failed ? 'retry' : 'send'))
        : h('button', { class: 'v-primary', type: 'button', onclick: () => go(i + 1) }, t('next')),
      h('button', { class: 'v-secondary', type: 'button', disabled: busy, onclick: () => history.back() }, t('back'))),
  ];
}
function touched(s: Section): boolean {
  const keys = new Set(s.questions.map((q) => q.key));
  return [...answers.keys()].some((k) => keys.has(k.split('|')[1])) || [...comments].some(([k, v]) => v.trim() && keys.has(k.split('|')[1]))
    || (s.questions.some((q) => q.target === 'supervisor') && supervisor !== null) || (s.questions.some((q) => q.target === 'department') && departments.size > 0);
}
function doneScreen(): Child[] {
  return [h('div', { class: 'v-tick', 'aria-hidden': 'true' }), heading(t('done_title')), h('p', { class: 'v-lead' }, t('done_text')), h('p', { class: 'v-lead' }, t('done_action'))];
}

let onRefresh: () => void = () => {};
const refresh = (): void => onRefresh();

function render(focus?: 'heading' | 'message'): void {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  onRefresh = () => {};
  const kids = screen === 'card' ? cardScreen() : screen === 'notice' ? noticeScreen() : screen === 'done' ? doneScreen() : sectionScreen(screen);
  const main = root.querySelector('main') as HTMLElement;
  main.dataset.screen = typeof screen === 'number' ? steps[screen].key : screen;
  main.replaceChildren(...(kids.filter(Boolean) as (Node | string)[]));
  if (focus === 'heading') main.dataset.enter = main.dataset.enter === 'a' ? 'b' : 'a';
  refresh();
  const sw = logo.querySelector('[data-switch]') as HTMLElement;
  sw.textContent = copy[lang].switch;
  sw.lang = lang === 'ar' ? 'en' : 'ar';
  (logo.querySelector('img') as HTMLImageElement).alt = copy[lang].logo_alt;
  const test = root.querySelector('[data-test]') as HTMLElement;
  test.hidden = !round?.test;
  test.textContent = copy[lang].test;
  (root.querySelector('footer') as HTMLElement).textContent = copy[lang].entity;
  document.title = `${copy[lang].name} | ${copy[lang].logo_alt}`;
  if (focus === 'heading') {
    scrollTo(0, 0);
    (document.getElementById('v-title') as HTMLElement).focus({ preventScroll: true });
  } else if (focus === 'message') {
    const m = document.getElementById('v-message') as HTMLElement;
    m.focus();
    m.scrollIntoView({ block: 'center' });
  }
}

(logo.querySelector('[data-switch]') as HTMLElement).addEventListener('click', (e) => {
  e.preventDefault();
  lang = lang === 'ar' ? 'en' : 'ar';
  // what was said is said again in the other language with the next answer; the answers stay
  message = '';
  render();
  (logo.querySelector('[data-switch]') as HTMLElement).focus();
});

const w = window as unknown as { __voice?: string };
code = clean(w.__voice ?? '');
delete w.__voice;
history.replaceState({ voice: 0 }, '');
render();
