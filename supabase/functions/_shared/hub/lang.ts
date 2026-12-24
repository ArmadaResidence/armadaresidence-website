/**
 * Guest Hub «مركز الضيوف» — the guest's languages (Ahmed, 24 Dec 2026 — DECISIONS.md 2026-12-24 «Malay and Indonesian
 * guests»). Arabic and English are the base; Malay (ms) and Indonesian (id) are added behind the switch
 * hub_extra_languages («اللغات الإضافية (ماليزي وإندونيسي)»), OFF until the translations are approved and a lab with the ms / id
 * cases passes. While it is off nothing in this file is reached: a Malay or Indonesian message is a third language, as before.
 *
 *   - The words: docs/guest-hub/copy-ms-id.md → text.generated.json → msid. A line keyed like copy.md's is merged into COPY
 *     (copy.ts); names and website lines are looked up by their English text (`pick`), so a name changed in the dashboard
 *     falls back to English instead of showing an old translation.
 *   - Prices («SAR 185»), the knowledge cards, the offers and the WhatsApp templates exist in Arabic and English only: an ms /
 *     id guest gets the English ones (`baseOf`), and the composed reply translates the facts.
 *   - `resolveExtra`: which of the two languages a message is in — the model's reading and the words only one of them uses;
 *     unclear → the conversation's own, else Indonesian (Ahmed).
 *   - `gloss`: the guest's Malay / Indonesian words that CODE reads (dates, nights, meals, yes / no, a discount …) written in
 *     the English the readers already know. The models always get the guest's own text.
 * Pure TypeScript with erasable syntax only (Deno and Node); scripts/hub-msid-check.mjs.
 */
import text from './text.generated.json' with { type: 'json' };

export type BaseLang = 'ar' | 'en';
export type ExtraLang = 'ms' | 'id';
export type Lang = BaseLang | ExtraLang;
export const EXTRA_LANGS: readonly ExtraLang[] = ['ms', 'id'];
export const isExtra = (l: unknown): l is ExtraLang => l === 'ms' || l === 'id';
/** the language of what exists in Arabic and English only (cards, offers, templates, prices, the website) */
export const baseOf = (l: Lang): BaseLang => (l === 'ar' ? 'ar' : 'en');

type Pair = Record<ExtraLang, string>;
export const MSID = (text as unknown as { msid: { copy: Record<string, Pair>; names: Record<string, Pair>; units: Record<string, Pair>; comments: Record<string, Record<ExtraLang, string[]>>; system: string } }).msid;

