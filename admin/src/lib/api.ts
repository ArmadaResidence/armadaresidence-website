// Every read and write of the dashboard. Reads go through PostgREST under RLS; every write goes through a
// permission-checked SQL function that runs in one audit batch and returns its batch_id (phase 2a.1 — undo / revert:
// supabase/migrations/20261026000100_phase2a1_revert.sql); confirm / cancel, user management and the site rebuild go
// through the Edge Functions, which forward the user's JWT.
import { supabase, SUPABASE_URL } from './supabase';
import type { RoomTypeAdmin } from './rooms';
import { CONNECTION, SESSION_ENDED, arabicError, sessionWithin } from './errors';
import type { SiteDeploy } from './siteDeployText';
import { setMealNames } from './format';

export type Role = 'admin' | 'management' | 'sales' | 'reception';
export type Level = 'none' | 'view' | 'edit' | 'publish';
export interface Section {
  key: string;
  label_ar: string;
  sort: number;
  editable: boolean;
  /** the highest level the section offers (media: publish, 1 Nov 2026); absent from an older my_staff → edit */
  max_level?: Level;
}
export interface Me {
  role: Role;
  branch: string | null;
  full_name: string;
  active: boolean;
  /** phase 2a.2: the email code (or a remembered device / an admin backup code) is still to be passed */
  needs_second_factor: boolean;
  /** the 2a.1 name of the same flag (kept by the database for the functions) */
  needs_mfa: boolean;
  /** how this session passed: code | device | backup | null ('totp' only during rollout step 1; none since step 2, 26 Oct 2026) */
  second_factor: 'code' | 'device' | 'backup' | 'totp' | null;
  verified_at: string | null;
  email: string | null;
  /** users:edit — the system admin (backup codes, site defaults) */
  is_admin: boolean;
  /** admins only: unused backup codes */
  backup_codes_left: number | null;
  permissions: Record<string, Level>;
  sections: Section[];
}
export interface Branch {
  slug: string;
  name_ar: string;
  name_en: string;
  sort: number;
}
export interface RoomType {
  id: string;
  branch: string;
  slug: string;
  name_ar: string;
  name_en: string;
  capacity: number;
  extra_beds_max: number;
  bookable: boolean;
  /** «في الصفحة الرئيسية» (7 Nov 2026): the home page's «الغرف والأجنحة» */
  show_home: boolean;
  base_rate: number | null;
  sort: number;
  active: boolean;
  is_test: boolean;
}
export interface CalendarCell {
  room_type_id: string;
  night: string;
  price: number | null;
  override_id: string | null;
  override_label: string | null;
  override_label_en: string | null;
  has_row: boolean;
  rooms_to_sell: number;
  booked: number;
  stop_sell: boolean;
}
export interface RateOverride {
  id: string;
  room_type_id: string;
  date_from: string;
  date_to: string;
  weekdays: number;
  price: number;
  label: string | null;
  label_en: string | null;
  active: boolean;
  created_at: string;
}
export interface Reservation {
  id: string;
  ref: string;
  status: 'request' | 'confirmed' | 'cancelled';
  confirmation: 'instant' | 'staff' | null;
  fallback_reason: string | null;
  /** the room-type name the booking was made with (10 Nov 2026; NULL = «أي غرفة متاحة»), shown instead of today's name */
  room_name_ar: string | null;
  room_name_en: string | null;
  source: string;
  /** «مصدر الحجز» (11 Nov 2026): website, or what staff picked on an internal device (format.ts BOOKING_SOURCE_LABELS) */
  booking_source: string;
  branch: string;
  room_type_id: string | null;
  check_in: string;
  check_out: string;
  nights: number;
  adults: number;
  /** NULL when the guest was not asked (room only in the step form, 6 Dec 2026) — shown «—», never 0 */
  children: number | null;
  children_ages: number[] | null;
  /** the age bands the booking form sent (7 Dec 2026): indexes into pricing → meals → child_tiers; NULL = exact ages */
  children_bands?: number[] | null;
  extra_beds: number;
  breakfast: 'with' | 'without';
  /** the meal plan (6 Dec 2026) and its meals total; the per-night meal prices and child tiers are in pricing → meals */
  meal_plan: string | null;
  meals_total: number | null;
  /** the event meal (13 Dec 2026, «وجبات المناسبات»): its id, the people it seats, its total and its price snapshot */
  meal_event_id?: string | null;
  meal_event_people?: number | null;
  meal_event_total?: number | null;
  meal_event?: EventSnapshot | null;
  needs_coordination: boolean;
  capacity_at_request: number | null;
  guest_name: string;
  phone: string;
  email: string | null;
  notes: string | null;
  locale: string;
  room_total: number | null;
  breakfast_total: number | null;
  extra_beds_total: number | null;
  total: number | null;
  extra_bed_fee_per_night: number | null;
  pricing: Record<string, unknown> | null;
  /** the offer the stay was priced with (2 Nov 2026, «العروض»), the promo code the guest entered, the total before the offer and its discount */
  offer: { slug: string; title_ar: string; title_en: string; kind: string; promo_code?: string | null; discount: number } | null;
  promo_code: string | null;
  base_total: number | null;
  discount_total: number | null;
  confirmed_at: string | null;
  cancelled_at: string | null;
  /** the internal note of a cancellation (since 9 Nov 2026; before, the free-text reason) */
  cancel_reason: string | null;
  /** the reason staff picked (9 Nov 2026, lib/cancel-reasons.ts); null before */
  cancel_reason_code: string | null;
  /** how it was cancelled (6 Dec 2026): dashboard (a holder of «إلغاء الحجوزات»), approval (a request approved), assistant
   *  (the guest in the WhatsApp chat); null before */
  cancelled_via?: 'dashboard' | 'approval' | 'assistant' | null;
  /** 6 Dec 2026: what reception still confirms on a chat booking (an extra bed the guest asked for — never in the total) */
  pending_items?: { kind: 'extra_bed'; count: number; fee_per_night?: number | null }[];
  /** multi-room booking in the chat (16 Dec 2026): one reservation per room, linked by group_id; group_ref = room 1's ref
   *  (the one the guest got), group_size = the rooms, group_no = this room's number (1..size). NULL on a single-room booking */
  group_id?: string | null;
  group_ref?: string | null;
  group_size?: number | null;
  group_no?: number | null;
  /** 6 Dec 2026: cancelled by the guest after the free-cancellation deadline (the assistant cancels anyway; no fee mentioned) */
  cancel_late?: boolean;
  /** 6 Dec 2026: a paid booking cancelled — the holders of «إلغاء الحجوزات» handle the refund; null after «تم الاسترداد» */
  refund_pending_at?: string | null;
  internal_notes: string | null;
  /** the visit's first-touch source (3 Nov 2026): utm values, click-id presence, referrer domain, landing path — no personal data */
  visit?: { utm_source?: string; utm_medium?: string; utm_campaign?: string; utm_content?: string; gclid?: boolean; gbraid?: boolean; wbraid?: boolean; ads_consent?: boolean; fbclid?: boolean; ttclid?: boolean; sccid?: boolean; referrer?: string; landing?: string } | null;
  /** «مصدر الإعلان» (27 Nov 2026): the WhatsApp click-to-chat ad a chat booking came from — internal only, never sent to an ad platform */
  ad_referral?: { platform?: 'facebook' | 'instagram' | 'whatsapp_status' | 'other'; ad_id?: string; campaign?: string; headline?: string; source_url?: string; ctwa_clid?: string; conversation_at?: string; via?: 'conversation' | 'earlier_conversation' | 'same_phone_site' | 'same_phone_staff' } | null;
  payment_status: string;
  is_test: boolean;
  created_at: string;
  updated_at: string;
}
export interface StatusHistory {
  id: number;
  from_status: string | null;
  to_status: string;
  at: string;
  actor_label: string;
  note: string | null;
}
export interface Setting {
  key: string;
  value: unknown;
  updated_at: string;
}
export interface AuditRow {
  id: number;
  at: string;
  /** the staff user who made the change; null for migrations, system jobs, the website, the seed (8 Nov 2026) */
  actor_id: string | null;
  actor_label: string;
  entity: string;
  entity_id: string;
  branch: string | null;
  action: string;
  old: Record<string, unknown> | null;
  new: Record<string, unknown> | null;
  batch_id: string | null;
  reverts_batch: string | null;
}
export interface StaffUser {
  user_id: string;
  email: string;
  last_sign_in_at: string | null;
  invited_at: string | null;
  confirmed: boolean;
  mfa_enrolled: boolean;
  full_name: string | null;
  role: Role | null;
  branch: string | null;
  active: boolean;
  permissions: Record<string, Level>;
}
/** What every write returns: the audit batch the toast can undo. */
export interface Saved {
  ok: boolean;
  batch_id: string;
  count?: number;
}

