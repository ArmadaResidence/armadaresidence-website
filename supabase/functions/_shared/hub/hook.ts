// The webhook's door (Ahmed, 27 Dec 2026 — DECISIONS.md 2026-12-27 «The database stall»). YCloud signs every delivery
// (HMAC-SHA256 over the raw body); the signing secret and the address's token live in Vault. Until that day the database was
// asked for them at every event, about 250 times in 40 minutes, and while it did not answer YCloud was told 404.
//
//   - the answer is kept in this worker's memory (never written anywhere, never logged): the signature is then judged here,
//     with no database call. It is asked again after 10 minutes, and at once — at most every 30 seconds — when a token or a
//     signature does not match, so a secret changed in Vault is followed;
//   - the database does not answer: what was kept still judges for a day; nothing kept → «down», and YCloud is told 503, so
//     it delivers the event again (7 times over about 5 h 36 min);
//   - only a good answer is ever kept: a wrong token opens nothing.
export interface HookAnswer { ok: boolean; secret: string | null }
export type Door = 'ok' | 'unknown' | 'refused' | 'down';
export const HOOK_FRESH_MS = 10 * 60_000;
export const HOOK_STALE_MS = 24 * 3600_000;
export const HOOK_REASK_MS = 30_000;
export const HOOK_STATUS: Record<Exclude<Door, 'ok'>, number> = { unknown: 404, refused: 401, down: 503 };

/** the same length and every character, in constant time */
function same(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** `ask` = the database (null = it did not answer); `verify` = the signature against a secret */
export function createHookDoor(ask: (token: string) => Promise<HookAnswer | null>, verify: (secret: string) => (header: string | null, raw: string) => Promise<boolean>, now: () => number = Date.now) {
  let kept: { token: string; secret: string; at: number } | null = null;
  let askedAt = -Infinity;
  let inflight: { token: string; p: Promise<HookAnswer | null> } | null = null;
  const fetchIt = (token: string): Promise<HookAnswer | null> => {
    if (inflight?.token === token) return inflight.p;
    askedAt = now();
    const p = ask(token).catch(() => null).then((r) => {
      if (inflight?.p === p) inflight = null;
      if (r?.ok && r.secret) kept = { token, secret: r.secret, at: now() };
      return r;
    });
    inflight = { token, p };
    return p;
  };
  return async (token: string, header: string | null, raw: string): Promise<Door> => {
    if (!token) return 'unknown';
    if (kept && same(kept.token, token)) {
      const age = now() - kept.at;
      if (age >= HOOK_FRESH_MS) {
        const r = await fetchIt(token);
        if (r && !r.ok) {
          kept = null;
          return 'unknown';
        }
        if (!r && age >= HOOK_STALE_MS) return 'down';
      }
      if (kept && (await verify(kept.secret)(header, raw))) return 'ok';
      if (now() - askedAt < HOOK_REASK_MS) return 'refused';
    } else if (kept && now() - askedAt < HOOK_REASK_MS) return 'unknown';
    const r = await fetchIt(token);
    if (!r) return kept && same(kept.token, token) ? 'refused' : 'down';
    if (!r.ok) return 'unknown';
    return r.secret && (await verify(r.secret)(header, raw)) ? 'ok' : 'refused';
  };
}

/** YCloud advises an answer within 6 seconds: the time an event has to be stored before it is told to deliver it again */
export const ANSWER_BY_MS = 5_800;
/** Meta (Instagram, Messenger) waits 5 seconds at most (its Messenger webhook page, read 27 Dec 2026): under that, with room for
 *  the network. Not in time = an error, and Meta delivers the event again */
export const META_ANSWER_BY_MS = 4_000;
/** one event: `settle(true)` = stored (or nothing to store), `settle(false)` = not stored. The first word counts. */
export function createReceipt() {
  let tell: (ok: boolean) => void = () => {};
  const stored = new Promise<boolean>((r) => { tell = r; });
  let answered = false;
  return {
    settle: (ok: boolean) => tell(ok),
    /** YCloud was already answered: it delivers the event again by itself, so no further try is worth its load */
    late: () => answered,
    /** true = answer 2xx; false = not stored, or not in time */
    async answer(ms: number): Promise<boolean> {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const ok = await Promise.race([stored, new Promise<boolean>((r) => { timer = setTimeout(() => r(false), Math.max(0, ms)); })]);
      clearTimeout(timer);
      answered = true;
      return ok;
    },
  };
}