/** an Arabic / English pair in the guest's language: ms / id by the English text's own translation, else the English */
export function pick(l: Lang, ar: unknown, en: unknown): string {
  if (l === 'ar') return String(ar ?? '');
  const e = String(en ?? '');
  return isExtra(l) ? MSID.names[e]?.[l] ?? e : e;
}
/** a counted word («3 malam»), the branch's label, «dan» … */
export const unit = (key: string, l: ExtraLang, vars: Record<string, string | number> = {}): string =>
  String(MSID.units[key]?.[l] ?? '').replace(/\{([a-z_]+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
/** the approved public comment replies in ms / id (the Arabic and English ones live in public.hub_comment_texts) */
export const commentVariants = (cls: string, l: ExtraLang): string[] => MSID.comments[cls]?.[l] ?? [];

// ── dates: the weekday, the day, the month's name, the year — Gregorian only, Western digits ──
const WD: Record<ExtraLang, string[]> = {
  ms: ['Ahad', 'Isnin', 'Selasa', 'Rabu', 'Khamis', 'Jumaat', 'Sabtu'],
  id: ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'],
};
const MO: Record<ExtraLang, string[]> = {
  ms: ['Januari', 'Februari', 'Mac', 'April', 'Mei', 'Jun', 'Julai', 'Ogos', 'September', 'Oktober', 'November', 'Disember'],
  id: ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'],
};
export const extraMonth = (l: ExtraLang, i: number): string => MO[l][i];
export const extraWeekday = (l: ExtraLang, i: number): string => WD[l][i];
/** «Khamis, 11 Februari 2027»; `today`: the year only when it is not today's year («Khamis, 11 Februari») */
export function extraDate(iso: string, l: ExtraLang, today?: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const year = today && iso.slice(0, 4) === today.slice(0, 4) ? '' : ` ${d.getUTCFullYear()}`;
  return `${WD[l][d.getUTCDay()]}, ${d.getUTCDate()} ${MO[l][d.getUTCMonth()]}${year}`;
}

// ── which language ──
// words one of the two uses and the other does not (hotel talk first); a word both use is in COMMON
const MS_ONLY = /(?<![\p{L}-])(?:bilik|katil|tempahan|tempah|menempah|ditempah|esok|bila|bilakah|berapakah|macam mana|awak|korang|nak|taknak|tak nak|sahaja|percuma|tarikh|tetamu|ketibaan|kanak-kanak|budak|pakcik|makcik|lapangan terbang|cawangan|diskaun|isnin|khamis|jumaat|ahad|julai|ogos|disember|tengah hari|hujung minggu|telefon|nombor|pejabat|syarikat|rakan kongsi|encik|puan|sila|wang|bayaran|adakah|mahu|beritahu|perlukan|pakej|balkoni|jakuzi|emel|malam nanti|resit|invois|aduan|padam|dah|petang|soalan|cadangan)(?![\p{L}-])/giu;
const ID_ONLY = /(?<![\p{L}-])(?:kamar|kasur|ranjang|pesan|memesan|pemesanan|pesanan|dipesan|reservasi|besok|kapan|kapankah|gimana|kalian|kamu|mau|nggak|enggak|gak|ngga|aja|gratis|tanggal|tgl|tamu|kedatangan|anak-anak|bandara|cabang|diskon|senin|kamis|jumat|jum'at|maret|juni|juli|agustus|desember|makan siang|akhir pekan|ponsel|nomor|nomer|kantor|perusahaan|kerja sama|kemitraan|mitra|umroh|jamaah|mbak|silakan|silahkan|uang|apakah|bisa|bisakah|butuh|paket|balkon|mobil|kwitansi|faktur|keluhan|banget|udah|dong|sih|permisi|resepsionis|per malam|hapus|pertanyaan|kami ingin)(?![\p{L}-])/giu;
// (short words other languages share — «ke», «di», «dan», «ya», «ada» … — are left out)
const COMMON = /(?<![\p{L}-])(?:saya|kami|anda|atau|untuk|dengan|tanpa|dari|yang|hari|malam|minggu|bulan|orang|dewasa|harga|berapa|boleh|tidak|terima kasih|selamat|menginap|sarapan|makan|makanan|lokasi|dekat|jauh|sampai|hingga|keluarga|rombongan|kumpulan|selasa|rabu|sabtu|lusa|depan|batal|batalkan|pembatalan|bayar|parkir|kenapa|mengapa|bagaimana|assalamualaikum|assalamu'alaikum|perlu|lebih|semua|umur|isteri|istri|maaf|baik|betul|benar|kotor|rusak|rosak|kecewa|tersedia|ada kamar|ada bilik|apa ada|di mana|dimana|ingin|sudah|tolong|sangat|gambar|foto)(?![\p{L}-])/giu;
const EN_WORDS = /(?<![\p{L}-])(?:the|is|are|am|do|does|did|you|your|can|could|would|i|we|my|our|have|has|how|what|when|where|which|why|much|many|please|want|need|like|for|with|without|and|or|to|from|of|in|on|at|there|this|that|room|rooms|night|nights|adults?|children|kids|people|breakfast|price|prices|book|booking|stay|arrive|arriving|leave|leaving|available|thanks|thank)(?![\p{L}-])/giu;
const count = (re: RegExp, s: string): number => (s.match(re) ?? []).length;
/** the last message with letters in it, links and references left out */
function lastWords(texts: string[]): string | null {
  const w = texts.map((x) => String(x ?? '').replace(/https?:\/\/\S+|www\.\S+|\S+@\S+|\bAR-\d{8}-[A-Z0-9]+\b/gi, ' '));
  return [...w].reverse().find((x) => /\p{L}/u.test(x)) ?? null;
}
export interface MsIdRead { ms: number; id: number; common: number; en: number; arabic: boolean }
export function readMsId(texts: string[]): MsIdRead {
  const s = (lastWords(texts) ?? '').toLowerCase().replace(/[’‘`]/g, "'");
  return { ms: count(MS_ONLY, s), id: count(ID_ONLY, s), common: count(COMMON, s), en: count(EN_WORDS, s), arabic: /[\u0600-\u06FF]/.test(s) };
}
/**
 * the message's language when it is Malay or Indonesian, else null (Arabic, English, another language).
 *   `model`: the understanding's language (ar | en | other:xx), a comment class's «other», or null before any model call;
 *   `prev`: the conversation's own ms / id. A clear word of one language decides; else the conversation's; else what the model
 *   said; else Indonesian (Ahmed, 24 Dec 2026).
 */
export function resolveExtra(texts: string[], model: string | null, prev: ExtraLang | null): ExtraLang | null {
  if (!lastWords(texts)) return model === 'ar' ? null : prev;
  const r = readMsId(texts);
  if (r.arabic) return null;
  const clear: ExtraLang | null = r.ms > r.id ? 'ms' : r.id > r.ms ? 'id' : null;
  const said: ExtraLang | null = /^other:(?:ms|may|msa|zsm|zlm)$/.test(model ?? '') ? 'ms' : /^other:(?:id|ind|in)$/.test(model ?? '') ? 'id' : null;
  if (said) return clear ?? prev ?? said;
  // another language the model names («other:ur») is a third language, whatever a few shared words say
  if (model && model.startsWith('other:')) return null;
  const words = r.ms + r.id + r.common;
  if (model === 'ar') return null;
  // the model read English, a comment's bare «other», or no model yet: the words themselves
  if (words >= (model === 'other' ? 1 : 2) && words > r.en) return clear ?? prev ?? 'id';
  if (clear && r.en === 0) return clear;
  // a short neutral message («ok», a name, "2") keeps the conversation's language; two English words make it English
  return prev && r.en < 2 && model !== 'other' ? prev : null;
}

// ── the guest's words as the code readers know them ──
type Rule = [RegExp, string];
const w = (s: string) => new RegExp(`(?<![\\p{L}\\d])(?:${s})(?![\\p{L}\\d])`, 'giu');
const NUM: [string, number][] = [['satu', 1], ['se', 1], ['dua', 2], ['tiga', 3], ['empat', 4], ['lima', 5], ['enam', 6], ['tujuh', 7], ['lapan|delapan', 8], ['sembilan', 9], ['sepuluh', 10],
  ['sebelas', 11], ['dua belas', 12], ['tiga belas', 13], ['empat belas', 14], ['lima belas', 15], ['enam belas', 16], ['tujuh belas', 17], ['lapan belas|delapan belas', 18], ['sembilan belas', 19], ['dua puluh', 20], ['tiga puluh', 30]];
const COUNTED = '(?:malam|hari|orang|dewasa|kanak-kanak|budak|anak|bilik|kamar|minggu|bulan)';
const WEEK: [string, string][] = [['ahad', 'sunday'], ['isnin|senin', 'monday'], ['selasa', 'tuesday'], ['rabu', 'wednesday'], ['khamis|kamis', 'thursday'], ["jumaat|jum'?at", 'friday'], ['sabtu', 'saturday']];
const DAY_EN = 'sunday|monday|tuesday|wednesday|thursday|friday|saturday';
const MONTH_EN = 'january|february|march|april|may|june|july|august|september|october|november|december';
const RULES: Rule[] = [
  // meals first: «makan malam» is dinner, never a night
  [w('makan malam'), 'dinner'], [w('makan (?:tengah ?hari|siang)'), 'lunch'], [w('sarapan(?: pagi)?|makan pagi'), 'breakfast'],
  [w('(?:tanpa|tidak(?: (?:dengan|pakai))?|tak (?:nak|mahu|mau)|nggak pakai) (?:sebarang |apa pun )?(?:makanan|makan|pelan makan|paket makan)'), 'no meals'],
  [w('semua (?:waktu )?makan|makan penuh|tiga kali makan|3 kali makan|penginapan penuh'), 'full board'], [w('pelan makan|paket makan'), 'meal plan'],
  [w('breakfast (?:sahaja|saja|aja|je)'), 'breakfast only'], [w('lunch (?:sahaja|saja|aja|je)'), 'lunch only'], [w('dinner (?:sahaja|saja|aja|je)'), 'dinner only'],
  [w('termasuk breakfast'), 'breakfast included'],
  // the months, the weekdays
  ...([['januari', 'january'], ['februari|pebruari', 'february'], ['mac|maret', 'march'], ['mei', 'may'], ['juni?', 'june'], ['julai|juli', 'july'], ['ogos|agustus', 'august'], ['oktober', 'october'], ['nopember', 'november'], ['disember|desember', 'december']] as [string, string][])
    .map(([a, b]): Rule => [w(a), b]),
  ...([['ramadh?an', 'رمضان'], ['syawal', 'شوال'], ["sya'?ban", 'شعبان'], ['rejab|rajab', 'رجب'], ['muharr?am', 'محرم'], ['zulhij+ah|dzulhij+ah', 'ذو الحجه']] as [string, string][]).map(([a, b]): Rule => [w(a), b]),
  ...WEEK.map(([a, b]): Rule => [w(`(?:hari )?(?:${a})`), b]), [w('hari minggu'), 'sunday'],
  // relative days
  [w('hujung minggu|akhir pekan|akhir minggu|weekend'), 'weekend'],
  [w('(?:minggu|pekan) (?:depan|hadapan)'), 'next week'], [w('awal bulan (?:depan|hadapan)'), 'beginning of next month'], [w('bulan (?:depan|hadapan)'), 'next month'], [w('bulan ini'), 'this month'],
  [new RegExp(`(?<![\\p{L}])(${DAY_EN}) (?:depan|hadapan)(?![\\p{L}])`, 'giu'), 'next $1'],
  [w('malam ini|malam nanti|nanti malam'), 'tonight'], [w('hari ini'), 'today'], [w('sekarang(?: juga| ni)?|tiba sekarang'), 'now'], [w('(?:hari )?(?:esok|besok)'), 'tomorrow'], [w('(?:hari )?lusa'), 'day after tomorrow'],
  [/(?<![\p{L}\d])(\d{1,2}) hari (?:lagi|kemudian)(?![\p{L}])/giu, 'in $1 days'], [w('seminggu lagi'), 'in a week'],
  // «malam Jumat» = the night before Friday, as «ليلة الجمعة»
  [new RegExp(`(?<![\\p{L}\\d])malam (${DAY_EN})(?![\\p{L}])`, 'giu'), 'night of $1'],
  // nights and lengths
  [w('selama seminggu'), 'for a week'], [w('semalam saja|semalam sahaja'), '1 night'], [/(?<![\p{L}])menginap semalam(?![\p{L}])/giu, 'stay 1 night'],
  [/(\d{1,3}) malam(?![\p{L}])/giu, '$1 nights'], [/(\d{1,3}) hari(?![\p{L}])/giu, '$1 days'],
  [/(?<![\p{L}\d])(\d{1,2}) ?(?:hb|haribulan)(?![\p{L}])/giu, 'the $1'], [/(?<![\p{L}])bulan (\d{1,2})(?!\d)/giu, 'شهر $1'],
  [/(?<![\p{L}])(?:pada )?(?:tarikh|tanggal|tgl\.?) (?=\d)/giu, 'on '], [w('pada'), 'on'],
  // from … to, the arrival and the departure
  [/(?<![\p{L}])(?:daftar masuk)(?![\p{L}])/giu, 'check in'], [/(?<![\p{L}])(?:daftar keluar)(?![\p{L}])/giu, 'checkout'],
  [new RegExp(`(\\d|${DAY_EN}|${MONTH_EN}|tomorrow|today|tonight) (?:hingga|sehingga|sampai|s/d|sd|ke|-) (?=\\d|the \\d|on \\d|${DAY_EN}|tomorrow|next|day after)`, 'giu'), '$1 to '],
  [w('hingga|sehingga|s/d'), 'until'], [w('tarikh keluar|tanggal keluar|keluar|pulang|berangkat pulang'), 'leaving'], [w('daripada|dari|mulai|bermula|mula'), 'from'],
  // the price, the payment, a discount (a fee asked «berapa bayaran…» is a price, not a payment)
  [w('berapa(?:kah)? (?:bayaran|kadar|tarif|harga|biaya|ongkos|kos)(?:nya)?'), 'how much'], [w('terlalu mahal|mahal sangat|kemahalan|mahal banget|mahal sekali'), 'too expensive'],
  [w('harga(?:nya)?|tarif(?:nya)?|kadar bayaran|biaya(?:nya)?'), 'price'], [w('berapa(?:kah)?'), 'how much'],
  [w('bayaran balik|pengembalian dana|pulangan wang'), 'refund'], [w('pindahan (?:bank|wang)|transfer bank|pindah wang'), 'bank transfer'], [w('kad kredit|kartu kredit'), 'credit card'], [w('kad debit|kartu debit'), 'debit card'],
  [w('tunai'), 'cash'], [w('uang muka|wang pendahuluan|dp|cagaran|wang jaminan|uang jaminan'), 'deposit'], [w('bayar|membayar|dibayar|bayaran|pembayaran|pelunasan'), 'payment'],
  [w('diskaun|diskon|potongan(?: harga)?|korting'), 'discount'], [w('lebih murah|termurah|paling murah'), 'cheaper'], [w('promosi|tawaran istimewa|promo'), 'deal'],
  [w('invois|faktur|kwitansi|kuitansi|nota|resit'), 'invoice'],
  // the room, the photos, a room's feature
  [w('(?:hanya |cuma )?(?:bilik|kamar) (?:sahaja|saja|aja|je)'), 'room only'],
  [w('dua (?:katil|tempat tidur|ranjang|kasur) (?:bujang|single|terpisah|berasingan)|(?:bilik|kamar) twin'), 'twin room'],
  [w('(?:2|dua) (?:bilik|kamar) tidur'), 'two-bedroom'], [w('(?:1|satu) (?:bilik|kamar) tidur'), 'one-bedroom'],
  [w('jakuzi|jacuzi'), 'jacuzzi'], [w('balkoni|balkon'), 'balcony'],
  [/(?<![\p{L}])(?:gambar|foto|foto-foto|gambar-gambar) (?=\S)/giu, 'photos of '], [w('video'), 'video'],
  [w('bilik|kamar'), 'room'], [w('malam'), 'night'],
  // the booking the guest has; changing or cancelling it
  [w('(?:saya|kami) (?:(?:sudah|dah|telah|udah) )?(?:ada|punya|mempunyai|memiliki) (?:tempahan|pemesanan|pesanan|reservasi|booking)'), 'i have a booking'],
  [w('(?:saya|kami) (?:sudah|dah|telah|udah) (?:buat |membuat |melakukan )?(?:tempahan|pemesanan|reservasi|booking|pesan|tempah|menempah|memesan)(?: (?:room|bilik|kamar))?'), 'i have a booking'],
  [w('(?:tempahan|pemesanan|pesanan|reservasi|booking) (?:saya|kami|sy)'), 'my booking'], [w('tukar|ubah|ganti|mengubah|menukar|pinda|merubah'), 'change'], [w('batalkan|membatalkan|batal|pembatalan'), 'cancel'],
  [w('lanjutkan penginapan|sambung (?:hari|malam|menginap|penginapan)|perpanjang(?:an)?|memperpanjang|melanjutkan penginapan'), 'extend'],
  // who they are
  [w('(?:agensi|agen|syarikat|biro|travel) (?:umrah|umroh|haji)|travel umroh dan haji'), 'umrah agency'], [w('(?:agensi|agen) (?:pelancongan|perjalanan|travel|wisata)|biro perjalanan'), 'travel agency'],
  [w('(?:syarikat|perusahaan|kantor|pejabat) (?:kami|saya)'), 'our company'], [w('harga (?:kontrak|korporat|perusahaan)|price (?:kontrak|korporat|perusahaan)'), 'contract rates'],
  [/(?<!atas )(?<![\p{L}])(?:(?:be)?kerja ?sama|kemitraan|perkongsian|rakan kongsi|rakan niaga|bermitra|(?:jadi|menjadi|sebagai) mitra|mitra (?:kerja|bisnis|usaha))(?![\p{L}])/giu, 'partnership'],
  [w('kumpulan|rombongan|grup|jemaah|jamaah|jama\'ah'), 'group'], [w('keluarga|sekeluarga'), 'family'],
  // counts
  [/(\d{1,3}) (?:orang )?dewasa(?![\p{L}])/giu, '$1 adults'], [/(\d{1,3}) (?:orang )?(?:kanak-kanak|anak-anak|anak|budak)(?![\p{L}])/giu, '$1 children'], [/(\d{1,3}) (?:orang|tamu|tetamu|pax)(?![\p{L}])/giu, '$1 people'],
  // small words
  [w('tiada|tanpa|tidak|tak|bukan|nggak|enggak|gak|ngga'), 'no'], [w('dengan|pakai'), 'with'], [w('adakah|apakah'), 'is'], [w('bila|bilakah|kapan|kapankah'), 'when'], [w('di ?mana'), 'where'], [w('kenapa|mengapa|kok'), 'why'],
  [w('hanya|cuma'), 'only'], [w('dan'), 'and'], [w('atau'), 'or'],
];
const WHOLE: [RegExp, string][] = [
  [/^(?:ya|iya|yaa+|yup|betul|benar|baik(?:lah)?|setuju|boleh|bisa|ok(?:e|ay|ey)?|oke)(?:[ ,]+(?:ya|betul|benar|saya setuju|boleh|bisa|setuju|baik|terima kasih|sudah benar|dah betul))?[.! ]*$/i, 'yes'],
  [/^(?:tidak|tak|tak nak|tak mahu|nggak|enggak|gak|tidak(?:,)? terima kasih|tidak usah|tak perlu|tidak perlu)[.! ]*$/i, 'no thanks'],
];
/** the reverse of the names the guest sees (a plan, a room, a branch label) → their English, longest first */
const NAMES_BACK: Rule[] = Object.entries(MSID.names).filter(([en]) => en.length <= 40 && !/[.{]/.test(en))
  .flatMap(([en, p]) => EXTRA_LANGS.map((l): [string, string] => [p[l], en])).filter(([a, b]) => a.toLowerCase() !== b.toLowerCase() && a.length >= 6)
  .sort((a, b) => b[0].length - a[0].length).map(([a, b]) => [w(a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), b]);

/** the guest's Malay / Indonesian text as the code's English readers know it (never sent anywhere, never shown) */
export function gloss(raw: string, l: ExtraLang): string {
  let s = String(raw ?? '').replace(/[’‘`]/g, "'");
  const flat = s.trim().replace(/\s+/g, ' ');
  for (const [re, to] of WHOLE) if (re.test(flat)) return to;
  for (const [re, to] of NAMES_BACK) s = s.replace(re, to);
  // numbers said in words, before a counted noun or a month («dua malam», «sepuluh Februari»)
  for (const [a, v] of [...NUM].reverse()) if (a !== 'se') s = s.replace(new RegExp(`(?<![\\p{L}])(?:${a})(?= ${COUNTED}(?![\\p{L}]))`, 'giu'), String(v));
  for (const [re, to] of RULES) s = s.replace(re, to);
  // «Minggu» alone is Sunday in Indonesian and a week in Malay
  if (l === 'id') s = s.replace(w('minggu'), 'sunday');
  return s.replace(/\s+/g, ' ').trim();
}
/** «Assalamualaikum» in Latin letters (any common spelling) */
export const latinSalaam = (t: string): boolean => /(?<![\p{L}])a?ss?alam+u?['’ ]*a?l+a?i+k(?:u|o)m/iu.test(String(t ?? '')) || /^\s*(?:salam|aslm|askum|assalam)\s*[.!,]*\s*$/i.test(String(t ?? ''));
/** a request to delete the guest's data, in Malay or Indonesian (the Arabic and English ones: meta.ts / webhook.ts) */
export const extraDeletion = (t: string): boolean => /^\s*(?:(?:tolong|mohon|sila|harap|silakan)\s+)?(?:padam(?:kan)?|hapus(?:kan)?|buang(?:kan)?)\s+(?:semua\s+)?(?:data|maklumat|informasi)(?:\s+(?:peribadi|pribadi))?\s+(?:saya|aku)[\s.!]*$/i.test(String(t ?? ''));

/** the block added to compose and to the suggested replies for an ms / id guest (prompts.md §12) */
export function languageBlock(l: ExtraLang): string {
  const names = Object.entries(MSID.names).filter(([en]) => en.length <= 34 && !/[.{]/.test(en) && MSID.names[en][l] !== en && !/confirmation|request|booking|Payment/i.test(en));
  const vars: Record<string, string> = {
    language_name: l === 'ms' ? 'Malay (Bahasa Melayu)' : 'Indonesian (Bahasa Indonesia)', language: l, you: l === 'ms' ? 'anda' : 'Anda',
    glossary: names.map(([en, p]) => `${en} = ${p[l]}`).join('; '), hotel_apartments: unit('hotel_apartments', l), date_example: l === 'ms' ? '11 Februari 2027' : '11 Februari 2027',
  };
  // a line that starts «- [ms]» / «- [id]» is that language's alone (Ahmed, 24 Dec 2026: our words for the stay)
  return MSID.system.split('\n').filter((x) => !x.startsWith(`- [${l === 'ms' ? 'id' : 'ms'}] `)).map((x) => x.replace(/^- \[(?:ms|id)\] /, '- ')).join('\n')
    .replace(/\{([a-z_]+)\}/g, (m, k: string) => vars[k] ?? m);
}