export function fail(e: { message?: string; code?: string; details?: string; hint?: string } | null, what: string): never {
  const err = new Error(arabicError(e, what)) as Error & { code?: string; details?: string; raw?: string };
  err.code = e?.code;
  err.details = e?.details;
  err.raw = e?.message;
  throw err;
}

export async function me(): Promise<Me | null> {
  const { data, error } = await supabase.rpc('my_staff');
  if (error) fail(error, 'my_staff');
  const m = data as Me | null;
  if (!m) return null;
  return { ...m, permissions: m.permissions ?? {}, sections: m.sections ?? [] };
}
export const level = (m: Me | null, section: string): Level => m?.permissions[section] ?? 'none';
export const canView = (m: Me | null, section: string) => level(m, section) !== 'none';
/** none < view < edit < publish (the database's perm_level order; «الصور» and «المطاعم» offer publish) */
export const levelRank = (l: Level) => ['none', 'view', 'edit', 'publish'].indexOf(l);
export const canEdit = (m: Me | null, section: string) => levelRank(level(m, section)) >= levelRank('edit');
export const canPublish = (m: Me | null, section: string) => level(m, section) === 'publish';
/** the caller's branch scope covers this branch (staff.branch NULL = every branch; the server checks the same) */
export const canBranch = (m: Me | null, branch: string) => !!m && (m.branch === null || m.branch === branch);

export async function branches(): Promise<Branch[]> {
  const { data, error } = await supabase.from('branches').select('slug,name_ar,name_en,sort').order('sort');
  if (error) fail(error, 'branches');
  return data as Branch[];
}

export async function roomTypes(branch?: string): Promise<RoomType[]> {
  let q = supabase.from('room_types').select('*').eq('active', true).order('sort');
  if (branch) q = q.eq('branch', branch);
  const { data, error } = await q;
  if (error) fail(error, 'room_types');
  return data as RoomType[];
}

export async function calendar(branch: string, from: string, to: string): Promise<CalendarCell[]> {
  const { data, error } = await supabase.rpc('staff_calendar', { p_branch: branch, p_from: from, p_to: to });
  if (error) fail(error, 'staff_calendar');
  return data as CalendarCell[];
}

/** Per branch, the last night with a dated rate for a room type offered on the site (public.rates_until, 9 Dec 2026 —
 *  «الأساسي» never prices a stay); null for a branch with none. The site's calendar stops the day after it. */
export async function ratesUntil(): Promise<Record<string, string | null>> {
  const { data, error } = await supabase.rpc('rates_until');
  if (error) fail(error, 'rates_until');
  return (data ?? {}) as Record<string, string | null>;
}

/** The physical units of each room type, from the Nazeel mapping (9 Dec 2026 — information only, never a limit). */
export interface PhysicalUnits {
  room_type_id: string;
  slug: string;
  total: number;
  active: number;
  inactive_units: string[];
  nazeel_types: string[];
  units: string[];
}
export interface BranchUnits {
  branch: string;
  property_code: string | null;
  nazeel_units: number | null;
  active_units: number;
  types: PhysicalUnits[];
  not_online: { unit_no: string; nazeel_type_ar: string; active: boolean }[];
  web_products: { product_code: string; name_ar: string; room_type_id: string | null }[];
}
export async function physicalUnits(branch: string): Promise<BranchUnits> {
  const { data, error } = await supabase.rpc('room_type_physical_units', { p_branch: branch });
  if (error) fail(error, 'room_type_physical_units');
  return data as BranchUnits;
}

export async function overrides(branch: string): Promise<RateOverride[]> {
  const { data, error } = await supabase
    .from('rate_overrides')
    .select('id,room_type_id,date_from,date_to,weekdays,price,label,label_en,active,created_at,room_types!inner(branch)')
    .eq('room_types.branch', branch)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) fail(error, 'rate_overrides');
  return (data as unknown as RateOverride[]).map((r) => ({ ...r }));
}

/* «الوجبات والخطط» (6 Dec 2026; meals, new plans and the periods 13 Dec 2026): meal prices per branch with «يسري من», the
 *  children's tiers (a setting), the meals, the plans with each branch's state today, the periods */
export interface MealRowApi { code: string; name_ar: string; name_en: string; sort: number; active: boolean; builtin: boolean; booked: boolean; in_plans: number; serve_day?: 'next_morning' | 'same_day' }
/** «وجبات المناسبات» (13 Dec 2026): an event and its branch rows (those the user may see), the seats taken (confirmed
 *  people) and whether a booking holds it */
export interface MealEventBranchApi { id: string; branch: string; enabled: boolean; price_adult: number; seats: number; cutoff_at: string; replaces_dinner: boolean; taken: number; held: boolean }
export interface MealEventApi {
  id: string; name_ar: string; name_en: string; description_ar: string | null; description_en: string | null; event_date: string;
  child_tiers: { max_age: number; pct: number }[] | null; created_at: string; phase: 'upcoming' | 'ended'; held: boolean; booked: boolean;
  branches: MealEventBranchApi[];
}
export interface MealPlanStatus { open: boolean; next_change: string | null; until: string | null; from: string | null; reopens: boolean }
export interface MealPlanApi {
  code: string; name_ar: string; name_en: string; meals: string[]; discount_pct: number | null; sort: number; branches: Record<string, boolean>;
  active: boolean; builtin: boolean; booked: boolean; status: Record<string, MealPlanStatus>;
}
export interface MealPeriodApi {
  id: string; branch: string; plan: string; start_date: string; end_date: string; weekdays: number; state: 'closed' | 'open'; note: string | null;
  created_at: string; created_by: string | null; phase: 'current' | 'upcoming' | 'ended';
}
export const mealSettings = () =>
  rpc<{ today: string; prices: { id: string; branch: string; meal: string; effective_from: string; price: number; created_at: string; created_by: string | null; past: boolean }[];
    meals: MealRowApi[]; plans: MealPlanApi[]; periods: MealPeriodApi[]; child_tiers: { max_age: number; pct: number }[]; events?: MealEventApi[] }>('meal_settings');
export const mealEventSave = (p: { id: string | null; name_ar: string; name_en: string; description_ar: string; description_en: string; date: string;
  child_tiers: { max_age: number; pct: number }[] | null; branches: { branch: string; enabled: boolean; price_adult: number; seats: number; cutoff_at: string; replaces_dinner: boolean }[] }) =>
  rpc<Saved & { id: string; created: boolean }>('meal_event_save', {
    p_id: p.id, p_name_ar: p.name_ar, p_name_en: p.name_en, p_description_ar: p.description_ar, p_description_en: p.description_en,
    p_event_date: p.date, p_child_tiers: p.child_tiers, p_branches: p.branches,
  });
export const mealEventSwitch = (event: string, branch: string, enabled: boolean) => rpc<Saved>('meal_event_switch', { p_event: event, p_branch: branch, p_enabled: enabled });
export const mealEventDelete = (id: string) => rpc<Saved>('meal_event_delete', { p_id: id });
export const mealServeDaySet = (code: string, value: 'next_morning' | 'same_day') => rpc<Saved>('meal_serve_day_set', { p_code: code, p_serve_day: value });
export const mealPriceSet = (branch: string, meal: string, from: string, price: number) =>
  rpc<Saved & { id: string; previous: number | null }>('meal_price_set', { p_branch: branch, p_meal: meal, p_from: from, p_price: price });
