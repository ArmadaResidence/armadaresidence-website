// A QR code of a short ASCII text, for the printed cards of «صوتك» (30 Dec 2026): byte mode, error correction M, the smallest
// version that holds it (1–10), all eight masks weighed as ISO/IEC 18004 says. Our own few lines rather than one more
// dependency in the dashboard; checked module for module against the `qrcode` package and by decoding the printed PDF
// (scripts/your-voice-static-check.mjs, scripts/your-voice-sheet-check.py).
/** per version (1–10), level M: error-correction codewords per block, [blocks, data codewords] of each group */
const M: [number, [number, number][]][] = [
  [10, [[1, 16]]], [16, [[1, 28]]], [26, [[1, 44]]], [18, [[2, 32]]], [24, [[2, 43]]],
  [16, [[4, 27]]], [18, [[4, 31]]], [22, [[2, 38], [2, 39]]], [22, [[3, 36], [2, 37]]], [26, [[4, 43], [1, 44]]],
];
const ALIGN: number[][] = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x = (x << 1) ^ (x & 128 ? 0x11d : 0);
}
const mul = (a: number, b: number): number => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function ecc(data: number[], n: number): number[] {
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array<number>(gen.length + 1).fill(0);
    gen.forEach((g, j) => {
      next[j] ^= g;
      next[j + 1] ^= mul(g, EXP[i]);
    });
    gen = next;
  }
  const rem = [...data, ...new Array<number>(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const f = rem[i];
    if (f) gen.forEach((g, j) => { rem[i + j] ^= mul(g, f); });
  }
  return rem.slice(data.length);
}

function codewords(bytes: number[], version: number): number[] {
  const [en, groups] = M[version - 1];
  const total = groups.reduce((a, [b, d]) => a + b * d, 0);
  const bits: number[] = [];
  const put = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  put(4, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, total * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let p = 0; data.length < total; p++) data.push(p % 2 ? 0x11 : 0xec);
  const blocks: number[][] = [];
  let at = 0;
  for (const [n, d] of groups) for (let i = 0; i < n; i++) blocks.push(data.slice(at, (at += d)));
  const checks = blocks.map((b) => ecc(b, en));
  const out: number[] = [];
  for (let i = 0; i < Math.max(...blocks.map((b) => b.length)); i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < en; i++) for (const c of checks) out.push(c[i]);
  return out;
}

const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (_, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function bch(value: number, bits: number, poly: number): number {
  const deg = 31 - Math.clz32(poly);
  let v = value << deg;
  for (let i = bits + deg - 1; i >= deg; i--) if ((v >> i) & 1) v ^= poly << (i - deg);
  return (value << deg) | v;
}

/** the modules, true = dark; without the quiet zone */
export function qr(text: string): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)];
  const version = M.findIndex(([, g], i) => g.reduce((a, [b, d]) => a + b * d, 0) >= bytes.length + (i + 1 < 10 ? 2 : 3)) + 1;
  if (!version) throw new Error('qr: too long');
  const size = 17 + 4 * version;
  const grid: (boolean | null)[][] = Array.from({ length: size }, () => new Array<boolean | null>(size).fill(null));
  const set = (r: number, c: number, v: boolean) => { if (r >= 0 && c >= 0 && r < size && c < size) grid[r][c] = v; };
  for (const [r0, c0] of [[0, 0], [0, size - 7], [size - 7, 0]]) {
    for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
      const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      set(r0 + r, c0 + c, ring !== 2 && ring < 4);
    }
  }
  for (let i = 8; i < size - 8; i++) {
    grid[6][i] = i % 2 === 0;
    grid[i][6] = i % 2 === 0;
  }
  const al = ALIGN[version - 1];
  for (const r of al) for (const c of al) {
    if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) grid[r + y][c + x] = Math.max(Math.abs(y), Math.abs(x)) !== 1;
  }
  const format = (mask: number, write: (r: number, c: number, v: boolean) => void) => {
    const f = bch(mask, 5, 0x537) ^ 0x5412; // level M = 00
    for (let i = 0; i < 15; i++) {
      const v = ((f >> i) & 1) === 1;
      write(i < 6 ? i : i < 8 ? i + 1 : size - 15 + i, 8, v);
      write(8, i < 8 ? size - 1 - i : i === 8 ? 7 : 14 - i, v);
    }
    write(size - 8, 8, true);
  };
  format(0, set);
  if (version >= 7) {
    const v = bch(version, 6, 0x1f25);
    for (let i = 0; i < 18; i++) {
      const on = ((v >> i) & 1) === 1;
      set(Math.floor(i / 3), size - 11 + (i % 3), on);
      set(size - 11 + (i % 3), Math.floor(i / 3), on);
    }
  }
  const stream = codewords(bytes, version).flatMap((b) => Array.from({ length: 8 }, (_, i) => ((b >> (7 - i)) & 1) === 1));
  const free: [number, number][] = [];
  let up = true;
  for (let c = size - 1; c > 0; c -= 2) {
    if (c === 6) c--;
    for (let i = 0; i < size; i++) for (const x of [c, c - 1]) {
      const r = up ? size - 1 - i : i;
      if (grid[r][x] === null) free.push([r, x]);
    }
    up = !up;
  }
  let best: boolean[][] = [];
  let low = Infinity;
  MASKS.forEach((mask, m) => {
    const g = grid.map((row) => row.map((v) => v === true));
    free.forEach(([r, c], i) => { g[r][c] = (stream[i] ?? false) !== mask(r, c); });
    format(m, (r, c, v) => { g[r][c] = v; });
    const p = penalty(g);
    if (p < low) {
      low = p;
      best = g;
    }
  });
  return best;
}

function penalty(g: boolean[][]): number {
  const n = g.length;
  let p = 0;
  for (const line of [...g, ...g.map((_, c) => g.map((row) => row[c]))]) {
    let run = 1;
    for (let i = 1; i <= n; i++) {
      if (i < n && line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) p += run - 2;
        run = 1;
      }
    }
    const s = line.map((x) => (x ? '1' : '0')).join('');
    for (let i = 0; i + 11 <= n; i++) if (s.startsWith('10111010000', i) || s.startsWith('00001011101', i)) p += 40;
  }
  for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) if (g[r][c] === g[r][c + 1] && g[r][c] === g[r + 1][c] && g[r][c] === g[r + 1][c + 1]) p += 3;
  const dark = g.flat().filter(Boolean).length;
  return p + 10 * Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5);
}

/** one SVG path over the dark modules (viewBox 0 0 size size) */
export const qrPath = (g: boolean[][]): string => g.flatMap((row, r) => row.map((v, c) => (v ? `M${c} ${r}h1v1h-1z` : ''))).join('');
