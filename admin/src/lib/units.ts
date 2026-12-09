// The physical units of a room type, from the Nazeel mapping (Ahmed, 9 Dec 2026 — DECISIONS.md 2026-12-09 «Nazeel unit
// mapping»): shown read-only in «الأسعار» / «المخزون», and a WARNING — never a block — when «الغرف المتبقية للبيع على
// الموقع» for a night is set above the type's active units. Pure (unit-tested by scripts/admin-format-check.mjs).
import { countWord, type CountNoun } from './format.ts';

export const UNIT: CountNoun = { zero: 'لا وحدات', one: 'وحدة واحدة', two: 'وحدتان', few: 'وحدات', many: 'وحدة', gen: 'وحدة' };

export interface TypeUnits { total: number; active: number; inactive_units: string[] }

/** the row header line: «الوحدات الفعلية: 22 نشطة من 23 (607 غير نشطة في نزيل)» / «الوحدات الفعلية: 10» */
export function unitsLine(u: TypeUnits): string {
  if (u.active === u.total) return `الوحدات الفعلية: ${u.total}`;
  const off = u.inactive_units.length ? ` (${u.inactive_units.join('، ')} غير نشطة في نزيل)` : '';
  return `الوحدات الفعلية: ${u.active} نشطة من ${u.total}${off}`;
}

/** true when the website would sell more rooms of this type on a night than it has active units */
export function overUnits(rooms: number | null | undefined, active: number | null | undefined): boolean {
  return typeof rooms === 'number' && typeof active === 'number' && active > 0 && rooms > active;
}

/** the amber note under a single night's «الغرف المتبقية» */
export function overUnitsNote(rooms: number, active: number): string {
  return `العدد ${rooms} أعلى من الوحدات الفعلية النشطة لهذا النوع (${countWord(active, UNIT)}). يمكنك الحفظ، لكن تأكّد من العدد.`;
}

/** the amber note of a bulk «تحديد المتبقي»: the types whose active units are below N */
export function overUnitsBulkNote(n: number, types: { name: string; active: number }[]): string | null {
  const over = types.filter((t) => overUnits(n, t.active));
  if (!over.length) return null;
  return `العدد ${n} أعلى من الوحدات الفعلية النشطة في: ${over.map((t) => `${t.name} (${t.active})`).join('، ')}. يمكنك التطبيق، لكن تأكّد من العدد.`;
}

/** the screen-reader / title text of a grid cell above the active units */
export function overUnitsCell(active: number): string {
  return `أعلى من الوحدات الفعلية النشطة (${active})`;
}