export const mealPriceDelete = (id: string) => rpc<Saved>('meal_price_delete', { p_id: id });
export const mealPlanSave = (p: { code: string; name_ar: string; name_en: string; discount_pct: number | null; sort: number; branches: Record<string, boolean>; meals?: string[] | null; active?: boolean | null }) =>
  rpc<Saved & { previous: unknown }>('meal_plan_save', {
    p_code: p.code, p_name_ar: p.name_ar, p_name_en: p.name_en, p_discount_pct: p.discount_pct, p_sort: p.sort, p_branches: p.branches,
    p_meals: p.meals ?? null, p_active: p.active ?? null,
  });
export const mealSave = (code: string | null, name_ar: string, name_en: string, sort: number, active: boolean) =>
  rpc<Saved & { code: string; created: boolean }>('meal_save', { p_code: code, p_name_ar: name_ar, p_name_en: name_en, p_sort: sort, p_active: active });
export const mealDelete = (code: string) => rpc<Saved>('meal_delete', { p_code: code });
export const mealPlanCreate = (p: { name_ar: string; name_en: string; meals: string[]; discount_pct: number | null; sort: number }) =>
  rpc<Saved & { code: string }>('meal_plan_create', { p_name_ar: p.name_ar, p_name_en: p.name_en, p_meals: p.meals, p_discount_pct: p.discount_pct, p_sort: p.sort });
export const mealPlanDelete = (code: string) => rpc<Saved>('meal_plan_delete', { p_code: code });
export const mealPeriodSave = (p: { id: string | null; branches: string[]; plans: string[]; start: string; end: string; weekdays: number; state: 'closed' | 'open'; note: string }) =>
  rpc<Saved & { ids: string[]; bookings: number }>('meal_period_save', {
    p_id: p.id, p_branches: p.branches, p_plans: p.plans, p_start: p.start, p_end: p.end, p_weekdays: p.weekdays, p_state: p.state, p_note: p.note,
  });
export const mealPeriodDelete = (id: string) => rpc<Saved>('meal_period_delete', { p_id: id });
export const mealPeriodBookings = (branches: string[], plans: string[], from: string, to: string, weekdays: number) =>
  rpc<{ count: number }>('meal_period_bookings', { p_branches: branches, p_plans: plans, p_from: from, p_to: to, p_weekdays: weekdays });
/** the names of plans and meals added from «الوجبات والخطط» for the bookings' labels (format.ts → setMealNames); a user
 *  without settings: view keeps the codes' labels — never an error on the page */
export async function primeMealNames(): Promise<void> {
  try {
    const r = await mealSettings();
    setMealNames(Object.fromEntries(r.plans.map((p) => [p.code, p.name_ar])), Object.fromEntries(r.meals.map((m) => [m.code, m.name_ar])));
  } catch {
    /* the built-in labels stay */
  }
}

async function rpcSaved(fn: string, args: Record<string, unknown>): Promise<Saved> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) fail(error, fn);
  return data as Saved;
}

export const setBaseRate = (roomTypeId: string, rate: number | null) => rpcSaved('set_base_rate', { p_room_type: roomTypeId, p_rate: rate });
export const setRoomBookable = (roomTypeId: string, bookable: boolean) => rpcSaved('set_room_bookable', { p_room_type: roomTypeId, p_bookable: bookable });
/** «في الصفحة الرئيسية» of a room type (7 Nov 2026): the home page's «الغرف والأجنحة» */
export const setRoomHome = (roomTypeId: string, on: boolean) => rpcSaved('set_room_home', { p_room_type: roomTypeId, p_on: on });
/* «الغرف» — room types managed from the dashboard (10 Nov 2026): add / edit / show-hide / reorder / delete, one audited,
   undoable batch each (public.room_type_save … room_type_delete) */
export async function roomTypesAdmin(): Promise<RoomTypeAdmin[]> {
  const { data, error } = await supabase.rpc('room_types_admin');
  if (error) fail(error, 'room_types_admin');
  return (data ?? []) as RoomTypeAdmin[];
}
export async function roomTypeSave(id: string | null, p: Record<string, unknown>): Promise<Saved & { id: string; slug: string; missing: string[] }> {
  const { data, error } = await supabase.rpc('room_type_save', { p_id: id, p });
  if (error) fail(error, 'room_type_save');
  return data as Saved & { id: string; slug: string; missing: string[] };
}
export const roomTypeSetOnSite = (id: string, on: boolean) => rpcSaved('room_type_set_on_site', { p_id: id, p_on: on });
export const roomTypesReorder = (branch: string, ids: string[]) => rpcSaved('room_types_reorder', { p_branch: branch, p_ids: ids });
export const roomTypeDelete = (id: string) => rpcSaved('room_type_delete', { p_id: id });
export const addOverride = (roomTypeIds: string[], from: string, to: string, weekdays: number, price: number, label: string, labelEn = '', replaceSingle = false) =>
  rpcSaved('add_rate_override', { p_room_types: roomTypeIds, p_from: from, p_to: to, p_weekdays: weekdays, p_price: price, p_label: label || null, p_label_en: labelEn || null, p_replace_single: replaceSingle });
export const setOverrideActive = (id: string, active: boolean) => rpcSaved('set_override_active', { p_id: id, p_active: active });

export interface InventoryEdit {
  roomTypeIds: string[];
  from: string;
  to: string;
  weekdays?: number;
  rooms?: number | null;
  delta?: number | null;
  stopSell?: boolean | null;
  expected?: number | null;
}
export const setInventory = (e: InventoryEdit) =>
  rpcSaved('set_inventory', {
    p_room_types: e.roomTypeIds,
    p_from: e.from,
    p_to: e.to,
    p_weekdays: e.weekdays ?? 127,
    p_rooms: e.rooms ?? null,
    p_delta: e.delta ?? null,
    p_stop_sell: e.stopSell ?? null,
    p_expected: e.expected ?? null,
  });

export const setSetting = (key: string, value: unknown) => rpcSaved('set_setting', { p_key: key, p_value: value });

export interface PermissionEdit {
  matrix?: Record<string, Level>;
  role?: Role;
  applyPreset?: boolean;
  setBranch?: boolean;
  branch?: string | null;
}
export async function setPermissions(userId: string, e: PermissionEdit): Promise<Saved & { permissions: Record<string, Level> }> {
  const { data, error } = await supabase.rpc('set_permissions', {
    p_user: userId,
    p_matrix: e.matrix ?? null,
    p_role: e.role ?? null,
    p_set_branch: e.setBranch ?? false,
    p_branch: e.branch ?? null,
    p_apply_preset: e.applyPreset ?? false,
  });
  if (error) fail(error, 'set_permissions');
  return data as Saved & { permissions: Record<string, Level> };
}

/** Reverse one audit batch (undo toast and the audit screen). Throws the Arabic conflict / permission message. */
export async function revertBatch(batchId: string): Promise<Saved & { rows: number }> {
  const { data, error } = await supabase.rpc('revert_batch', { p_batch: batchId });
  if (error) fail(error, 'revert_batch');
  return data as Saved & { rows: number };
}

