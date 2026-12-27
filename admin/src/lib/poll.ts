// One rule for every read the dashboard repeats by itself (Ahmed, 27 Dec 2026 — DECISIONS.md 2026-12-27 «The database
// stall»): a live signal or a timer asks through a poll, never the server directly.
//   - never two at once: a signal that arrives while a read is running asks for ONE more after it;
//   - never closer than `gap`: a burst of messages is one read;
//   - never in a tab nobody sees (`hidden` may allow it: a badge with its notification or sound on); what was missed is
//     read once when the tab comes back;
//   - after a failure it waits 5 s, 10 s, 20 s … up to 5 minutes (a little random, so the open tabs do not return
//     together); the first good answer ends the wait.
// A person's own action (a filter, a button) still reads at once, outside the poll.
import { useEffect, useRef } from 'react';

export interface PollOptions {
  /** repeat every … ms while visible (none = only when asked) */
  every?: number;
  /** the least time between two reads started by signals */
  gap?: number;
  /** may it run while the tab is hidden? */
  hidden?: () => boolean;
}
export interface Poll {
  /** something changed: read soon */
  kick: () => void;
  stop: () => void;
}
export const BACKOFF_FIRST_MS = 5_000;
export const BACKOFF_MAX_MS = 5 * 60_000;
const SOON_MS = 300;
/** the wait after the nth failure in a row: 5 s doubled each time, at most 5 minutes, ± 20 % */
export const backoff = (fails: number, random = Math.random()): number => Math.round(Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** Math.min(fails - 1, 10)) * (0.8 + 0.4 * random));

/** `read` answers false (or throws) when it failed; anything else is a good answer. The first read is the caller's. */
export function createPoll(read: () => Promise<unknown>, { every, gap = 3_000, hidden }: PollOptions = {}): Poll {
  let timer = 0;
  let due = Infinity;
  let running = false;
  let again = false;
  let missed = false;
  let stopped = false;
  let fails = 0;
  let last = Date.now();
  let notBefore = 0;
  const away = () => document.visibilityState !== 'visible' && !hidden?.();
  const plan = (at: number) => {
    if (stopped || at >= due) return;
    due = at;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void run(), Math.max(0, at - Date.now()));
  };
  async function run() {
    due = Infinity;
    if (stopped) return;
    if (away()) {
      missed = true;
      return;
    }
    running = true;
    again = false;
    missed = false;
    last = Date.now();
    let good = false;
    try {
      good = (await read()) !== false;
    } catch {
      /* a failed read: the wait below */
    }
    running = false;
    if (stopped) return;
    fails = good ? 0 : fails + 1;
    notBefore = good ? 0 : Date.now() + backoff(fails);
    if (!good) plan(notBefore);
    else if (again) plan(Math.max(Date.now() + SOON_MS, last + gap));
    else if (every) plan(Date.now() + every);
  }
  const kick = () => {
    if (running) again = true;
    else plan(Math.max(Date.now() + SOON_MS, last + gap, notBefore));
  };
  const back = () => {
    if (document.visibilityState !== 'visible' || running) return;
    if (missed || (every && Date.now() - last >= every)) plan(Math.max(Date.now(), notBefore));
  };
  document.addEventListener('visibilitychange', back);
  if (every) plan(Date.now() + every);
  return {
    kick,
    stop: () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', back);
    },
  };
}

/** repeat `read` every `every` ms while `on` — the lists that follow a running job */
export function usePoll(on: boolean, read: () => Promise<unknown>, every: number) {
  const ref = useRef(read);
  ref.current = read;
  useEffect(() => {
    if (!on) return;
    const p = createPoll(() => ref.current(), { every });
    return p.stop;
  }, [on, every]);
}
