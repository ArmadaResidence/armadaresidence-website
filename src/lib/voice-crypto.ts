/**
 * «صوتك»: the comments' encryption (Ahmed, 30 Dec 2026 — docs/your-voice/SPEC.md §3), shared by the staff page (encrypts)
 * and the dashboard (a reader's key; reading comes with the closing session). WebCrypto only; no library, no storage.
 *
 *   one comment → a fixed 2048-byte block (length, text, zeros), so its size says nothing → a fresh random AES-256-GCM key;
 *   that key is wrapped once per reader: a FRESH ephemeral P-256 key pair per comment and reader → ECDH with the reader's
 *   public key → HKDF-SHA256 → AES-256-GCM. The round is bound in (AAD and HKDF info); what the comment is about is not,
 *   because closing may move a comment to «عام» (SPEC §2 rule 8).
 *   a reader's private key (PKCS #8) is stored only wrapped: PBKDF2-SHA256 → AES-256-GCM, once under the passphrase and
 *   once under a random recovery code.
 * The shapes are checked again by the database (internal.voice_body_ok, internal.voice_wrap_ok).
 */
export interface ReaderKey {
  id: string;
  public_key: string;
}
export interface SealedComment {
  v: 1;
  iv: string;
  ct: string;
  keys: { r: string; epk: string; iv: string; k: string }[];
}
export interface WrappedKey {
  v: 1;
  iter: number;
  salt: string;
  iv: string;
  ct: string;
}

export const COMMENT_MAX = 600;
export const PASS_MIN = 10;
/** PBKDF2 rounds: the brief's floor is 600,000 */
export const ITERATIONS = 700_000;
const BLOCK = 2048;
const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const;

type Bytes = Uint8Array<ArrayBuffer>;
const enc = new TextEncoder();
const utf8 = (s: string): Bytes => enc.encode(s) as Bytes;
const random = (n: number): Bytes => crypto.getRandomValues(new Uint8Array(n));

export function toB64(b: ArrayBuffer | Uint8Array): string {
  let s = '';
  for (const x of b instanceof Uint8Array ? b : new Uint8Array(b)) s += String.fromCharCode(x);
  return btoa(s);
}
export function fromB64(s: string): Bytes {
  const b = atob(s);
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

/** the browser can do all of it (every current phone; not on plain http) */
export const cryptoReady = (): boolean => typeof crypto !== 'undefined' && !!crypto.subtle && typeof TextEncoder !== 'undefined';

export function pad(text: string): Bytes {
  const t = utf8(text);
  if (t.length > BLOCK - 2) throw new Error('comment too long');
  const out = new Uint8Array(BLOCK);
  out[0] = t.length >> 8;
  out[1] = t.length & 255;
  out.set(t, 2);
  return out;
}
export function unpad(b: Uint8Array): string {
  const n = (b[0] << 8) | b[1];
  if (b.length !== BLOCK || n > BLOCK - 2) throw new Error('bad block');
  return new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(2, 2 + n));
}

async function wrapKeyFor(shared: ArrayBuffer, epk: Bytes, round: string, reader: string, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: epk, info: utf8(`armada-voice|1|${round}|${reader}`) }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}
const aad = (round: string): Bytes => utf8(`armada-voice|1|${round}`);

/** encrypt one comment for every reader of the round */
export async function sealComment(text: string, round: string, readers: ReaderKey[]): Promise<SealedComment> {
  if (!readers.length) throw new Error('no reader');
  const key = random(32);
  const iv = random(12);
  const cek = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(round) }, cek, pad(text));
  const keys: SealedComment['keys'] = [];
  for (const r of readers) {
    const pub = await crypto.subtle.importKey('raw', fromB64(r.public_key), CURVE, false, []);
    const eph = (await crypto.subtle.generateKey(CURVE, false, ['deriveBits'])) as CryptoKeyPair;
    const epk = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, eph.privateKey, 256);
    const kek = await wrapKeyFor(shared, epk, round, r.id, 'encrypt');
    const kiv = random(12);
    keys.push({ r: r.id, epk: toB64(epk), iv: toB64(kiv), k: toB64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: kiv }, kek, key)) });
  }
  key.fill(0);
  return { v: 1, iv: toB64(iv), ct: toB64(ct), keys };
}

/** decrypt one comment with a reader's opened key (the closing session's reading screen; the checks today) */
export async function openComment(c: SealedComment, round: string, reader: string, priv: CryptoKey): Promise<string> {
  const mine = c.keys.find((k) => k.r === reader);
  if (!mine) throw new Error('not a reader');
  const epk = fromB64(mine.epk);
  const pub = await crypto.subtle.importKey('raw', epk, CURVE, false, []);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256);
  const kek = await wrapKeyFor(shared, epk, round, reader, 'decrypt');
  const key = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(mine.iv) }, kek, fromB64(mine.k));
  const cek = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt']);
  return unpad(new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(c.iv), additionalData: aad(round) }, cek, fromB64(c.ct))));
}

// ───────────── a reader's key ─────────────
async function secretKey(secret: string, salt: Bytes, iter: number, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', utf8(secret.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}
async function wrapPrivate(pkcs8: Bytes, secret: string): Promise<WrappedKey> {
  const salt = random(16);
  const iv = random(12);
  const k = await secretKey(secret, salt, ITERATIONS, 'encrypt');
  return { v: 1, iter: ITERATIONS, salt: toB64(salt), iv: toB64(iv), ct: toB64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, pkcs8)) };
}
async function unwrapBytes(w: WrappedKey, secret: string): Promise<Bytes> {
  const k = await secretKey(secret, fromB64(w.salt), w.iter, 'decrypt');
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(w.iv) }, k, fromB64(w.ct)));
}

/** the recovery code: 24 characters of the cards' alphabet (≈ 118 bits), XXXX-XXXX-XXXX-XXXX-XXXX-XXXX */
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newRecoveryCode(): string {
  let s = '';
  while (s.length < 24) for (const b of random(32)) if (b < 248 && s.length < 24) s += ABC[b % 31];
  return s.replace(/(.{4})(?=.)/g, '$1-');
}
export const cleanCode = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** a new key pair, wrapped twice; the private key itself never leaves this function */
export async function createReaderKey(passphrase: string): Promise<{ public_key: string; wrapped_pass: WrappedKey; wrapped_recovery: WrappedKey; recovery: string }> {
  const pair = (await crypto.subtle.generateKey(CURVE, true, ['deriveBits'])) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const recovery = newRecoveryCode();
  const out = {
    public_key: toB64(await crypto.subtle.exportKey('raw', pair.publicKey)),
    wrapped_pass: await wrapPrivate(pkcs8, passphrase),
    wrapped_recovery: await wrapPrivate(pkcs8, cleanCode(recovery)),
    recovery,
  };
  pkcs8.fill(0);
  return out;
}
/** open the private key with the passphrase or the recovery code; a wrong one rejects */
export async function openReaderKey(w: WrappedKey, secret: string): Promise<CryptoKey> {
  const b = await unwrapBytes(w, secret);
  try {
    return await crypto.subtle.importKey('pkcs8', b, CURVE, false, ['deriveBits']);
  } finally {
    b.fill(0);
  }
}
/** the same key under a new passphrase (opened by the old one, or by the recovery code) */
export async function rewrapReaderKey(w: WrappedKey, secret: string, next: string): Promise<WrappedKey> {
  const b = await unwrapBytes(w, secret);
  try {
    return await wrapPrivate(b, next);
  } finally {
    b.fill(0);
  }
}