export interface ReservationFilter {
  branch?: string;
  status?: string;
  needsCoordination?: boolean;
  confirmation?: 'instant' | 'staff' | 'request';
  roomTypeId?: string;
  stayFrom?: string;
  stayTo?: string;
  createdFrom?: string;
  createdTo?: string;
  search?: string;
  /** «الوصول اليوم» / «المغادرة اليوم» from the overview (4 Nov 2026): an exact arrival / departure date */
  arriveOn?: string;
  departOn?: string;
  /** «مصدر الحجز» (11 Nov 2026): one reservations.booking_source key */
  bookingSource?: string;
}
/** the rooms of one multi-room booking (16 Dec 2026), in room order — RLS decides as for the list */
export async function groupRooms(groupId: string): Promise<Pick<Reservation, 'id' | 'ref' | 'status' | 'group_no'>[]> {
  const { data, error } = await supabase.from('reservations').select('id, ref, status, group_no').eq('group_id', groupId).order('group_no');
  if (error) throw new Error(arabicError(error, 'groupRooms'));
  return (data ?? []) as Pick<Reservation, 'id' | 'ref' | 'status' | 'group_no'>[];
}
export async function reservations(f: ReservationFilter, limit = 200): Promise<Reservation[]> {
  let q = supabase.from('reservations').select('*').order('created_at', { ascending: false }).limit(limit);
  if (f.branch) q = q.eq('branch', f.branch);
  if (f.status) q = q.eq('status', f.status);
  if (f.needsCoordination) q = q.eq('needs_coordination', true);
  if (f.confirmation === 'instant' || f.confirmation === 'staff') q = q.eq('confirmation', f.confirmation);
  if (f.confirmation === 'request') q = q.eq('status', 'request');
  if (f.roomTypeId) q = q.eq('room_type_id', f.roomTypeId);
  if (f.stayFrom) q = q.gte('check_out', f.stayFrom);
  if (f.stayTo) q = q.lte('check_in', f.stayTo);
  if (f.arriveOn) q = q.eq('check_in', f.arriveOn);
  if (f.departOn) q = q.eq('check_out', f.departOn);
  if (f.bookingSource) q = q.eq('booking_source', f.bookingSource);
  if (f.createdFrom) q = q.gte('created_at', f.createdFrom + 'T00:00:00+03:00');
  if (f.createdTo) q = q.lte('created_at', f.createdTo + 'T23:59:59+03:00');
  if (f.search) {
    const s = f.search.trim().replace(/[%,()]/g, '');
    if (s) q = q.or(`ref.ilike.%${s}%,guest_name.ilike.%${s}%,phone.ilike.%${s}%`);
  }
  const { data, error } = await q;
  if (error) fail(error, 'reservations');
  return data as Reservation[];
}

export async function reservationHistory(id: string): Promise<StatusHistory[]> {
  const { data, error } = await supabase.from('reservation_status_history').select('id,from_status,to_status,at,actor_label,note').eq('reservation_id', id).order('at');
  if (error) fail(error, 'history');
  return data as StatusHistory[];
}

export async function saveInternalNotes(id: string, notes: string): Promise<void> {
  const { error, count } = await supabase.from('reservations').update({ internal_notes: notes || null }, { count: 'exact' }).eq('id', id);
  if (error) fail(error, 'internal_notes');
  if (count === 0) throw new Error('لا صلاحية لتعديل الملاحظات.');
}

/** One WhatsApp send attempt to the guest (public.whatsapp_messages; RLS = the booking's own visibility). */
export interface WhatsAppMessage {
  id: string;
  template: 'booking_request_received' | 'booking_confirmed' | 'booking_cancelled' | 'arrival_reminder' | 'stay_review';
  language: string;
  status: string;
  error_code: string | null;
  ycloud_id: string | null;
  trigger: string;
  created_at: string;
  /** the Meta template sent (9 Nov 2026): booking_cancelled_v2, or booking_cancelled = the v1 fallback; null = older rows */
  meta_template: string | null;
  /** booking_cancelled: the reason whose phrase the message carried */
  reason_code: string | null;
}
export async function whatsappMessages(reservationId: string): Promise<WhatsAppMessage[]> {
  const { data, error } = await supabase.from('whatsapp_messages').select('id,template,language,status,error_code,ycloud_id,trigger,created_at,meta_template,reason_code').eq('reservation_id', reservationId).order('created_at').order('id');
  if (error) fail(error, 'whatsapp_messages');
  return data as WhatsAppMessage[];
}

export async function edge<T>(fn: string, body: unknown): Promise<T> {
  const { data: s } = await sessionWithin(supabase.auth.getSession());
  const jwt = s.session?.access_token;
  if (!jwt) throw new Error(SESSION_ENDED);
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/${fn}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    // fetch rejects without a response only for a network or CORS failure (the browser hides which)
    console.error(`[${fn}] network or CORS failure`);
    throw new Error(CONNECTION);
  }
  const text = await res.text();
  let json: unknown = text;
  try {
    json = JSON.parse(text);
  } catch { /* text */ }
  if (!res.ok) {
    if (res.status === 401) throw new Error(SESSION_ENDED); // the gateway refused the token
    const e = json as { error?: string; message?: string } | null;
    const msg = e?.error ?? e?.message ?? `${fn}: ${res.status}`;
    throw new Error(arabicError({ message: msg, code: res.status === 403 ? '42501' : undefined }, fn));
  }
  return json as T;
}

export interface ConfirmResult {
  ok: boolean;
  reason?: string;
  /** reason meal_event_seats (13 Dec 2026): the event's name */
  event?: string;
  nights?: CalendarCell[];
  ref?: string;
  /** a multi-room booking (16 Dec 2026): the room that could not be confirmed (the others rolled back) */
  room_ref?: string;
  low?: { night: string; left: number }[];
  emails?: Record<string, string | null> | null;
  /** the status changed but a notification did not go out (the function logged the ref) */
  notify_failed?: boolean;
}
/** an event meal on a booking: the snapshot submit_booking stored (internal.price_event) */
export interface EventSnapshot {
  id: string;
  name_ar: string;
  name_en: string;
  date: string;
  ok?: boolean;
  people: number;
  gross: number | null;
  dinner_credit?: { night: string; total: number } | null;
  total: number | null;
}
export const confirmReservation = (id: string, roomTypeId: string | null) => edge<ConfirmResult>('booking-admin', { action: 'confirm', id, room_type_id: roomTypeId });
export const resendWhatsApp = (id: string, template: string) => edge<{ ok: boolean; reason?: string; whatsapp?: { accepted: boolean; status: string; error_code: string | null } }>('booking-admin', { action: 'whatsapp-resend', id, template });
/** 9 Nov 2026: a picked reason (required) + an optional internal note (never sent to the guest) */
export const cancelReservation = (id: string, reasonCode: string, note: string) => edge<{ ok: boolean; already?: boolean; emails?: Record<string, string | null> | null; notify_failed?: boolean; guest_notified?: boolean; whatsapp?: { accepted: boolean; status: string; error_code: string | null; fallback?: boolean } | null }>('booking-admin', { action: 'cancel', id, reason_code: reasonCode, note });

/** «طلب إلغاء» (Ahmed, 6 Dec 2026 — DECISIONS.md 2026-12-06): a user without «إلغاء الحجوزات» asks; the booking stays as
 *  it is until a holder approves. ONE email goes to the holders in the booking's branch (booking-admin). */
export const cancelRequest = (id: string, reasonCode: string, note: string) =>
  edge<{ ok: boolean; created?: boolean; pending?: boolean; already_cancelled?: boolean; request_id?: string; ref?: string; emailed?: boolean }>('booking-admin', { action: 'cancel-request', id, reason_code: reasonCode, note });
/** «موافقة»: the normal cancellation (inventory, the guest's email and WhatsApp), as the approver */
export const approveCancelRequest = (requestId: string) =>
  edge<{ ok: boolean; decided?: boolean; status?: string; ref?: string; notify_failed?: boolean; guest_notified?: boolean; was?: string }>('booking-admin', { action: 'cancel-approve', id: requestId });
/** «رفض»: a reason (3–500 letters); the booking stays as it is */
export const rejectCancelRequest = (requestId: string, reason: string, guestReply?: string) =>
  edge<{ ok: boolean; decided?: boolean; rejected?: boolean; ref?: string; guest_reply?: boolean; reply?: 'sent' | 'test' | 'flagged' | 'failed' }>('booking-admin', { action: 'cancel-reject', id: requestId, note: reason, ...(guestReply ? { guest_reply: guestReply } : {}) });
/** 6 Dec 2026: the paid bookings cancelled and waiting for a refund (the holders' alert) and «تم الاسترداد» */
export const refundsPending = () => rpc<number>('staff_refunds_pending');
export const refundDone = (id: string) => rpc<{ ok: boolean; already?: boolean; ref: string }>('staff_refund_done', { p_id: id });
export interface CancelRequest {
  id: string;
  reservation_id: string;
  ref: string;
  branch: string;
  source: 'staff' | 'assistant';
  reason_code: string;
  note: string | null;
  why: 'past_deadline' | 'not_confirmed' | 'phone_mismatch' | null;
  status: 'pending' | 'approved' | 'rejected' | 'closed';
  requested_label: string;
  mine: boolean;
  decided_label: string | null;
  decided_at: string | null;
  reject_reason: string | null;
  created_at: string;
  is_test: boolean;
  guest_name: string;
  check_in: string;
  check_out: string;
  booking_status: string;
  room_name_ar: string | null;
  /** 6 Dec 2026: the guest asked in a conversation — a rejection needs a short reply to the guest */
  needs_reply?: boolean;
  reject_reply?: string | null;
  /** the reply's message status in the conversation (sent / delivered / read / failed …) */
  reply_status?: string | null;
}
export const cancelRequests = (status: 'pending' | 'decided' | 'mine' | 'all' = 'pending') => rpc<CancelRequest[]>('staff_cancel_requests', { p_status: status, p_limit: 200 });
export const cancelRequestsPending = () => rpc<number>('staff_cancel_requests_pending');
/** the requests of one booking (the latest first; RLS: bookings view + branch) */
export async function cancelRequestsOf(reservationId: string): Promise<CancelRequest[]> {
  const all = await cancelRequests('all');
  return (all ?? []).filter((q) => q.reservation_id === reservationId);
}

/** «تسجيل أعمار الأطفال» (27 Nov 2026): a request with children + breakfast stored without the ages (reason needs_ages).
 *  public.staff_set_children_ages stores one age per child and re-prices the stay like the confirm; never undoable. */
export const setChildrenAges = (id: string, ages: number[]) =>
  rpc<{ ok: boolean; ref: string; batch_id: string; reason: string | null; total: number | null; breakfast_total: number | null }>('staff_set_children_ages', { p_id: id, p_ages: ages });

/** «حذف نهائي» (10 Nov 2026): the system admin deletes a booking cancelled as «حجز تجريبي», after typing its ref back.
 *  public.admin_test_booking_delete archives the booking and every row it alone created first (deleted_test_bookings). */
export async function deleteTestBooking(id: string, ref: string): Promise<{ ok: boolean; ref: string; batch_id: string; profile_deleted: boolean }> {
  const { data, error } = await supabase.rpc('admin_test_booking_delete', { p_id: id, p_ref: ref });
  if (error) fail(error, 'admin_test_booking_delete');
  return data as { ok: boolean; ref: string; batch_id: string; profile_deleted: boolean };
}
/** «استرجاع» of a deleted test booking from its delete batch («السجل»): it comes back cancelled, same ref */
export async function restoreTestBooking(batchId: string): Promise<{ ok: boolean; ref: string; already?: boolean }> {
  const { data, error } = await supabase.rpc('admin_test_booking_restore', { p_batch: batchId });
  if (error) fail(error, 'admin_test_booking_restore');
  return data as { ok: boolean; ref: string; already?: boolean };
}
export interface DeletedTestBooking {
  batch_id: string;
  ref: string;
  branch: string;
  check_in: string;
  check_out: string;
  total: number | null;
  deleted_at: string;
  deleted_by_label: string;
  restored_at: string | null;
  restored_by_label: string | null;
}
/** the archive entries of these delete batches — the system admin only (RLS); anyone else gets none */
export async function deletedTestBookings(batchIds: string[]): Promise<DeletedTestBooking[]> {
  if (!batchIds.length) return [];
  const { data, error } = await supabase
    .from('deleted_test_bookings')
    .select('batch_id,ref,branch,check_in,check_out,total,deleted_at,deleted_by_label,restored_at,restored_by_label')
    .in('batch_id', batchIds);
  if (error) return [];
  return (data ?? []) as DeletedTestBooking[];
}

/** 9 Nov 2026: is the YCloud webhook registered (opt-outs arrive)? — public.wa_webhook, readable with settings or eyab_wa view */
export async function waWebhookRegistered(): Promise<boolean> {
  const { data, error } = await supabase.from('wa_webhook').select('registered_at').limit(1);
  if (error) fail(error, 'wa_webhook');
  return (data ?? []).length > 0;
}
export async function settings(): Promise<Setting[]> {
  const { data, error } = await supabase.from('settings').select('key,value,updated_at');
  if (error) fail(error, 'settings');
  return data as Setting[];
}
/** C3 (28 Oct 2026): «تنبيه السعر المرتفع: مضاعف السعر الأساسي» — 10 when unset */
export async function rateMultiplier(): Promise<number> {
  const { data, error } = await supabase.from('settings').select('value').eq('key', 'rate_high_multiplier').maybeSingle();
  if (error) fail(error, 'settings');
  const n = Number((data as { value: unknown } | null)?.value ?? 10);
  return Number.isFinite(n) && n >= 2 ? Math.floor(n) : 10;
}

// ── bilingual labels (C4, 28 Oct 2026) ───────────────────────────────────────────────────────────────────────────
export interface LabelPairRow {
  ar: string;
  en: string;
}
/** the seed glossary (public.label_glossary), active pairs in their order */
export async function labelGlossary(): Promise<LabelPairRow[]> {
  const { data, error } = await supabase.from('label_glossary').select('ar,en').eq('active', true).order('sort');
  if (error) fail(error, 'label_glossary');
  return (data ?? []) as LabelPairRow[];
}
/** the label-suggest function: a translation of a short label, or null (unavailable, refused, rate-limited, failed —
 *  the field shows nothing and no error); `signal` aborts (the dashboard gives it 4 s) */
export async function labelSuggest(text: string, from: 'ar' | 'en', signal?: AbortSignal, kind: 'label' | 'alt' | 'text' = 'label'): Promise<string | null> {
  const { data: s } = await sessionWithin(supabase.auth.getSession());
  const jwt = s.session?.access_token;
  if (!jwt) return null;
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/label-suggest`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(kind === 'label' ? { text, from } : { text, from, kind }),
      signal,
    });
    if (!res.ok) return null;
    const j = (await res.json().catch(() => null)) as { ok?: boolean; label?: string } | null;
    return j?.ok && typeof j.label === 'string' && j.label.trim() ? j.label.trim() : null;
  } catch {
    return null;
  }
}

/** «المستخدم» in «السجل» (8 Nov 2026): a staff user's id, or NO_ACTOR for the entries without a recorded actor */
export const NO_ACTOR = 'none';
export async function audit(f: { branch?: string; entity?: string; actor?: string; from?: string; to?: string }, limit = 300, before?: number): Promise<AuditRow[]> {
  let q = supabase.from('audit_log').select('id,at,actor_id,actor_label,entity,entity_id,branch,action,old,new,batch_id,reverts_batch').order('id', { ascending: false }).limit(limit);
  if (f.branch) q = q.eq('branch', f.branch);
  if (f.entity) q = q.eq('entity', f.entity);
  if (f.actor === NO_ACTOR) q = q.is('actor_id', null);
  else if (f.actor) q = q.eq('actor_id', f.actor);
  if (f.from) q = q.gte('at', f.from + 'T00:00:00+03:00');
  if (f.to) q = q.lte('at', f.to + 'T23:59:59+03:00');
  if (before) q = q.lt('id', before);
  const { data, error } = await q;
  if (error) fail(error, 'audit_log');
  return data as AuditRow[];
}
/** «السجل» (8 Nov 2026): name and sign-in email of every staff user and every recorded actor (audit:view) */
export interface AuditActor {
  user_id: string;
  full_name: string | null;
  email: string | null;
  active: boolean;
  is_staff: boolean;
}
export async function auditActors(): Promise<AuditActor[]> {
  const { data, error } = await supabase.rpc('audit_actors');
  if (error) fail(error, 'audit_actors');
  return (data ?? []) as AuditActor[];
}
/** The batches among `ids` that a later revert reversed (and whose revert was not itself reverted). */
export async function revertedBatches(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const { data, error } = await supabase.from('audit_log').select('batch_id,reverts_batch').in('reverts_batch', ids);
  if (error) fail(error, 'audit_log');
  const reverts = (data ?? []) as { batch_id: string | null; reverts_batch: string }[];
  const revertIds = reverts.map((r) => r.batch_id).filter((x): x is string => !!x);
  let undone = new Set<string>();
  if (revertIds.length) {
    const { data: d2 } = await supabase.from('audit_log').select('reverts_batch').in('reverts_batch', revertIds);
    undone = new Set(((d2 ?? []) as { reverts_batch: string }[]).map((r) => r.reverts_batch));
  }
  return new Set(reverts.filter((r) => !r.batch_id || !undone.has(r.batch_id)).map((r) => r.reverts_batch));
}

export const listUsers = () => edge<{ ok: boolean; users: StaffUser[] }>('admin-users', { action: 'list' });
export const inviteUser = (email: string, full_name: string, role: Role, branch: string | null) => edge<{ ok: boolean; user_id: string }>('admin-users', { action: 'invite', email, full_name, role, branch });
export const updateUser = (user_id: string, patch: Partial<{ full_name: string; active: boolean }>) => edge<{ ok: boolean }>('admin-users', { action: 'update', user_id, ...patch });
export const resendLink = (user_id: string) => edge<{ ok: boolean; type: string }>('admin-users', { action: 'resend', user_id });

/** Ask for a rebuild of the static site (extra-bed fee, room availability). Never throws: the UI shows the fallback line.
 * A dispatched rebuild is announced with the window event `armada:site-rebuild` (lib/siteDeploy.ts shows «جارٍ تحديث الموقع»). */
export async function siteRebuild(reason: 'settings' | 'rooms' | 'media' | 'dining' | 'offers' | 'blog' | 'faq' | 'content' | 'reviews' | 'partner_logos', job?: string): Promise<{ ok: boolean; dispatched?: boolean; reason?: string }> {
  try {
    const r = await edge<{ ok: boolean; dispatched?: boolean; reason?: string }>('site-rebuild', job ? { reason, job } : { reason });
    if (r.ok && r.dispatched) window.dispatchEvent(new Event('armada:site-rebuild'));
    return r;
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
}

/** The website's last deploy as the deploy workflow reported it (public.site_deploy_status, any staff member; 6 Nov 2026). */
export const siteDeployStatus = () => rpc<SiteDeploy>('site_deploy_status');


// ── second step (phase 2a.2 C, 26 Oct 2026) ──────────────────────────────────────────────────────────────────────
export interface CodeSend {
  ok: boolean;
  reason?: 'too_soon' | 'rate_limit' | 'send_failed' | 'not_staff' | 'no_session' | string;
  retry_after?: number | null;
  resend_after?: number;
  expires_in?: number;
}
/** login-code function: email a 6-digit code to the signed-in user. Answers its reason on 429 / 502 (never throws for
 * those); throws only for a lost session or the network. */
export async function sendLoginCode(): Promise<CodeSend> {
  const { data: s } = await sessionWithin(supabase.auth.getSession());
  const jwt = s.session?.access_token;
  if (!jwt) throw new Error(SESSION_ENDED);
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/login-code`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'send' }),
    });
  } catch {
    console.error('[login-code] network or CORS failure');
    throw new Error(CONNECTION);
  }
  if (res.status === 401) throw new Error(SESSION_ENDED);
  const j = (await res.json().catch(() => ({}))) as CodeSend;
  return { ...j, ok: res.ok && !!j.ok };
}
async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) fail(error, fn);
  return data as T;
}
export interface CodeCheck {
  ok: boolean;
  reason?: 'wrong' | 'locked' | 'expired' | 'none' | 'unknown' | 'revoked';
  attempts_left?: number;
  device_token?: string | null;
  left?: number;
}
export const verifyLoginCode = (code: string, remember: boolean, label: string) => rpc<CodeCheck>('verify_login_code', { p_code: code, p_remember: remember, p_label: label });
export const useRememberedDevice = (token: string) => rpc<CodeCheck>('use_remembered_device', { p_token: token });
export const useBackupCode = (code: string) => rpc<CodeCheck>('use_backup_code', { p_code: code });
export const generateBackupCodes = () => rpc<{ ok: boolean; codes: string[]; generated_at: string }>('generate_backup_codes');
export const revokeDevices = (userId: string) => rpc<{ ok: boolean; count: number }>('revoke_devices', { p_user: userId });
export interface Device {
  id: string;
  label: string;
  created_at: string;
  last_used_at: string | null;
  expires_at: string;
}
export interface StaffSecurity {
  user_id: string;
  devices: Device[];
  last_code_at: string | null;
  backup_codes_left: number | null;
}
export const staffSecurity = () => rpc<StaffSecurity[] | null>('staff_security');
export interface MySecurity {
  devices: Device[];
  current_device: string | null;
  second_factor: 'code' | 'device' | 'backup' | null;
  fresh: boolean;
  is_admin: boolean;
  backup_codes_left: number | null;
}
export const mySecurity = () => rpc<MySecurity | null>('my_security');

// ── site defaults (phase 2a.2 D, system admin only) ──────────────────────────────────────────────────────────────
export interface DefaultsSave {
  id: string;
  saved_at: string;
  saved_by: string;
  label: string | null;
  kind: 'manual' | 'auto_before_restore';
  is_default: boolean;
}
export interface DefaultsList {
  saves: DefaultsSave[];
  last_restore: { at: string; by: string; count: number; batch_id: string } | null;
}
export interface DefaultsChange {
  group: 'switches' | 'fees' | 'limits' | 'rooms' | 'base_rates';
  key: string;
  branch?: string;
  id?: string;
  name_ar?: string;
  current: unknown;
  target: unknown;
}
export interface DefaultsDiff {
  ok: boolean;
  reason?: 'none';
  id?: string;
  label?: string | null;
  kind?: 'manual' | 'auto_before_restore';
  saved_at?: string;
  saved_by?: string;
  is_default?: boolean;
  changes: DefaultsChange[];
  skipped: { id: string; name_ar: string; branch: string }[];
  not_covered: { id: string; name_ar: string; branch: string }[];
  switch_on: { key: string; branch: string }[];
  rebuild_needed: boolean;
  hash: string;
}
export const saveDefaults = (label: string) => rpc<Saved & { id: string }>('save_site_defaults', { p_label: label || null });
export const defaultsList = () => rpc<DefaultsList>('site_defaults_list');
export const defaultsDiff = (id?: string) => rpc<DefaultsDiff>('site_defaults_diff', { p_id: id ?? null });
export const restoreDefaults = (id: string | undefined, hash: string, ackSwitches: boolean) =>
  rpc<Saved & { count: number; rebuild_needed: boolean }>('restore_site_defaults', { p_id: id ?? null, p_expected_hash: hash, p_ack_switches: ackSwitches });
export async function defaultsBatches(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const { data, error } = await supabase.rpc('site_defaults_batches', { p_ids: ids });
  if (error) return new Set();
  return new Set((data as string[] | null) ?? []);
}

// ── media «الصور» (1 Nov 2026) ───────────────────────────────────────────────────────────────────────────────────
// Reads: public.media_library (media_items + pending) and media_publish_jobs under RLS (media view + branch scope);
// media_overview() for every target's check (the same rules media_publish applies). Writes: the media_* RPCs (one audit
// batch each; media batches are never undoable). The bytes go to the private bucket through signed upload URLs that
// the storage policy issues only for the caller's own pending item (lib/media.ts uploads them with progress).
export type MediaTarget = 'home' | 'branch' | 'room' | 'section' | 'dining' | 'hall' | 'place' | 'partners' | 'offer' | 'blog';
/** 'mobile' (7 Nov 2026): «صورة الجوال» of a hero slide or a branch cover — `mobile_of` names that photo */
export type MediaSlot = 'cover' | 'gallery' | 'story-entrance' | 'story-lobby' | 'story-rooms' | 'story-dining' | 'hero-poster' | 'hero-video' | 'mobile';
export interface MediaItem {
  id: string;
  target: MediaTarget;
  target_key: string;
  branch: string | null;
  slot: MediaSlot;
  /** «صورة الجوال» (7 Nov 2026): the desktop photo this phone photo belongs to */
  mobile_of?: string | null;
  sort: number;
  alt_ar: string;
  alt_en: string;
  focal_x: number;
  focal_y: number;
  kind: 'image' | 'video';
  file_name: string;
  mime: string;
  width: number | null;
  height: number | null;
  duration: number | null;
  bytes: number;
  sha256: string;
  original_path: string;
  thumb_path: string | null;
  preview_path: string | null;
  upload_state: 'pending' | 'ready';
  status: 'draft' | 'published' | 'archived';
  live: Record<string, unknown> | null;
  published_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  /** a publish of the target would change the site (computed by the database) */
  pending: boolean;
  /** «إظهار في المعرض» (2 Nov 2026): shown on /gallery/ (branch, room, dining and hall targets) */
  in_gallery: boolean;
}
export interface MediaMissing {
  code: 'cover' | 'story-entrance' | 'story-lobby' | 'story-rooms' | 'story-dining' | 'hero-poster' | 'hero-slides' | 'alt';
  item?: string;
  lang?: 'ar' | 'en';
  /** hero-slides (6 Nov 2026): how many photos there are, and the 3–8 asked */
  count?: number;
  min?: number;
  max?: number;
}
/** the home hero (6 Nov 2026): a video or «صور متتابعة»; `mode` is the draft, `live_mode` what the site shows */
export type HeroMode = 'video' | 'photos';
export interface MediaWarning {
  code: 'gallery_low' | 'gallery_high';
  count: number;
  min: number;
  max: number;
}
export interface MediaCheck {
  missing: MediaMissing[];
  warnings: MediaWarning[];
  uploading: number;
  pending: boolean;
  live: number;
  items: number;
  /** the home target only (6 Nov 2026) */
  mode?: { mode: HeroMode; live_mode: HeroMode } | null;
}
export interface MediaTargetRow {
  target: MediaTarget;
  key: string;
  branch: string | null;
  name_ar?: string;
  check: MediaCheck;
}
export interface MediaJob {
  id: string;
  targets: { target: MediaTarget; key: string }[];
  dry_run: boolean;
  status: 'queued' | 'building' | 'published' | 'failed';
  dispatch: 'dispatched' | 'no_token' | 'failed' | null;
  requested_label: string | null;
  requested_at: string;
  started_at: string | null;
  finished_at: string | null;
  run_url: string | null;
  error: string | null;
}
export interface MediaPublishResult {
  ok: boolean;
  reason?: 'blocked' | 'nothing';
  job_id?: string;
  published?: { target: MediaTarget; key: string; warnings: MediaWarning[] }[];
  ready?: { target: MediaTarget; key: string; warnings: MediaWarning[] }[];
  blocked?: { target: MediaTarget; key: string; missing: MediaMissing[]; uploading: number }[];
}
export interface MediaBegin {
  target: MediaTarget;
  key: string;
  slot: MediaSlot;
  /** «صورة الجوال» (7 Nov 2026): the desktop photo it belongs to (slot mobile) */
  mobileOf?: string;
  fileName: string;
  mime: string;
  bytes: number;
  sha256: string;
  width: number | null;
  height: number | null;
  duration: number | null;
  preview: boolean;
}
export type MediaShaHit = { sha256: string; id: string; target: MediaTarget; key: string; slot: MediaSlot };

export async function mediaOverview(): Promise<MediaTargetRow[]> {
  const { data, error } = await supabase.rpc('media_overview');
  if (error) fail(error, 'media_overview');
  return (data ?? []) as MediaTargetRow[];
}
export async function mediaItems(target: MediaTarget, key: string, archived = false): Promise<MediaItem[]> {
  let q = supabase.from('media_library').select('*').eq('target', target).eq('target_key', key);
  q = archived ? q.eq('status', 'archived') : q.neq('status', 'archived');
  const { data, error } = await q.order('sort').order('created_at');
  if (error) fail(error, 'media_library');
  return (data ?? []) as MediaItem[];
}
/** The publish jobs' columns the dashboard reads (10 Nov 2026: run_url is not among them — the GitHub run link is for the
 *  system admin only, read through public.media_job_links(), which answers no row for anyone else). */
export const JOB_COLS = 'id,targets,dry_run,status,dispatch,requested_label,requested_at,started_at,finished_at,error';
/** the jobs with their run links filled in when the caller is the system admin (else run_url stays null) */
export async function withRunLinks(jobs: MediaJob[]): Promise<MediaJob[]> {
  const out = jobs.map((j) => ({ ...j, run_url: null as string | null }));
  if (!out.length) return out;
  const { data, error } = await supabase.rpc('media_job_links', { p_ids: out.map((j) => j.id) });
  if (error || !data) return out; // a link is never needed to read a job
  const links = new Map((data as { id: string; run_url: string }[]).map((x) => [x.id, x.run_url]));
  return out.map((j) => ({ ...j, run_url: links.get(j.id) ?? null }));
}
export async function mediaJobs(limit = 8): Promise<MediaJob[]> {
  const { data, error } = await supabase
    .from('media_publish_jobs')
    .select(JOB_COLS)
    .order('requested_at', { ascending: false })
    .limit(limit);
  if (error) fail(error, 'media_publish_jobs');
  return withRunLinks((data ?? []) as MediaJob[]);
}
export async function mediaFindSha(shas: string[]): Promise<MediaShaHit[]> {
  if (!shas.length) return [];
  const { data, error } = await supabase.rpc('media_find_sha', { p_shas: shas });
  if (error) fail(error, 'media_find_sha');
  return (data ?? []) as MediaShaHit[];
}
export async function mediaBeginUpload(b: MediaBegin): Promise<Saved & { id: string; original_path: string; thumb_path: string | null; preview_path: string | null }> {
  const { data, error } = b.mobileOf
    ? await supabase.rpc('media_begin_mobile', {
      p_parent: b.mobileOf, p_file_name: b.fileName, p_mime: b.mime, p_bytes: b.bytes, p_sha256: b.sha256, p_width: b.width, p_height: b.height, p_preview: b.preview,
    })
    : await supabase.rpc('media_begin_upload', {
      p_target: b.target, p_key: b.key, p_slot: b.slot, p_file_name: b.fileName, p_mime: b.mime, p_bytes: b.bytes, p_sha256: b.sha256,
      p_width: b.width, p_height: b.height, p_duration: b.duration, p_preview: b.preview,
    });
  if (error) fail(error, b.mobileOf ? 'media_begin_mobile' : 'media_begin_upload');
  return data as Saved & { id: string; original_path: string; thumb_path: string | null; preview_path: string | null };
}
/** a signed upload URL for one of the caller's own pending paths (the storage insert policy decides) */
export async function mediaUploadUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from('media-originals').createSignedUploadUrl(path);
  if (error || !data) fail({ message: error?.message ?? 'no url', code: /row-level|policy|unauthori/i.test(error?.message ?? '') ? '42501' : undefined }, 'createSignedUploadUrl');
  return data.signedUrl;
}
/** signed download URLs (1 h) for the previews the caller may view; the ones refused are left out */
export async function mediaSignedUrls(paths: string[]): Promise<Record<string, string>> {
  const list = [...new Set(paths.filter(Boolean))];
  if (!list.length) return {};
  const { data, error } = await supabase.storage.from('media-originals').createSignedUrls(list, 3600);
  if (error) fail({ message: error.message }, 'createSignedUrls');
  return Object.fromEntries((data ?? []).flatMap((x) => (x.signedUrl && x.path ? [[x.path, x.signedUrl] as [string, string]] : [])));
}
export const mediaFinishUpload = (id: string) => rpcSaved('media_finish_upload', { p_id: id });
/** «اختيار صورة موجودة» (5 Nov 2026): a pending copy of an existing photo in another slot — its new object paths and the source's */
export interface MediaCopyBegin extends Saved {
  id: string;
  original_path: string;
  thumb_path: string | null;
  preview_path: string | null;
  source: { id: string; original_path: string; thumb_path: string | null; preview_path: string | null };
}
export async function mediaBeginCopy(source: string, target: MediaTarget, key: string, slot: MediaSlot, mobileOf?: string): Promise<MediaCopyBegin> {
  const { data, error } = mobileOf
    ? await supabase.rpc('media_begin_copy_mobile', { p_source: source, p_parent: mobileOf })
    : await supabase.rpc('media_begin_copy', { p_source: source, p_target: target, p_key: key, p_slot: slot });
  if (error) fail(error, mobileOf ? 'media_begin_copy_mobile' : 'media_begin_copy');
  return data as MediaCopyBegin;
}
/** a stored object copied inside the private bucket (read: media view on the source; write: the caller's pending copy) */
export async function mediaCopyObject(from: string, to: string): Promise<void> {
  const { error } = await supabase.storage.from('media-originals').copy(from, to);
  if (error) fail({ message: error.message, code: /row-level|policy|unauthori/i.test(error.message) ? '42501' : undefined }, 'storage.copy');
}
/** the photos that can fill another slot: every ready, not archived photo the caller may view, newest first */
export async function mediaPickable(): Promise<MediaItem[]> {
  const { data, error } = await supabase.from('media_library').select('*').eq('upload_state', 'ready').eq('kind', 'image').neq('status', 'archived')
    .order('created_at', { ascending: false }).limit(1000);
  if (error) fail(error, 'media_library');
  return (data ?? []) as MediaItem[];
}
export const mediaAbortUpload = (id: string) => rpcSaved('media_abort_upload', { p_id: id });
export const mediaUpdate = (id: string, altAr: string, altEn: string, fx: number, fy: number, inGallery?: boolean) =>
  rpcSaved('media_update', { p_id: id, p_alt_ar: altAr, p_alt_en: altEn, p_focal_x: fx, p_focal_y: fy, ...(inGallery === undefined ? {} : { p_in_gallery: inGallery }) });
export const mediaSetSlot = (id: string, slot: MediaSlot) => rpcSaved('media_set_slot', { p_id: id, p_slot: slot });
export const mediaReorder = (target: MediaTarget, key: string, ids: string[]) => rpcSaved('media_reorder', { p_target: target, p_key: key, p_ids: ids });
export const mediaArchive = (id: string) => rpcSaved('media_archive', { p_id: id });
/** the home hero's choice (6 Nov 2026) — a draft until the home page is published */
export const mediaSetHeroMode = (mode: HeroMode) => rpcSaved('media_set_hero_mode', { p_mode: mode });
export const mediaRestore = (id: string) => rpcSaved('media_restore', { p_id: id });
export async function mediaPublish(targets: { target: MediaTarget; key: string }[] | null, skipBlocked = false): Promise<MediaPublishResult> {
  const { data, error } = await supabase.rpc('media_publish', { p_targets: targets, p_skip_blocked: skipBlocked, p_dry_run: false });
  if (error) fail(error, 'media_publish');
  return data as MediaPublishResult;
}

// ── dining «المطاعم والمقاهي» (2 Nov 2026) ─────────────────────────────────────────────────────────────────────────
// Reads: public.dining_library (dining_venues + pending + check + the notify count — never the addresses) under RLS
// (dining view + branch scope). Writes: dining_save / dining_reorder / dining_publish (one audit batch each, never
// undoable); the publish job goes to site-rebuild (reason dining); «إرسال إشعار الافتتاح» goes through the
// dining-notify function, which checks the caller as the user.
export type DiningStatus = 'active' | 'coming_soon' | 'hidden';
export type DiningKind = 'restaurant' | 'cafe' | 'restaurant_cafe';
export type DiningLocation = 'lobby' | 'rooftop' | 'other';
export type DiningDay = 'sat' | 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri';
export type DiningHours = { mode: '24h' } | { mode: 'weekly'; days: Record<DiningDay, { open: string; close: string } | null> } | null;
export interface DiningFields {
  slug: string;
  branch: string;
  kind: DiningKind;
  name_ar: string;
  name_en: string;
  location: DiningLocation;
  location_note_ar: string;
  location_note_en: string;
  logo_svg: string | null;
  hours: DiningHours;
  audience: 'public' | 'guests' | null;
  phone: string | null;
  whatsapp: string | null;
  extension: string | null;
  menu: 'none' | 'internal' | 'custom';
  menu_url: string | null;
  description_ar: string;
  description_en: string;
  status: DiningStatus;
}
export interface DiningMissing {
  code: 'name_ar' | 'name_en' | 'description_ar' | 'description_en' | 'hours' | 'location_note';
}
export interface DiningVenue extends DiningFields {
  id: string;
  sort: number;
  live: (DiningFields & { sort: number }) | null;
  published_at: string | null;
  notified_at: string | null;
  notified_count: number;
  is_test: boolean;
  updated_at: string;
  pending: boolean;
  check: { missing: DiningMissing[]; warnings: { code: 'no_cover' }[] };
  notify_count: number;
}
export interface DiningPublishResult {
  ok: boolean;
  reason?: 'blocked' | 'nothing';
  job_id?: string;
  published?: { id: string; slug: string; name_ar: string; warnings: { code: 'no_cover' }[] }[];
  ready?: { id: string; slug: string; name_ar: string; warnings: { code: 'no_cover' }[] }[];
  blocked?: { id: string; slug: string; name_ar: string; missing: DiningMissing[] }[];
}

export async function diningVenues(): Promise<DiningVenue[]> {
  const { data, error } = await supabase.from('dining_library').select('*').order('branch').order('sort').order('slug');
  if (error) fail(error, 'dining_library');
  return (data ?? []) as DiningVenue[];
}
/** the site-publish jobs of the dining venues (targets [{target: 'venue', key: slug}]) */
export async function diningJobs(limit = 8): Promise<MediaJob[]> {
  const { data, error } = await supabase
    .from('media_publish_jobs')
    .select(JOB_COLS)
    // jsonb containment needs the JSON text (an array would be sent as a Postgres array literal)
    .contains('targets', JSON.stringify([{ target: 'venue' }]))
    .order('requested_at', { ascending: false })
    .limit(limit);
  if (error) fail(error, 'media_publish_jobs');
  return withRunLinks((data ?? []) as MediaJob[]);
}
export async function diningSave(id: string | null, f: DiningFields): Promise<Saved & { id: string }> {
  const { data, error } = await supabase.rpc('dining_save', { p_id: id, p: f });
  if (error) fail(error, 'dining_save');
  return data as Saved & { id: string };
}
export const diningReorder = (branch: string, ids: string[]) => rpcSaved('dining_reorder', { p_branch: branch, p_ids: ids });
export async function diningPublish(ids: string[] | null, skipBlocked = false): Promise<DiningPublishResult> {
  const { data, error } = await supabase.rpc('dining_publish', { p_ids: ids, p_skip_blocked: skipBlocked });
  if (error) fail(error, 'dining_publish');
  return data as DiningPublishResult;
}
/** «إرسال إشعار الافتتاح»: one email per waiting address, then each sent address is deleted (dining-notify) */
export const diningNotifySend = (id: string) => edge<{ ok: boolean; sent: number; failed: number; left: number; why?: 'no_key' | 'network' | string }>('dining-notify', { action: 'send', id });
