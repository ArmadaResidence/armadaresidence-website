/**
 * The booking form's behaviour (BookingForm.astro) — moved out of the component's script on 9 Nov 2026 (mobile LCP):
 * the component's own script is a small loader that imports this module when the form starts (the drawer's form
 * after the first paint or on a booking press, the /booking/ page's form at once), so its code and its imports
 * (date picker, phone and country list, rules, prices) are no longer requested before the first paint.
 */
import { firstTouch } from '@lib/visit';
import { adUserDataGranted, hashedUserData } from '@lib/user-data';
import { withClickIds } from '@lib/click-ids';
import { pushWhatsAppClick } from '@lib/wa-track';
import { turnstileToken } from '@lib/turnstile';
import { bindOnce } from '@lib/client';
import { teamToken } from '@lib/team';
import { initDateRange } from '@lib/daterange';
import {
  bedsNeeded,
  branchMaxAdults,
  childBands,
  isMealPlan,
  mealsDailyLine,
  nightsBetween,
  plural,
  riyadhToday,
  validateBooking,
  vatSplit,
  VAT_RATE_PCT,
  type BookingInput,
  type ChildBand,
  type ChildTier,
  type FieldError,
} from '../../supabase/functions/booking-request/rules.ts';
import { mealEventsQuote, mealPlansQuote, money, quoteStay, ratesUntil, siteRoomTypes, time12, type EventPrice, type MealPlanPrice, type Quote, type QuoteResult } from '@lib/prices';
import { latinDigits, loadPhoneLib, phoneToE164 } from '@lib/phone';
import { initCountrySelect } from '@lib/country-select';

type Plurals = Record<'nights' | 'adults' | 'children', Record<'one' | 'two' | 'few' | 'many', string>>;
type QuoteStrings = {
  heading: string;
  loading: string;
  room_line: string;
  breakfast_line: string;
  extra_beds_line: string;
  total_line: string;
  vat_base_line: string;
  vat_line: string;
  per_night: string;
  pay_at_hotel: string;
  instant_badge: string;
  request_badge: string;
  submit_instant: string;
  pick_room: string;
  unavailable: string;
  price_changed: string;
  event_dinner_credit: string;
  ages_heading: string;
  ages_hint: string;
  age_label: string;
  age_choose: string;
  age_under1: string;
  age_years: Record<'one' | 'two' | 'few' | 'many', string>;
  reasons: Record<string, string>;
  offer_line: string;
  discount_line: string;
  base_total_line: string;
  promo_line: string;
  promo: Record<string, string>;
};
type Data = {
  locale: 'ar' | 'en';
  endpoint: string;
  anonKey: string;
  supabaseUrl: string;
  quote: QuoteStrings;
  promo: boolean;
  successPath: string;
  consentVersion: string;
  partnersPath: string;
  branches: { slug: string; name: string; short: string; whatsapp: string }[];
  rooms: { slug: string; branch: string; name: string; capacity: number; extra_beds_max: number; availability: string; size?: number | null; accessible?: boolean; code?: string | null }[];
  childTiers: ChildTier[];
  plans: { code: string; name: string; meals: string }[];
  strings: {
    anyRoom: string;
    roomCleared: string;
    ratesClosed: string;
    sending: string;
    submit: string;
    errors: Record<string, string>;
    whatsappMessage: string;
    breakfastWith: string;
    breakfastWithout: string;
    stayLength: string;
    plural: Plurals;
    capacityBranch: string;
    capacityBranchLink: string;
    bedsAuto: string;
    bedsPlural: Record<'one' | 'two' | 'few' | 'many', string>;
    bedsPluralAcc: Record<'one' | 'two' | 'few' | 'many', string>;
    capacityBeds: string;
    capacityNoBeds: string;
    bedsLabel: string;
    adults: string;
    children: string;
    mealNames: Record<string, string>;
    mealPlans: Record<string, string>;
    mealsNone: string;
    childN: string;
    bandUpto: string;
    bandRange: string;
    bandOver: string;
    bandFree: string;
    bandHalf: string;
    bandPct: string;
    bandAdult: string;
    planAddon: string;
    planAddonAdults: string;
    eventNight: string;
    months: string[];
    weekdays: string[];
    eventAdd: string;
    eventAdults: string;
    eventLabel: string;
    eventCredit: string;
    planLoading: string;
    planPickDates: string;
    planUnavailable: Record<string, string>;
    planMealsDaily: string;
    plansNone: string;
    roomGuests: string;
    totalOpen: string;
    totalClose: string;
  };
};

function initForm(form: HTMLFormElement) {
  const data = JSON.parse(form.querySelector('[data-booking-data]')?.textContent || '{}') as Data;
  const S = data.strings;
  const el = <T extends Element = HTMLInputElement>(name: string) => form.elements.namedItem(name) as unknown as T;
  const branchSel = el<HTMLSelectElement>('branch');
  const roomSel = el<HTMLSelectElement>('room');
  // by name only: on /booking/ the date button's id equals the input name, so namedItem() would return both
  const checkIn = form.querySelector<HTMLInputElement>('input[name="check_in"]')!;
  const checkOut = form.querySelector<HTMLInputElement>('input[name="check_out"]')!;
  const adultsIn = el('adults');
  const childrenIn = el('children');
  const bedsIn = el('extra_beds');
  const bedsWrap = form.querySelector<HTMLElement>('[data-beds-wrap]')!;
  const bedsAutoNote = form.querySelector<HTMLElement>('[data-beds-auto]')!;
  const bedsFee = form.querySelector<HTMLElement>('[data-beds-fee]')!;
  const nameIn = el('name');
  const phoneIn = form.querySelector<HTMLInputElement>('[data-phone-input]')!;
  const emailIn = el('email');
  const notesIn = el<HTMLTextAreaElement>('notes');
  const submitBtn = form.querySelector<HTMLButtonElement>('[data-submit]')!;
  const submitLabel = form.querySelector<HTMLElement>('[data-submit-label]')!;
  const spinner = form.querySelector<HTMLElement>('[data-spinner]')!;
  const formError = form.querySelector<HTMLElement>('[data-form-error]')!;
  const waSend = form.querySelector<HTMLButtonElement>('[data-wa-send]')!;
  const summary = form.querySelector<HTMLElement>('[data-summary]')!;
  const nightsLine = form.querySelector<HTMLElement>('[data-nights]')!;
  const capNote = form.querySelector<HTMLElement>('[data-capacity-note]')!;
  // the children's age bands (7 Dec 2026): one row per child, one radio per band of Settings → meal_child_tiers
  const bandsWrap = form.querySelector<HTMLElement>('[data-bands]')!;
  const bandsList = form.querySelector<HTMLElement>('[data-bands-list]')!;
  let bands: ChildBand[] = childBands(data.childTiers);
  const quoteBox = form.querySelector<HTMLElement>('[data-quote]')!;
  // the order (7 Dec 2026): branch → dates → guests → room → meals → the children's bands → the plan → price → details
  const mealsSet = form.querySelector<HTMLElement>('[data-meals]')!;
  const plansSet = form.querySelector<HTMLElement>('[data-plans]')!;
  const plansNote = form.querySelector<HTMLElement>('[data-plans-note]')!;
  const contactSet = form.querySelector<HTMLElement>('[data-contact]')!;
  const roomGuests = form.querySelector<HTMLElement>('[data-room-guests]')!;
  const totalBar = form.querySelector<HTMLElement>('[data-total-bar]');
  const totalValue = form.querySelector<HTMLElement>('[data-total-value]');
  const totalPanel = form.querySelector<HTMLElement>('[data-total-panel]');
  const totalToggle = form.querySelector<HTMLButtonElement>('[data-total-toggle]');
  const submitBar = form.querySelector<HTMLElement>('[data-submit-bar]');
  const planRadios = () => Array.from(form.querySelectorAll<HTMLInputElement>('input[name="meal_plan"]'));
  // event meals (13 Dec 2026): the cards meal_events_quote offers; one at a time
  const eventsSet = form.querySelector<HTMLElement>('[data-events]')!;
  const eventsList = form.querySelector<HTMLElement>('[data-event-list]')!;
  const eventTpl = form.querySelector<HTMLTemplateElement>('[data-event-template]')!;
  const eventNow = (): string => (eventsSet.classList.contains('hidden') ? '' : (form.querySelector<HTMLInputElement>('input[name="meal_event"]:checked')?.value ?? ''));
  const mealsNow = () => form.querySelector<HTMLInputElement>('input[name="meals"]:checked')?.value ?? '';
  /** the plan of the form as it stands: room only, a picked plan, or '' (meals not answered / no plan picked yet) */
  const planNow = (): string => {
    const m = mealsNow();
    if (m === 'none') return 'room_only';
    if (m === 'with') return form.querySelector<HTMLInputElement>('input[name="meal_plan"]:checked')?.value ?? '';
    return '';
  };
  /** the room the guest (or the link that opened the form) chose — until then the smallest type that takes the adults is
   *  preselected (7 Dec 2026) */
  let roomTouched = false;
  const promoIn = form.querySelector<HTMLInputElement>('input[name="promo_code"]');
  const promoStatus = form.querySelector<HTMLElement>('[data-promo-status]');
  /** the last promo status the quote gave for the typed code (null = not checked yet) */
  let promoState: string | null = null;
  const touched = new Set<string>();
  let sending = false;
  // «مصدر الحجز» (Ahmed, 11 Nov 2026): internal devices only (src/lib/team.ts). The select stays disabled — out of the
  // form data, never sent — on a visitor's browser; on a marked one it is enabled and required. The mark can arrive
  // after this form started (?team=<token> on this very page): Base.astro then dispatches armada:team.
  const sourceSel = form.querySelector<HTMLSelectElement>('[data-booking-source]');
  const internal = () => teamToken() !== null && !!sourceSel;
  const syncTeam = () => {
    if (!sourceSel) return;
    const on = internal();
    sourceSel.disabled = !on;
    sourceSel.required = on;
  };
  syncTeam();
  document.addEventListener('armada:team', syncTeam);
  /** once the guest sets the extra beds themselves, the auto-fill stops overriding them */
  let bedsTouched = false;

  form.addEventListener('focusin', () => void loadPhoneLib(), { once: true });

  // ── dates: the calendar range picker (DateRangeField) writes ISO values into the hidden inputs and dispatches
  // `change`; the past / order / range rules live in the picker and again in rules.ts ─────────────────────
  const dateBtn: Record<string, HTMLButtonElement> = {
    check_in: form.querySelector<HTMLButtonElement>('[data-dr-trigger="start"]')!,
    check_out: form.querySelector<HTMLButtonElement>('[data-dr-trigger="end"]')!,
  };
  let prefilling = false; // dates written by a prefill are not "touched" (no error shown before the guest acts)
  for (const input of [checkIn, checkOut]) {
    input.addEventListener('change', () => {
      if (!prefilling) touched.add(input.name);
      for (const f of ['check_in', 'check_out']) if (touched.has(f)) validateField(f);
      refresh();
    });
  }

  // ── room list filtered by branch ─────────────────────────────────────────────────────────────────────
  /**
   * Select the room option for `slug` that belongs to the selected branch. Room slugs repeat across branches
   * (king-room, one-bedroom-suite, two-bedroom-suite), so `roomSel.value = slug` would pick the first match —
   * often the other branch's option, which is disabled and therefore left out of the submitted form data
   * (bug found in the 23 Oct live test: Shafa Road room CTAs were sent as «أي غرفة متاحة»).
   */
  function selectRoom(slug: string): boolean {
    const b = branchSel.value;
    const opt = Array.from(roomSel.options).find((o) => o.value === slug && !o.disabled && (!o.dataset.branch || !b || o.dataset.branch === b));
    if (opt) opt.selected = true;
    else roomSel.selectedIndex = 0;
    return !!opt;
  }
  const roomNote = form.querySelector<HTMLElement>('[data-room-note]')!;
  /** With no branch every group is offered; with a branch only its group (hidden + disabled, so a hidden room is
   *  never submitted). Returns false when the chosen room was dropped because the new branch has no such type. */
  function filterRooms(): boolean {
    const b = branchSel.value;
    for (const g of Array.from(roomSel.querySelectorAll<HTMLOptGroupElement>('optgroup'))) {
      const off = Boolean(b) && g.dataset.branch !== b;
      g.hidden = off;
      g.disabled = off;
      for (const opt of Array.from(g.querySelectorAll('option'))) {
        opt.hidden = off;
        opt.disabled = off;
      }
    }
    // keep the same room type when the new branch has it, otherwise «أي غرفة متاحة»
    const current = roomSel.selectedOptions[0];
    if (current && current.value && current.disabled) return selectRoom(current.value);
    return true;
  }
  branchSel.addEventListener('change', () => {
    const kept = filterRooms();
    // a room the new branch does not have is cleared: one the guest chose → «أي غرفة متاحة» with the note (kept until
    // they pick again); a preselected one → the preselection picks again for the new branch
    roomNote.textContent = kept || !roomTouched ? '' : S.roomCleared;
    roomNote.classList.toggle('hidden', !roomNote.textContent);
    bedsTouched = false;
    applyRatesMax();
    refresh();
  });
  roomSel.addEventListener('change', () => {
    // a room picked with no branch (or another branch's group) selects its branch
    const ob = roomSel.selectedOptions[0]?.dataset.branch;
    if (ob && branchSel.value !== ob) {
      branchSel.value = ob;
      filterRooms();
      touched.add('branch');
      validateField('branch');
    }
    roomNote.classList.add('hidden');
    bedsTouched = false;
    roomTouched = true;
    refresh();
  });

  // ── steppers: digits only, clamped ───────────────────────────────────────────────────────────────────
  form.querySelectorAll<HTMLElement>('[data-stepper]').forEach((wrap) => {
    const input = wrap.querySelector<HTMLInputElement>('input')!;
    const min = Number(input.dataset.min);
    // max is read on every use: the extra-beds stepper's max follows the selected room / branch
    const clamp = (n: number) => Math.min(Number(input.dataset.max), Math.max(min, Number.isFinite(n) ? n : min));
    const key = wrap.dataset.stepper === 'extra_beds' ? 'extra_beds' : 'adults';
    const changed = () => {
      if (key === 'extra_beds') bedsTouched = true;
      touched.add(key);
      refresh();
      validateField('adults');
      validateField('extra_beds');
    };
    wrap.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((btn) =>
      btn.addEventListener('click', () => {
        input.value = String(clamp(Number(input.value || min) + Number(btn.dataset.step)));
        changed();
      }),
    );
    input.addEventListener('input', () => {
      input.value = latinDigits(input.value).replace(/\D/g, '').slice(0, 2);
      refresh();
    });
    input.addEventListener('blur', () => {
      input.value = String(clamp(Number(input.value === '' ? min : input.value)));
      changed();
    });
  });

  // ── country selector: the shared component (src/lib/country-select.ts) — button + searchable listbox, flags
  // loaded only while the list is open, a pasted international number switches the country ─────────────────
  const pageGone = new AbortController();
  document.addEventListener('astro:before-swap', () => pageGone.abort(), { once: true });
  initCountrySelect(form.querySelector<HTMLElement>('[data-phone-group]')!, {
    signal: pageGone.signal,
    onChange: () => {
      if (touched.has('phone')) validateField('phone');
      refresh();
    },
  });

  // ── prefill (?branch=&room=&check_in=&check_out= on the page, or the link that opened the drawer) ─────
  // The link sets the branch and the room exactly: none → «اختر الفرع» / «أي غرفة متاحة» (24 Oct 2026: the header
  // button opened after a room CTA used to keep that room). Dates only when the link carries both; the picker
  // re-reads its hidden inputs on `change` and drops a past or inconsistent pair. Without dates, dates already
  // picked stay.
  // Google free booking links (10 Dec 2026 — DECISIONS.md «Google free booking links: preparation»): the page's own link
  // also takes ?adults= (1–20) and ?meal=RO | BB, and ?room= may be the room type's code (type_code, e.g. SR-KING) as well
  // as its slug — a code names its branch, so ?branch= may then be left out. With branch, room, both dates, adults and
  // the meal, the quote (quote_stay) is on screen with no click. A missing or invalid value leaves that field as it was.
  type Prefill = { branch?: string | null; room?: string | null; check_in?: string | null; check_out?: string | null; promo?: string | null; adults?: string | null; meal?: string | null };
  /** a ?room= value as { branch, slug }: a type_code (any case) of the site's rooms, else the slug as given */
  const roomOf = (room: string | null | undefined, branch: string | null | undefined): { branch: string | null; slug: string | null } => {
    const v = (room ?? '').trim();
    if (!v) return { branch: branch ?? null, slug: null };
    const byCode = data.rooms.find((r) => r.code && r.code.toUpperCase() === v.toUpperCase());
    if (byCode) return branch && branch !== byCode.branch ? { branch, slug: null } : { branch: byCode.branch, slug: byCode.slug };
    return { branch: branch ?? null, slug: v };
  };
  const MEALS: Record<string, string> = { RO: 'room_only', BB: 'bed_and_breakfast' };
  const prefill = (raw: Prefill) => {
    const rb = roomOf(raw.room, raw.branch);
    const p = { ...raw, branch: rb.branch, room: rb.slug };
    branchSel.value = p.branch && data.branches.some((b) => b.slug === p.branch) ? p.branch : '';
    filterRooms();
    roomNote.classList.add('hidden');
    form.dataset.prefillRoom = p.room ?? '';
    // a link that names a room keeps it; without one the smallest type that takes the adults is preselected
    roomTouched = !!p.room && selectRoom(p.room);
    if (!p.room) roomSel.selectedIndex = 0;
    // the adults (1–20, digits only); anything else keeps the stepper's value
    const ad = (raw.adults ?? '').trim();
    if (/^\d{1,2}$/.test(ad) && Number(ad) >= 1 && Number(ad) <= Number(adultsIn.dataset.max || 20)) adultsIn.value = String(Number(ad));
    // the meal plan: RO → «بدون وجبات»; BB → «مع وجبات» + «شامل الإفطار» (a plan the dates do not offer is cleared by the
    // plan cards' runtime check, as when the guest picks it)
    const meal = MEALS[(raw.meal ?? '').trim().toUpperCase()];
    if (meal) {
      const pick = (name: string, value: string) => {
        const r = form.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`);
        if (r) r.checked = true;
      };
      pick('meals', meal === 'room_only' ? 'none' : 'with');
      if (meal === 'room_only') planRadios().forEach((x) => (x.checked = false));
      else pick('meal_plan', meal);
    }
    lastPreselect = '';
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    if (p.check_in && p.check_out && iso.test(p.check_in) && iso.test(p.check_out)) {
      prefilling = true;
      checkIn.value = p.check_in;
      checkOut.value = p.check_out;
      checkIn.dispatchEvent(new Event('change', { bubbles: true }));
      prefilling = false;
    }
    bedsTouched = false;
    // an offer's button carries its code (?promo=); a link without one leaves a typed code alone
    if (promoIn && p.promo) promoIn.value = p.promo.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20);
    refresh();
  };
  // (applied at the end of initForm, once every helper below exists)

  // ── validation (rules.ts, shared with the Edge Function) ─────────────────────────────────────────────
  const ctx = () => ({
    branches: data.branches.map((b) => b.slug),
    rooms: data.rooms,
    today: riyadhToday(),
    phone: (raw: string, country: string) => phoneToE164(raw, country),
    internal: internal(),
  });
  const collect = (): BookingInput => {
    const fd = new FormData(form);
    const v = (k: string) => String(fd.get(k) ?? '').trim();
    // the children's bands (7 Dec 2026): one entry per row as it is (an empty one included), so validateBooking (rules.ts)
    // refuses a missing band here exactly as the server does
    const childBandsNow = bandsWrap.classList.contains('hidden') ? [] : bandValues();
    return {
      branch: v('branch'),
      room: v('room'),
      check_in: v('check_in'),
      check_out: v('check_out'),
      adults: v('adults'),
      // the children are asked with the guests, before the meals (7 Dec 2026)
      children: v('children') || '0',
      extra_beds: v('extra_beds') || '0',
      meal_plan: planNow(),
      meal_event: eventNow(),
      children_bands: childBandsNow,
      // the ages the bands stand for — read by the database only until it takes bands (migration 20261207600000)
      children_ages: childBandsNow.every((x) => x !== '') ? childBandsNow.map((x) => String(bandAge(Number(x)))) : [],
      name: v('name'),
      phone: v('phone'),
      country: v('country'),
      email: v('email'),
      notes: v('notes'),
      promo_code: v('promo_code'),
      booking_source: v('booking_source'),
    };
  };
  const FIELD_OF: Record<string, string> = { children: 'adults' };
  const message = (field: string, code: FieldError): string => {
    const e = S.errors;
    if (code === 'extra_beds') return e.extra_beds;
    if (code === 'booking_source') return e.booking_source ?? e.required;
    if (field === 'meal_plan') return mealsNow() === 'with' ? e.meal_plan : e.meals;
    if (field === 'children_ages') return e.children_ages;
    if (field === 'children_bands') return e.children_bands ?? e.children_ages;
    const map: Partial<Record<FieldError, string>> = {
      required: e.required, branch: e.required, room: e.required, date_format: e.date_format, past: e.past, dates: e.dates,
      adults: e.adults, children: e.adults, extra_beds: e.extra_beds, children_ages: e.children_ages, breakfast: e.breakfast, name: e.name, phone: e.phone, email: e.email,
      format: Q.promo.format,
    };
    return map[code] ?? e.required;
  };
  function control(field: string): HTMLElement | null {
    if (field === 'meal_plan')
      return mealsNow() === 'with' ? planRadios().find((r) => !r.disabled) ?? null : form.querySelector<HTMLElement>('input[name="meals"]');
    if (field === 'phone') return phoneIn;
    if (field === 'children_bands') {
      // the first radio of the first child without a band (of the first child when the bands themselves are wrong)
      const rows = Array.from(bandsList.querySelectorAll<HTMLElement>('[data-band-row]'));
      const row = rows.find((r) => !r.querySelector('input:checked')) ?? rows[0];
      return row?.querySelector<HTMLElement>('input') ?? null;
    }
    if (dateBtn[field]) return dateBtn[field];
    return form.elements.namedItem(field) as HTMLElement | null;
  }
  function showError(field: string, msg: string | null) {
    const box = form.querySelector<HTMLElement>(`[data-error-for="${field}"]`);
    if (box) {
      box.textContent = msg ?? '';
      box.classList.toggle('hidden', !msg);
    }
    if (field === 'meal_plan') {
      const withMeals = mealsNow() === 'with';
      form.querySelectorAll<HTMLInputElement>('input[name="meals"]').forEach((r) => r.setAttribute('aria-invalid', msg && !withMeals ? 'true' : 'false'));
      planRadios().forEach((r) => r.setAttribute('aria-invalid', msg && withMeals ? 'true' : 'false'));
      mealsSet.classList.toggle('is-invalid', !!msg && !withMeals);
      plansSet.classList.toggle('is-invalid', !!msg && withMeals);
    } else if (field === 'adults') {
      [adultsIn, childrenIn].forEach((i) => i.closest('.stepper')?.classList.toggle('is-invalid', !!msg));
      adultsIn.setAttribute('aria-invalid', msg ? 'true' : 'false');
    } else if (field === 'children_bands') {
      // every child without a band is marked (all of them when the bands themselves are wrong)
      const rows = Array.from(bandsList.querySelectorAll<HTMLElement>('[data-band-row]'));
      const empty = rows.some((r) => !r.querySelector('input:checked'));
      rows.forEach((r) => {
        const bad = !!msg && (!empty || !r.querySelector('input:checked'));
        r.classList.toggle('is-invalid', bad);
        r.querySelectorAll('input').forEach((x) => x.setAttribute('aria-invalid', bad ? 'true' : 'false'));
      });
    } else control(field)?.setAttribute('aria-invalid', msg ? 'true' : 'false');
  }
  const ALL_FIELDS = ['booking_source', 'branch', 'room', 'check_in', 'check_out', ...(promoIn ? ['promo_code'] : []), 'adults', 'extra_beds', 'meal_plan', 'children_bands', 'name', 'phone', 'email'];
  const CONTACT = ['name', 'phone', 'email'];
  /** hidden steps are left out of the checks (the details appear once the meals question is answered) */
  const fieldsNow = () => ALL_FIELDS.filter((f) => !CONTACT.includes(f) || !contactSet.classList.contains('hidden'));
  function errorsNow() {
    const r = validateBooking(collect(), ctx());
    return r.ok ? {} : (r.errors as Record<string, FieldError>);
  }
  function validateField(field: string) {
    const errs = errorsNow();
    const f = FIELD_OF[field] ?? field;
    const code = errs[f] ?? (f === 'adults' ? errs.children : undefined);
    showError(f, code ? message(f, code) : null);
  }
  function validateAll(): boolean {
    const errs = errorsNow();
    let first: HTMLElement | null = null;
    for (const f of fieldsNow()) {
      const code = errs[f] ?? (f === 'adults' ? errs.children : undefined);
      showError(f, code ? message(f, code) : null);
      if (code && !first) first = f === 'adults' ? adultsIn : f === 'extra_beds' ? bedsIn : control(f);
      touched.add(f);
    }
    if (first) first.focus();
    return !first;
  }
  for (const f of ['booking_source', 'branch', 'room', 'check_in', 'check_out', 'name', 'email']) {
    const c = control(f);
    c?.addEventListener('blur', () => {
      if (f === 'name' && (c as HTMLInputElement).value.trim() === '' && !touched.has(f)) return;
      if (dateBtn[f] && c.getAttribute('aria-expanded') === 'true') return; // focus moved into the picker
      touched.add(f);
      validateField(f);
    });
    c?.addEventListener('input', () => touched.has(f) && validateField(f));
    c?.addEventListener('change', () => touched.has(f) && validateField(f));
  }
  phoneIn.addEventListener('blur', async () => {
    if (!phoneIn.value.trim() && !touched.has('phone')) return;
    touched.add('phone');
    await loadPhoneLib();
    validateField('phone');
  });
  phoneIn.addEventListener('input', () => touched.has('phone') && validateField('phone'));
  form.querySelectorAll<HTMLInputElement>('input[name="meals"]').forEach((r) =>
    r.addEventListener('change', () => {
      // «بدون وجبات» clears the plan (6 Dec 2026); the children stay — they are asked with the guests (7 Dec 2026)
      if (r.value === 'none') planRadios().forEach((x) => (x.checked = false));
      if (r.value === 'with' && !planNow()) {
        // «مع وجبات» just opened the plan cards: no error before the guest had a chance to pick one (the submit asks)
        touched.delete('meal_plan');
        showError('meal_plan', null);
      } else {
        touched.add('meal_plan');
        validateField('meal_plan');
      }
      refresh();
    }),
  );
  const onPlanChange = () => {
    touched.add('meal_plan');
    validateField('meal_plan');
    refresh();
  };
  planRadios().forEach((r) => r.addEventListener('change', onPlanChange));
  /** the plans' names as the guest reads them: the page's approved ones, then the database's (meal_plans_quote) — a plan
   *  added from «الوجبات والخطط» (13 Dec 2026) is named by its own row */
  const planNames = new Map<string, string>(Object.entries(S.mealPlans));
  const planName = (code: string) => planNames.get(code) ?? code;
  /** a card for a plan the page was not built with (a new plan, 13 Dec 2026): the template's markup, its name and the line
   *  «{meals} يوميًا» from the quote's meal names */
  function addPlanCard(x: MealPlanPrice): void {
    const tpl = plansSet.querySelector<HTMLTemplateElement>('template[data-plan-template]');
    const list = plansSet.querySelector<HTMLElement>('[data-plan-list]');
    if (!tpl || !list || plansSet.querySelector(`[data-plan="${CSS.escape(x.plan)}"]`)) return;
    const card = tpl.content.firstElementChild!.cloneNode(true) as HTMLElement;
    card.dataset.plan = x.plan;
    const input = card.querySelector<HTMLInputElement>('input')!;
    input.value = x.plan;
    const priceId = `${form.id}-plan-${x.plan}-price`;
    input.setAttribute('aria-describedby', priceId);
    card.querySelector<HTMLElement>('[data-plan-price-box]')!.id = priceId;
    const name = (L === 'en' ? x.name_en : x.name_ar) || x.plan;
    card.querySelector<HTMLElement>('[data-plan-name]')!.textContent = name;
    const names = (x.meal_names ?? []).map((m) => (L === 'en' ? m.name_en : m.name_ar));
    card.querySelector<HTMLElement>('[data-plan-meals]')!.textContent = mealsDailyLine(names, L, S.planMealsDaily);
    input.addEventListener('change', onPlanChange);
    list.append(card);
    data.plans.push({ code: x.plan, name, meals: '' });
  }

  // ── live helpers: nights line, capacity note, summary line ───────────────────────────────────────────
  const P = S.plural;
  function nightsNow(): number {
    const a = checkIn.value;
    const b = checkOut.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b) || b <= a) return 0;
    return nightsBetween(a, b);
  }
  /** Show a step (6 Dec 2026): its controls enabled, a short rise in (transform / opacity only — none under reduced motion),
   *  focus on its first control when it appears because of the guest's own choice. Hidden: disabled, so out of the data. */
  function setStep(sec: HTMLElement, on: boolean, focusFirst = false) {
    const was = !sec.classList.contains('hidden');
    sec.classList.toggle('hidden', !on);
    sec.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea').forEach((c) => {
      if (c.name === 'meal_plan') return; // the plan cards are enabled by their prices
      if (c.name === 'booking_source' || c.name === 'website') return;
      c.disabled = !on;
    });
    if (!on || was) return;
    sec.classList.add('is-entering');
    requestAnimationFrame(() => requestAnimationFrame(() => sec.classList.remove('is-entering')));
    if (focusFirst) sec.querySelector<HTMLElement>('input:not([disabled]):not([type="hidden"]), select:not([disabled]), button')?.focus({ preventScroll: false });
  }
  /** the room's included guests: its capacity, or 2 with «أي غرفة متاحة» */
  function includedGuests(): number {
    const room = data.rooms.find((r) => r.slug === roomSel.value && r.branch === branchSel.value);
    return room ? room.capacity : 2;
  }
  let lastMeals = '';
  function syncSteps() {
    const meals = mealsNow();
    const kids = Number(childrenIn.value || 0);
    const opened = meals !== lastMeals && meals === 'with';
    // «مع وجبات»: each child's band first (with children), then the plan cards (7 Dec 2026)
    setStep(bandsWrap, (meals === 'with' || !!eventNow()) && kids > 0, opened);
    setStep(plansSet, meals === 'with', opened && kids === 0);
    const room = data.rooms.find((r) => r.slug === roomSel.value && r.branch === branchSel.value);
    roomGuests.textContent = room ? S.roomGuests.replace('{n}', String(includedGuests())) : '';
    roomGuests.classList.toggle('hidden', !room);
    setStep(contactSet, !!meals);
    lastMeals = meals;
  }
  /** The smallest room type of the branch that takes every guest — adults AND children (Ahmed, 7 Dec 2026: children
   *  count toward the preselection, never toward the price or the guests included in the room price) — with the same fit
   *  rule (capacity + extra_beds_max), preselected until the guest picks a room: the lowest capacity, then the smallest
   *  size, then the dashboard's order; never the accessible room; none fits → «أي غرفة متاحة». */
  let lastPreselect = '';
  function preselectRoom() {
    const b = branchSel.value;
    const guests = Math.max(1, Number(adultsIn.value || 0)) + Math.max(0, Number(childrenIn.value || 0));
    const key = `${b}|${guests}|${data.rooms.length}`;
    if (roomTouched || !b || key === lastPreselect) return;
    lastPreselect = key;
    const offered = new Set(Array.from(roomSel.options).filter((o) => o.value && !o.disabled && o.dataset.branch === b).map((o) => o.value));
    const fit = data.rooms
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => r.branch === b && offered.has(r.slug) && !r.accessible && r.availability !== 'sold_out' && guests <= r.capacity + r.extra_beds_max)
      .sort((x, y) => x.r.capacity - y.r.capacity || (x.r.size ?? 1e6) - (y.r.size ?? 1e6) || x.i - y.i);
    if (fit.length) selectRoom(fit[0].r.slug);
    else roomSel.selectedIndex = 0;
    bedsTouched = false;
  }
  function refresh() {
    preselectRoom();
    syncSteps();
    const n = nightsNow();
    nightsLine.textContent = n ? S.stayLength.replace('{nights}', plural(P.nights, n)) : '';
    nightsLine.classList.toggle('hidden', !n);

    const adults = Number(adultsIn.value || 0);
    const kids = Number(childrenIn.value || 0);
    const room = data.rooms.find((r) => r.slug === roomSel.value && r.branch === branchSel.value);
    // extra beds: up to the chosen room's extra_beds_max; the stepper shows only for a room that takes one — never with
    // «أي غرفة متاحة» (Ahmed, 7 Dec 2026)
    const bedsMax = room ? room.extra_beds_max : 0;
    bedsIn.dataset.max = String(bedsMax);
    bedsWrap.classList.toggle('hidden', bedsMax === 0);
    bedsFee.classList.toggle('hidden', bedsMax === 0);
    if (bedsMax === 0) bedsIn.value = '0';
    else if (Number(bedsIn.value || 0) > bedsMax) bedsIn.value = String(bedsMax);
    // more adults than the room takes → set the extra beds to the difference when it fits, and say so
    bedsAutoNote.classList.add('hidden');
    if (room) {
      const need = bedsNeeded(room, adults);
      if (need > 0 && need <= bedsMax && Number(bedsIn.value || 0) < need && !bedsTouched) {
        bedsIn.value = String(need);
        bedsAutoNote.textContent = S.bedsAuto.replace('{beds}', plural(S.bedsPluralAcc, need)).replace('{capacity}', String(room.capacity));
        bedsAutoNote.classList.remove('hidden');
      } else if (need > 0 && need <= bedsMax && Number(bedsIn.value || 0) === need && !bedsTouched) {
        bedsAutoNote.textContent = S.bedsAuto.replace('{beds}', plural(S.bedsPluralAcc, need)).replace('{capacity}', String(room.capacity));
        bedsAutoNote.classList.remove('hidden');
      }
    }
    const beds = Number(bedsIn.value || 0);
    capNote.replaceChildren();
    capNote.classList.add('hidden');
    // non-blocking notes (rule change 23 Oct 2026): party size never stops the request; reception coordinates
    if (room && adults > room.capacity + beds && bedsAutoNote.classList.contains('hidden')) {
      capNote.textContent =
        room.extra_beds_max === 0
          ? S.capacityNoBeds.replace('{capacity}', String(room.capacity))
          : S.capacityBeds.replace('{adults}', String(adults)).replace('{capacity}', String(room.capacity));
      capNote.classList.remove('hidden');
    }
    if (branchSel.value && !room) {
      const max = branchMaxAdults(data.rooms, branchSel.value);
      if (max && adults > max) {
        capNote.append(S.capacityBranch.replace('{max}', String(max)) + ' ');
        const a = document.createElement('a');
        a.href = data.partnersPath;
        a.className = 'font-semibold link-bronze underline';
        a.textContent = S.capacityBranchLink;
        capNote.append(a);
        capNote.classList.remove('hidden');
      }
    }
    if (touched.has('adults')) validateField('adults');
    if (touched.has('extra_beds')) validateField('extra_beds');

    const b = data.branches.find((x) => x.slug === branchSel.value);
    const plan = planNow();
    const parts: string[] = [];
    if (b) parts.push(b.short);
    if (n) parts.push(plural(P.nights, n));
    if (adults) parts.push(plural(P.adults, adults));
    if (kids) parts.push(plural(P.children, kids));
    if (beds) parts.push(plural(S.bedsPlural, beds));
    if (plan) parts.push(plan === 'room_only' ? S.mealsNone : planName(plan));
    summary.textContent = parts.join(' · ');
    summary.classList.toggle('hidden', !b);

    syncBands(kids);
    scheduleQuote();
    schedulePlans();
    scheduleEvents();
  }

  // ── the children's age bands (7 Dec 2026): with «مع وجبات» and children > 0, one row per child — «الطفل 1» … — with one
  // button per band of Settings → meal_child_tiers (rules.ts → childBands: the labels and the limits from there) ─────────
  const yearsText = (n: number) => plural(Q.age_years, n);
  function bandLabel(band: ChildBand): { main: string; share: string } {
    const main =
      band.to === null
        ? S.bandOver.replace('{years}', yearsText(band.from))
        : band.from === 0
          ? S.bandUpto.replace('{years}', yearsText(band.to))
          : S.bandRange.replace('{from}', String(band.from)).replace('{years}', yearsText(band.to));
    const share = band.to === null || band.pct >= 100 ? S.bandAdult : band.pct === 0 ? S.bandFree : band.pct === 50 ? S.bandHalf : S.bandPct.replace('{pct}', String(band.pct));
    return { main, share };
  }
  /** the age a band stands for: its oldest age (the adult band: its first) — the database's internal.child_band_ages */
  const bandAge = (i: number): number => {
    const b = bands[i];
    return b ? (b.to ?? b.from) : 0;
  };
  /** each child's band as the form stands ('' for a child without one) */
  function bandValues(): string[] {
    return Array.from(bandsList.querySelectorAll<HTMLElement>('[data-band-row]')).map((r) => r.querySelector<HTMLInputElement>('input:checked')?.value ?? '');
  }
  let bandsKey = '';
  function syncBands(kids: number) {
    // with «مع وجبات», or an event meal chosen (13 Dec 2026 — the event prices every child by band, «بدون وجبات» too)
    const show = (mealsNow() === 'with' || !!eventNow()) && kids > 0;
    if (!show) {
      // no meals or no children: no band asked, no requirement left behind
      showError('children_bands', null);
      touched.delete('children_bands');
    }
    // the rows are rebuilt only when the bands themselves change (Settings read again at runtime); a child added keeps the
    // bands already picked for the others
    const key = JSON.stringify(bands);
    if (key !== bandsKey) {
      bandsKey = key;
      bandsList.replaceChildren();
    }
    const hintId = bandsWrap.querySelector<HTMLElement>('[data-bands-hint]')?.id ?? '';
    const errId = bandsWrap.querySelector<HTMLElement>('[data-error-for="children_bands"]')?.id ?? '';
    for (let i = bandsList.children.length; i < kids; i++) {
      const row = document.createElement('fieldset');
      row.className = 'band-row';
      row.dataset.bandRow = String(i);
      row.setAttribute('aria-describedby', `${hintId} ${errId}`.trim());
      const legend = document.createElement('legend');
      legend.className = 'text-xs font-semibold text-midnight mb-1';
      legend.textContent = S.childN.replace('{n}', String(i + 1));
      const grid = document.createElement('div');
      grid.className = 'grid gap-2';
      grid.style.gridTemplateColumns = `repeat(${Math.max(1, bands.length)}, minmax(0, 1fr))`;
      for (const band of bands) {
        const { main, share } = bandLabel(band);
        const label = document.createElement('label');
        label.className = 'choice';
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = `child_band_${form.id}_${i}`;
        input.value = String(band.index);
        input.className = 'sr-only peer';
        input.required = true;
        input.disabled = !show;
        input.addEventListener('change', () => {
          touched.add('children_bands');
          validateField('children_bands');
          scheduleQuote();
          schedulePlans();
          // an event's price for the party follows the bands (13 Dec 2026)
          scheduleEvents();
        });
        const box = document.createElement('span');
        box.className = 'choice-box band-box';
        const a = document.createElement('span');
        a.className = 'block';
        a.textContent = main;
        const b2 = document.createElement('span');
        b2.className = 'block text-xs font-normal text-ink-muted';
        b2.textContent = share;
        box.append(a, b2);
        label.append(input, box);
        grid.append(label);
      }
      row.append(legend, grid);
      bandsList.append(row);
    }
    while (bandsList.children.length > kids) bandsList.lastElementChild!.remove();
    bandsList.querySelectorAll<HTMLInputElement>('input').forEach((x) => (x.disabled = !show));
  }
  /** Settings read again at runtime (meal_plans_quote → child_tiers): the bands follow when they changed */
  function takeTiers(tiers: ChildTier[] | null | undefined) {
    if (!Array.isArray(tiers) || !tiers.length) return;
    const next = childBands(tiers.map((t) => ({ max_age: Number(t.max_age), pct: Number(t.pct) })));
    if (JSON.stringify(next) === JSON.stringify(bands)) return;
    bands = next;
    syncBands(Number(childrenIn.value || 0));
    scheduleQuote();
  }

  // ── room availability (phase 2a.1, dashboard «الغرف»): the static list is the build's snapshot; at runtime a room
  // turned off disappears (its selection clears to «أي غرفة متاحة» with the note) and a room turned on since the last
  // build is added to its branch's group, so the form follows the dashboard without waiting for the rebuild ──────
  const supa = { url: data.supabaseUrl, key: data.anonKey };
  // «الأساسي» never prices a stay (Ahmed, 9 Dec 2026): per branch, the last night with a dated rate (public.rates_until).
  // The calendar's last departure is the day after it (never later than its own default); dates past it — an old link, a
  // value set before — show «لم تُفتح أسعار هذه التواريخ بعد…» and are never sent (the server refuses them too)
  let ratesEnd: Record<string, string | null> | null = null;
  const dateRoot = form.querySelector<HTMLElement>('[data-daterange]');
  const dayAfter = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  /** the last departure the branch's rates allow ('' = unknown: the calendar's own default) */
  function branchMaxDeparture(): string {
    const b = branchSel.value;
    if (!ratesEnd || !b || !(b in ratesEnd)) return '';
    const until = ratesEnd[b];
    return until ? dayAfter(until) : riyadhToday();
  }
  function applyRatesMax() {
    if (!dateRoot) return;
    const m = branchMaxDeparture();
    if (m) dateRoot.dataset.drMax = m;
    else delete dateRoot.dataset.drMax;
  }
  /** a stay that reaches past the branch's last dated night */
  function ratesClosedNow(): boolean {
    const m = branchMaxDeparture();
    return Boolean(m) && nightsNow() > 0 && checkOut.value > m;
  }
  ratesUntil(supa).then((r) => {
    ratesEnd = r;
    applyRatesMax();
    if (r) scheduleQuote();
  });
  const wanted = () => {
    const q = new URLSearchParams(location.search);
    return roomOf(q.get('room'), q.get('branch')).slug || form.dataset.prefillRoom || '';
  };
  siteRoomTypes(supa).then((rows) => {
    if (!rows) return;
    const groups = Array.from(roomSel.querySelectorAll<HTMLOptGroupElement>('optgroup'));
    let dropped = false;
    for (const r of rows) {
      const g = groups.find((x) => x.dataset.branch === r.branch);
      if (!g) continue;
      const opt = Array.from(g.querySelectorAll('option')).find((o) => o.value === r.slug);
      if (!r.bookable && opt) {
        if (opt.selected) dropped = true;
        opt.remove();
        data.rooms = data.rooms.filter((x) => !(x.slug === r.slug && x.branch === r.branch));
      } else if (r.bookable && !opt) {
        const o = document.createElement('option');
        o.value = r.slug;
        o.dataset.branch = r.branch;
        o.dataset.capacity = String(r.capacity);
        o.textContent = data.locale === 'ar' ? r.name_ar : r.name_en;
        g.append(o);
        data.rooms.push({ slug: r.slug, branch: r.branch, name: o.textContent, capacity: r.capacity, extra_beds_max: r.extra_beds_max, availability: 'available', size: null, accessible: r.slug.includes('accessible') });
        // the room a link named, offered since the build: it replaces the preselection (never a room the guest picked)
        if (wanted() === r.slug && (!roomSel.value || !roomTouched) && selectRoom(r.slug)) roomTouched = true;
      }
    }
    if (dropped) {
      // a room the guest (or the link) chose → «أي غرفة متاحة» with the note, kept until they pick again; a preselected
      // room → the preselection picks again
      roomSel.selectedIndex = 0;
      roomNote.textContent = roomTouched ? S.roomCleared : '';
      roomNote.classList.toggle('hidden', !roomTouched);
    }
    filterRooms();
    lastPreselect = '';
    refresh();
  });

  // ── price quote (decision 4): quote_stay once a room type and both dates are set; debounced; stale answers
  // dropped; no price at all when the service is off, unreachable or the branch's switch is off ─────────────
  const Q = data.quote;
  const qBadge = quoteBox.querySelector<HTMLElement>('[data-quote-badge]')!;
  const qNote = quoteBox.querySelector<HTMLElement>('[data-quote-note]')!;
  const qTable = quoteBox.querySelector<HTMLElement>('[data-quote-table]')!;
  const qNights = quoteBox.querySelector<HTMLElement>('[data-quote-nights]')!;
  const qNightsList = quoteBox.querySelector<HTMLElement>('[data-quote-nights-list]')!;
  const qChanged = quoteBox.querySelector<HTMLElement>('[data-quote-changed]')!;
  const row = (k: string) => quoteBox.querySelector<HTMLTableRowElement>(`[data-quote-row="${k}"]`)!;
  let quoteSeq = 0;
  let quoteTimer: ReturnType<typeof setTimeout> | null = null;
  let quoteAbort: AbortController | null = null;
  /** the total the guest saw (sent as quoted_total; the server refuses to confirm on a different total) */
  let quotedTotal: number | null = null;
  let instant = false;
  const L = data.locale;

  function quoteParams() {
    const kids = Number(childrenIn.value || 0);
    // the room's price first: room only until a plan is picked
    const breakfast = planNow() || 'room_only';
    // each child's band (7 Dec 2026) — sent once every child has one; the database prices the band through the Settings tiers
    const picked = bandsWrap.classList.contains('hidden') ? [] : bandValues();
    const complete = picked.length === kids && picked.every((a) => a !== '');
    return {
      branch: branchSel.value,
      room: roomSel.value,
      check_in: checkIn.value,
      check_out: checkOut.value,
      adults: Number(adultsIn.value || 0),
      children: kids,
      // the ages the bands stand for (the oldest age of each — priced as that band): used only while the database does
      // not take bands yet (prices.ts → withBands), and sent with the booking for the same reason
      children_ages: complete && kids > 0 && (mealsNow() === 'with' || !!eventNow()) ? picked.map((b) => bandAge(Number(b))) : null,
      children_bands: complete && kids > 0 && (mealsNow() === 'with' || !!eventNow()) ? picked.map(Number) : null,
      extra_beds: Number(bedsIn.value || 0),
      breakfast,
      promo_code: promoCode(),
      meal_event: eventNow() || undefined,
    };
  }
  /** the typed code, upper case ('' = none, or not a well-formed code: the field error says so) */
  function promoCode(): string {
    const v = (promoIn?.value ?? '').trim().toUpperCase();
    return /^[A-Z0-9][A-Z0-9-]{2,19}$/.test(v) ? v : '';
  }
  const PROMO_OK = ['applied', 'better_offer', 'unpriced'];
  /** the promo line under the field: applied / a better offer / will be checked — or the reason it does not apply */
  function showPromo(state: { code: string; status: string } | null | undefined, offerTitle: string) {
    if (!promoIn || !promoStatus) return;
    const code = promoCode();
    promoState = state && state.code === code ? state.status : null;
    const ok = promoState !== null && PROMO_OK.includes(promoState);
    promoStatus.textContent = ok ? (Q.promo[promoState!] ?? '').replace('{title}', offerTitle) : '';
    promoStatus.classList.toggle('hidden', !ok || !promoStatus.textContent);
    if (promoState && !ok) showError('promo_code', Q.promo[promoState] ?? Q.promo.unknown);
    else if (!errorsNow().promo_code) showError('promo_code', null);
    if (promoState && code && lastPromoEvent !== `${code}|${promoState}`) {
      lastPromoEvent = `${code}|${promoState}`;
      const w = window as unknown as { dataLayer?: unknown[] };
      w.dataLayer = w.dataLayer || [];
      // the status (and the offer when one applies) — never the code itself
      w.dataLayer.push({ event: 'promo_applied', status: promoState, ...(promoState === 'applied' && promoOffer ? { offer_id: promoOffer } : {}) });
    }
  }
  let lastPromoEvent = '';
  let promoOffer = '';
  if (promoIn) {
    promoIn.addEventListener('input', () => {
      const pos = promoIn.selectionStart;
      promoIn.value = promoIn.value.toUpperCase();
      if (pos !== null) promoIn.setSelectionRange(pos, pos);
      promoState = null;
      promoStatus?.classList.add('hidden');
      showError('promo_code', null);
      scheduleQuote();
    });
    promoIn.addEventListener('blur', () => {
      if (!promoIn.value.trim()) return;
      touched.add('promo_code');
      validateField('promo_code');
    });
  }
  function setInstant(on: boolean) {
    instant = on;
    if (!sending) submitLabel.textContent = on ? Q.submit_instant : S.submit;
  }
  function hideQuote(note?: string) {
    quoteSeq++;
    quoteAbort?.abort();
    quotedTotal = null;
    setInstant(false);
    qTable.classList.add('hidden');
    qNights.classList.add('hidden');
    qBadge.classList.add('hidden');
    qBadge.textContent = '';
    qChanged.classList.add('hidden');
    qNote.textContent = note ?? '';
    qNote.classList.toggle('hidden', !note);
    quoteBox.classList.toggle('hidden', !note);
    syncTotalBar();
  }
  function scheduleQuote() {
    if (quoteTimer) clearTimeout(quoteTimer);
    const p = quoteParams();
    const n = nightsNow();
    if (!supa.url || !supa.key || !p.branch || !n) return hideQuote();
    if (ratesClosedNow()) return hideQuote(S.ratesClosed);
    if (!p.room) {
      hideQuote(Q.pick_room);
      quoteTimer = setTimeout(checkProperty, 600);
      return;
    }
    if (p.adults < 1) return hideQuote();
    quoteTimer = setTimeout(runQuote, 300);
  }
  async function runQuote() {
    const p = quoteParams();
    const seq = ++quoteSeq;
    quoteAbort?.abort();
    quoteAbort = new AbortController();
    qNote.textContent = Q.loading;
    qNote.classList.remove('hidden');
    quoteBox.classList.remove('hidden');
    const r = await quoteStay(supa, p, quoteAbort.signal);
    if (seq !== quoteSeq) return;
    renderQuote(r);
  }
  // ── no_availability (19 Nov 2026 — DECISIONS.md 2026-11-19 «Tracking for the December campaigns»): a search that
  // finds no room — the chosen type sold out or closed on a night of the stay, or (with «أي غرفة متاحة») every type of
  // the branch — pushes { property, room_type ('any' for the whole property), check_in, nights, utm_source,
  // utm_campaign } once per search. No personal data.
  let lastNoAvail = '';
  const NO_ROOM = ['sold_out', 'closed'];
  function pushNoAvailability(room: string) {
    const p = quoteParams();
    const nights = nightsNow();
    const key = `${p.branch}|${room}|${p.check_in}|${nights}`;
    if (!p.branch || !p.check_in || !nights || key === lastNoAvail) return;
    lastNoAvail = key;
    const v = firstTouch();
    const w = window as unknown as { dataLayer?: unknown[] };
    w.dataLayer = w.dataLayer || [];
    w.dataLayer.push({
      event: 'no_availability',
      property: p.branch,
      room_type: room || 'any',
      check_in: p.check_in,
      nights,
      utm_source: v?.utm_source ?? '(none)',
      utm_campaign: v?.utm_campaign ?? '(none)',
    });
  }
  let propertySeq = 0;
  /** «أي غرفة متاحة» with both dates: every room type of the branch asked; none left → no_availability (property) */
  async function checkProperty() {
    const p = quoteParams();
    const seq = ++propertySeq;
    const rooms = Array.from(roomSel.options).filter((o) => o.value && !o.disabled && (!o.dataset.branch || o.dataset.branch === p.branch)).map((o) => o.value);
    if (!rooms.length || p.room) return;
    const res = await Promise.all(rooms.map((room) => quoteStay(supa, { ...p, room, adults: Math.max(1, p.adults), promo_code: '' })));
    if (seq !== propertySeq || roomSel.value) return;
    if (res.every((r) => r && r.ok && r.reason && NO_ROOM.includes(r.reason))) pushNoAvailability('');
  }
  function renderQuote(r: QuoteResult | null) {
    qChanged.classList.add('hidden');
    if (r && r.ok && r.reason && NO_ROOM.includes(r.reason)) pushNoAvailability(quoteParams().room);
    promoOffer = r?.quote?.offer?.slug ?? '';
    showPromo(r?.promo, r?.quote?.offer ? (L === 'en' ? r.quote.offer.title_en : r.quote.offer.title_ar) : '');
    if (!r || !r.ok || !r.prices || !r.quote) {
      // off, unreachable or nothing priced: no price, the request flow as before (no reason shown unless set)
      // a night without a dated rate (quote_stay reason no_rate, 9 Dec 2026): the rates are not open yet
      hideQuote(r && r.ok && r.reason === 'no_rate' ? S.ratesClosed : r && r.ok && r.reason && r.reason !== 'instant_off' ? Q.unavailable : undefined);
      return;
    }
    const q = r.quote;
    const n = q.count;
    row('room').cells[0].textContent = Q.room_line.replace('{nights}', plural(P.nights, n));
    const prices = q.nights.map((x) => Number(x.price));
    const uniform = prices.every((x) => x === prices[0]);
    row('room').cells[1].textContent = q.room_total === null ? '—' : uniform ? `${n} × ${money(prices[0], L)} = ${money(q.room_total, L)}` : money(q.room_total, L);
    // the meal line (7 Dec 2026): once a plan is chosen, ONE row — the plan's name and its total for every guest and night
    // (the plan's discount inside)
    quoteBox.querySelectorAll('[data-meal-row]').forEach((x) => x.remove());
    const planCode = q.meal_plan ?? planNow();
    if (planCode && planCode !== 'room_only' && (q.meals?.lines?.length ?? 0) > 0) {
      const tr = document.createElement('tr');
      tr.dataset.mealRow = planCode;
      const a = document.createElement('td');
      a.className = 'py-0.5';
      a.textContent = (L === 'en' ? q.meal_plan_name_en : q.meal_plan_name_ar) || planName(planCode);
      const b2 = document.createElement('td');
      b2.className = 'py-0.5 text-end font-semibold';
      b2.dir = 'auto';
      b2.textContent = q.meals_total === null || q.meals_total === undefined ? '—' : money(Number(q.meals_total), L);
      tr.append(a, b2);
      row('beds').before(tr);
    }
    // the event meal (13 Dec 2026): its name and its price for the whole party; when it replaces the plan's dinner of that
    // night, that dinner taken off on its own row
    quoteBox.querySelectorAll('[data-event-row]').forEach((x) => x.remove());
    const ev = q.event && q.event.ok ? q.event : null;
    if (ev) {
      const line = (label: string, amount: string, kind: string) => {
        const tr = document.createElement('tr');
        tr.dataset.eventRow = kind;
        const a = document.createElement('td');
        a.className = 'py-0.5';
        a.textContent = label;
        const b2 = document.createElement('td');
        b2.className = 'py-0.5 text-end font-semibold';
        b2.dir = 'auto';
        b2.textContent = amount;
        tr.append(a, b2);
        row('beds').before(tr);
      };
      const gross = ev.gross ?? ev.total;
      line(L === 'en' ? ev.name_en : ev.name_ar, gross === null || gross === undefined ? '—' : money(Number(gross), L), 'event');
      const credit = Number(ev.dinner_credit?.total ?? 0);
      if (credit > 0) line(Q.event_dinner_credit, `− ${money(credit, L)}`, 'credit');
    }
    row('beds').classList.toggle('hidden', !(q.extra_beds > 0));
    row('beds').cells[0].textContent = Q.extra_beds_line.replace('{beds}', String(q.extra_beds));
    row('beds').cells[1].textContent = money(q.extra_beds_total, L);
    // an offer (applied by the server, never here): its name and discount, the total before it struck through
    const off = q.offer && Number(q.discount) > 0 ? q.offer : null;
    row('discount').classList.toggle('hidden', !off);
    row('discount').cells[0].textContent = off ? Q.offer_line.replace('{title}', L === 'en' ? off.title_en : off.title_ar) : '';
    row('discount').cells[1].textContent = off ? `− ${money(Number(q.discount), L)}` : '';
    if (off && q.total !== null && q.base_total != null) {
      const was = document.createElement('s');
      was.className = 'font-normal text-ink-muted me-2';
      was.setAttribute('aria-label', `${Q.base_total_line}: ${money(Number(q.base_total), L)}`);
      was.textContent = money(Number(q.base_total), L);
      const now = document.createElement('span');
      now.textContent = money(q.total, L);
      row('total').cells[1].replaceChildren(was, now);
    } else row('total').cells[1].textContent = q.total === null ? '—' : money(q.total, L);
    // the VAT breakdown (Ahmed, 9 Dec 2026): the total stays VAT-inclusive; before VAT + VAT = the total exactly (vatSplit)
    const vatShown = q.total !== null;
    const split = vatShown ? vatSplit(Number(q.total)) : null;
    row('net').classList.toggle('hidden', !split);
    row('vat').classList.toggle('hidden', !split);
    row('net').cells[0].textContent = Q.vat_base_line;
    row('net').cells[1].textContent = split ? money(split.net, L) : '';
    row('vat').cells[0].textContent = Q.vat_line.replace('{rate}', String(VAT_RATE_PCT));
    row('vat').cells[1].textContent = split ? money(split.vat, L) : '';
    qNightsList.replaceChildren(
      ...q.nights.map((x) => {
        const li = document.createElement('li');
        li.className = 'flex justify-between gap-2';
        const label = (L === 'en' ? x.label_en : x.label) || '';
        li.innerHTML = `<span class="latin" dir="ltr">${x.night}</span><span>${money(Number(x.price), L)}${label ? ` — ${label}` : ''}</span>`;
        return li;
      }),
    );
    qNights.classList.toggle('hidden', uniform);
    qTable.classList.remove('hidden');
    qNote.classList.add('hidden');
    // the children's meals cannot be priced without their bands (required): no total and no badge at all — neither instant
    // nor request — until every child has one; then the normal decision applies
    const inst = r.instant && q.total !== null && !q.needs_ages;
    const lim = r.limits ?? {};
    const reason = r.reason ? (Q.reasons[r.reason] ?? '').replace('{n}', String(lim.max_nights ?? '')).replace('{time}', time12(String(lim.same_day_cutoff ?? ''), L)) : '';
    qBadge.textContent = q.needs_ages ? '' : inst ? Q.instant_badge : `${Q.request_badge}${reason ? ` — ${reason}` : ''}`;
    qBadge.className = `text-xs font-semibold rounded-full px-2.5 py-1 ${inst ? 'bg-midnight text-white' : 'border border-line bg-white text-ink'}`;
    qBadge.classList.toggle('hidden', !!q.needs_ages);
    quotedTotal = q.total;
    setInstant(inst);
    quoteBox.classList.remove('hidden');
    syncTotalBar();
    showDeepLinkPrice();
  }
  /** A full deep link (Google free booking links, 10 Dec 2026): the first quote it brings is scrolled into view once on the
   *  /booking/ page, so the total is on screen without a click — never after the guest has touched or scrolled the page,
   *  never in the drawer, never animated. */
  let deepLinkShow = false;
  const stopDeepLinkShow = () => (deepLinkShow = false);
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const) window.addEventListener(ev, stopDeepLinkShow, { once: true, passive: true, capture: true });
  function showDeepLinkPrice() {
    if (!deepLinkShow || form.closest('dialog') || quotedTotal === null) return;
    deepLinkShow = false;
    const r = quoteBox.getBoundingClientRect();
    if (r.top >= 0 && r.bottom <= innerHeight) return;
    quoteBox.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }
  // ── the plan cards' prices (6 Dec 2026): meal_plans_quote for the branch, dates and party — each card its add-on per
  // night; a plan the branch does not offer on these dates is disabled with its reason; children without ages → the
  // adults' add-on with «and the children's meals by age» ─────────────────────────────────────────────────────
  let plansSeq = 0;
  let plansTimer: ReturnType<typeof setTimeout> | null = null;
  function schedulePlans() {
    if (plansTimer) clearTimeout(plansTimer);
    plansTimer = setTimeout(runPlans, 250);
  }
  /** No plan offered for these dates (Ahmed, 7 Dec 2026): the meals question disappears and the stay is room only; it
   *  comes back (unanswered again, when it was answered for the guest) as soon as a plan is offered. */
  let mealsAuto = false;
  function setMealsOffered(offered: boolean) {
    const none = form.querySelector<HTMLInputElement>('input[name="meals"][value="none"]')!;
    if (!offered && !mealsSet.classList.contains('hidden')) {
      mealsSet.classList.add('hidden');
      if (mealsNow() !== 'none') {
        none.checked = true;
        mealsAuto = true;
        planRadios().forEach((x) => (x.checked = false));
      }
      showError('meal_plan', null);
      refresh();
    } else if (offered && mealsSet.classList.contains('hidden')) {
      mealsSet.classList.remove('hidden');
      if (mealsAuto) none.checked = false;
      mealsAuto = false;
      refresh();
    }
  }
  /** the visible cards: «شامل الإفطار» full width; a plan offered alone full width too */
  function layoutPlans() {
    const cards = Array.from(plansSet.querySelectorAll<HTMLElement>('[data-plan]'));
    const shown = cards.filter((c) => !c.classList.contains('hidden'));
    for (const c of cards) c.classList.toggle('col-span-2', c.dataset.plan === 'bed_and_breakfast' || shown.length === 1);
  }
  /** a card's price line: the amount for every guest per night with «لليلة، لكل الضيوف» under it (perAll), or a note */
  function setPlan(code: string, text: string, enabled: boolean, perAll = false, shown = true) {
    const card = plansSet.querySelector<HTMLElement>(`[data-plan="${code}"]`);
    if (!card) return;
    // a plan not offered for these dates is hidden, never shown as «غير متاحة» (7 Dec 2026)
    card.classList.toggle('hidden', !shown);
    const input = card.querySelector<HTMLInputElement>('input')!;
    card.querySelector<HTMLElement>('[data-plan-price]')!.textContent = text;
    card.querySelector<HTMLElement>('[data-plan-per]')?.classList.toggle('hidden', !perAll || !text);
    input.disabled = !enabled;
    if (!enabled && input.checked) {
      input.checked = false;
      refresh();
    }
  }
  async function runPlans() {
    const seq = ++plansSeq;
    const p = quoteParams();
    const n = nightsNow();
    if (!supa.url || !supa.key || !p.branch || !n) {
      plansNote.textContent = S.planPickDates;
      plansNote.classList.remove('hidden');
      for (const pl of data.plans) setPlan(pl.code, '', !!(p.branch && n));
      layoutPlans();
      setMealsOffered(true);
      return;
    }
    plansNote.textContent = S.planLoading;
    plansNote.classList.remove('hidden');
    const kids = Number(childrenIn.value || 0);
    // every guest of the booking: the adults and each child's band (7 Dec 2026); until every child has a band, the adults'
    // price with «and the children's meals by age»
    const bandsKnown = p.children_bands !== null || kids === 0;
    const r = await mealPlansQuote(supa, { branch: p.branch, check_in: p.check_in, check_out: p.check_out, adults: Math.max(1, p.adults), children: bandsKnown ? kids : 0, children_ages: bandsKnown ? p.children_ages : null, children_bands: bandsKnown ? p.children_bands : null });
    if (seq !== plansSeq) return;
    takeTiers(r?.child_tiers);
    if (!r || !r.ok) {
      // the service cannot be reached: the cards stay open without a price (the server checks the plan on submit)
      plansNote.classList.add('hidden');
      for (const pl of data.plans) setPlan(pl.code, '', true);
      layoutPlans();
      setMealsOffered(true);
      return;
    }
    const byCode = new Map((r.plans ?? []).map((x) => [x.plan, x]));
    // a plan of the database the page has no card for (13 Dec 2026): its card is added once, in the quote's order
    for (const x of r.plans ?? []) {
      if (x.plan === 'room_only') continue;
      const nm = L === 'en' ? x.name_en : x.name_ar;
      if (nm && !S.mealPlans[x.plan]) planNames.set(x.plan, nm);
      if (x.ok && !data.plans.some((pl) => pl.code === x.plan)) addPlanCard(x);
    }
    let any = false;
    for (const pl of data.plans) {
      const x: MealPlanPrice | undefined = byCode.get(pl.code);
      if (!x || !x.ok) {
        setPlan(pl.code, '', false, false, false);
        continue;
      }
      any = true;
      const per = x.per_night ?? (x.meals_total != null && n ? Number(x.meals_total) / n : null);
      const text = !r.prices || per === null ? '' : bandsKnown ? money(per, L) : S.planAddonAdults.replace('{amount}', money(per, L));
      setPlan(pl.code, text, true, bandsKnown);
    }
    plansNote.textContent = any ? '' : S.plansNone;
    plansNote.classList.toggle('hidden', any);
    layoutPlans();
    setMealsOffered(any);
  }

  // ── event meals («وجبات المناسبات», 13 Dec 2026): meal_events_quote for the branch, dates, party and plan — only the
  // events offered (the branch switch, a night of the stay, before the cut-off, enough seats); nothing shown otherwise.
  // Shown once the meals question is answered, with «بدون وجبات» too. The price for the whole party, once ─────────
  let eventsSeq = 0;
  let eventsTimer: ReturnType<typeof setTimeout> | null = null;
  function scheduleEvents() {
    if (eventsTimer) clearTimeout(eventsTimer);
    eventsTimer = setTimeout(runEvents, 250);
  }
  /** «الخميس 31 ديسمبر» / "Thursday 31 December" — the date picker's own month and weekday names, Western digits */
  const eventDate = (iso: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
    const wd = new Date(`${iso}T00:00:00Z`).getUTCDay();
    return `${S.weekdays[wd]} ${Number(iso.slice(8, 10))} ${S.months[Number(iso.slice(5, 7)) - 1]}`;
  };
  function eventPriceText(ev: EventPrice, bandsKnown: boolean): string {
    if (!bandsKnown && Number(ev.children ?? 0) > 0) return S.eventAdults.replace('{amount}', money(Number(ev.adults_total ?? 0), L));
    return S.eventAdd.replace('{amount}', money(Number(ev.total ?? 0), L));
  }
  async function runEvents() {
    const seq = ++eventsSeq;
    const p = quoteParams();
    const meals = mealsNow();
    const n = nightsNow();
    const hide = () => {
      const had = !!eventNow();
      eventsList.replaceChildren();
      setStep(eventsSet, false, false);
      if (had) refresh();
    };
    if (!supa.url || !supa.key || !p.branch || !n || !meals || (meals === 'with' && !planNow())) return hide();
    const kids = Number(childrenIn.value || 0);
    const bandsKnown = p.children_bands !== null || kids === 0;
    const r = await mealEventsQuote(supa, { branch: p.branch, check_in: p.check_in, check_out: p.check_out, adults: Math.max(1, p.adults), children: kids, children_ages: bandsKnown ? p.children_ages : null, children_bands: bandsKnown ? p.children_bands : null, plan: planNow() || 'room_only' });
    if (seq !== eventsSeq) return;
    if (!r || !r.length) return hide();
    const picked = eventNow();
    const ids = new Set(r.map((x) => x.id));
    // a card no longer offered goes (its choice with it); the others keep their state
    eventsList.querySelectorAll<HTMLElement>('[data-event]').forEach((c) => {
      if (!ids.has(c.dataset.event ?? '')) c.remove();
    });
    for (const ev of r) {
      let card = eventsList.querySelector<HTMLElement>(`[data-event="${ev.id}"]`);
      if (!card) {
        card = (eventTpl.content.firstElementChild as HTMLElement).cloneNode(true) as HTMLElement;
        card.dataset.event = ev.id;
        const input = card.querySelector<HTMLInputElement>('input')!;
        input.value = ev.id;
        input.addEventListener('change', () => {
          // one event at a time
          if (input.checked) eventsList.querySelectorAll<HTMLInputElement>('input[name="meal_event"]').forEach((x) => x !== input && (x.checked = false));
          refresh();
        });
        eventsList.append(card);
      }
      card.querySelector<HTMLElement>('[data-event-name]')!.textContent = L === 'en' ? ev.name_en : ev.name_ar;
      card.querySelector<HTMLElement>('[data-event-night]')!.textContent = S.eventNight.replace('{date}', eventDate(ev.date));
      const desc = (L === 'en' ? ev.description_en : ev.description_ar) ?? '';
      const de = card.querySelector<HTMLElement>('[data-event-desc]')!;
      de.textContent = desc;
      de.classList.toggle('hidden', !desc);
      card.querySelector<HTMLElement>('[data-event-price]')!.textContent = eventPriceText(ev, bandsKnown);
    }
    setStep(eventsSet, true);
    if (picked && !ids.has(picked)) refresh();
  }

  // ── the total on phones (6 Dec 2026): the quote's total in a sticky bar; the button opens the breakdown in the bar ──
  function syncTotalBar() {
    if (!totalBar || !totalValue) return;
    const shown = !quoteBox.classList.contains('hidden') && !qTable.classList.contains('hidden') && quotedTotal !== null;
    totalBar.classList.toggle('hidden', !shown);
    // on phones the total and the confirm button stay at the bottom of the screen once a price exists (7 Dec 2026)
    submitBar?.classList.toggle('is-sticky', shown);
    totalValue.textContent = shown ? money(quotedTotal as number, L) : '';
    if (totalPanel && !totalPanel.classList.contains('hidden')) fillTotalPanel();
    liftFab();
  }
  /** the floating WhatsApp button rises above the total bar while the bar is on screen (phones, /booking/ — inside the
   *  drawer the dialog covers it), so it never hides «التفاصيل» or the total */
  function liftFab() {
    const root = document.documentElement;
    const on = !!totalBar && !totalBar.classList.contains('hidden') && !form.closest('dialog') && matchMedia('(max-width: 639.98px)').matches;
    root.toggleAttribute('data-total-bar-on', on);
    if (on) root.style.setProperty('--total-bar-h', `${(submitBar ?? (totalBar as HTMLElement)).offsetHeight}px`);
  }
  document.addEventListener('astro:before-swap', () => document.documentElement.removeAttribute('data-total-bar-on'), { once: true });
  function fillTotalPanel() {
    if (!totalPanel) return;
    const t = qTable.cloneNode(true) as HTMLElement;
    t.classList.remove('hidden');
    t.removeAttribute('data-quote-table');
    t.querySelectorAll('[data-quote-row],[data-meal-row],[data-event-row]').forEach((x) => {
      x.removeAttribute('data-quote-row');
      x.removeAttribute('data-meal-row');
      x.removeAttribute('data-event-row');
    });
    totalPanel.replaceChildren(t);
  }
  totalToggle?.addEventListener('click', () => {
    if (!totalPanel) return;
    const open = totalPanel.classList.contains('hidden');
    if (open) fillTotalPanel();
    totalPanel.classList.toggle('hidden', !open);
    totalToggle.setAttribute('aria-expanded', String(open));
    totalToggle.textContent = open ? S.totalClose : S.totalOpen;
    liftFab();
  });

  /** After a 409 price_changed: show the fresh quote and say so; the guest confirms again. */
  function showPriceChanged(q: Quote | null) {
    if (q) renderQuote({ ok: true, prices: true, instant, reason: null, quote: q });
    qChanged.classList.remove('hidden');
    quoteBox.scrollIntoView({ block: 'nearest' });
  }

  // ── WhatsApp hand-off with every field ───────────────────────────────────────────────────────────────
  /** wa.me link to the branch's number with every filled field, one line per field (form labels, page language);
      a line whose field is still empty (dates, breakfast, name, phone, email, notes) is left out. */
  function whatsappUrl(p: BookingInput): string {
    const b = data.branches.find((x) => x.slug === p.branch)!;
    const r = data.rooms.find((x) => x.slug === p.room && x.branch === p.branch);
    const n = nightsNow();
    const phone = p.phone ? (phoneToE164(p.phone, p.country || 'SA') ?? p.phone) : '';
    const vals: Record<string, string> = {
      branch: b.name,
      room: r ? r.name : S.anyRoom,
      check_in: p.check_in,
      check_out: p.check_out,
      nights: n ? plural(P.nights, n) : '',
      adults: String(p.adults || ''),
      children: p.children === '' ? '' : String(p.children || '0'),
      extra_beds: String(p.extra_beds || '0'),
      breakfast: p.meal_plan === 'room_only' ? S.mealsNone : p.meal_plan && isMealPlan(p.meal_plan) ? planName(p.meal_plan) : '',
      name: p.name,
      phone,
      email: p.email ?? '',
      notes: p.notes ?? '',
      promo: (p.promo_code ?? '').toUpperCase(),
    };
    const msg = S.whatsappMessage
      .split('\n')
      .filter((line) => [...line.matchAll(/\{(\w+)\}/g)].every((m) => vals[m[1]]))
      .map((line) => line.replace(/\{(\w+)\}/g, (_, k: string) => vals[k] ?? ''))
      .join('\n');
    return `https://wa.me/${b.whatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(msg)}`;
  }
  /** Hand-off validation: the branch is required; every other field is checked only once the guest filled it. */
  function validateFilled(): boolean {
    const errs = errorsNow();
    const filled = (f: string) => {
      if (f === 'branch' || f === 'adults' || f === 'extra_beds' || f === 'room') return true;
      if (f === 'meal_plan') return !!planNow();
      if (f === 'children_bands') return bandValues().some((v) => v !== '');
      if (f === 'phone') return !!phoneIn.value.trim();
      if (dateBtn[f]) return !!(f === 'check_in' ? checkIn : checkOut).value;
      return !!(control(f) as HTMLInputElement | null)?.value.trim();
    };
    let first: HTMLElement | null = null;
    for (const f of fieldsNow()) {
      const code = errs[f] ?? (f === 'adults' ? errs.children : undefined);
      if (!filled(f)) {
        if (!touched.has(f)) showError(f, null);
        continue;
      }
      showError(f, code ? message(f, code) : null);
      if (code && !first) first = f === 'adults' ? adultsIn : f === 'extra_beds' ? bedsIn : control(f);
    }
    if (first) first.focus();
    return !first;
  }
  // Synchronous from click to window.open (no await): a popup opened later than the click is blocked. On mobile
  // wa.me hands over to the WhatsApp app. The current page is never navigated.
  waSend.addEventListener('click', () => {
    if (!validateFilled()) return;
    const p = collect();
    window.open(whatsappUrl(p), '_blank', 'noopener');
    pushWhatsAppClick(p.branch || 'other', 'none', { source: 'booking_form' });
  });
  function showFallback(msg: string) {
    formError.textContent = msg;
    formError.classList.remove('hidden');
    waSend.scrollIntoView({ block: 'nearest' });
  }
  function setSending(on: boolean) {
    sending = on;
    submitBtn.disabled = on;
    submitBtn.setAttribute('aria-busy', String(on));
    spinner.classList.toggle('hidden', !on);
    submitLabel.textContent = on ? S.sending : instant ? Q.submit_instant : S.submit;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (sending) return; // no double submit
    formError.classList.add('hidden');
    await loadPhoneLib();
    if (!validateAll()) return;
    const p = collect();
    const r = validateBooking(p, ctx());
    if (!r.ok) return;
    const d = r.data;
    if (ratesClosedNow()) {
      // past the branch's last dated night: never sent — the branch on WhatsApp (the hand-off below the form)
      showError('check_in', S.ratesClosed);
      showFallback(S.ratesClosed);
      dateBtn.check_in?.focus();
      return;
    }
    if (promoIn && d.promo_code && promoState && !PROMO_OK.includes(promoState)) {
      showError('promo_code', Q.promo[promoState] ?? Q.promo.unknown);
      promoIn.focus();
      return;
    }
    if (!data.endpoint) {
      // no endpoint configured for this build → point to the WhatsApp hand-off, never a silent failure
      // (no window.open here: after the await above a popup would be blocked)
      showFallback(S.errors.server);
      return;
    }
    setSending(true);
    let leaving = false;
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (data.anonKey) {
        headers['Authorization'] = `Bearer ${data.anonKey}`;
        headers['apikey'] = data.anonKey;
      }
      // never on an internal device (11 Nov 2026): the box is hidden there and the consent is the guest's own, not staff's
      const marketing = !internal() && Boolean(form.querySelector<HTMLInputElement>('[data-marketing-consent]')?.checked);
      const body = {
        locale: data.locale,
        branch: d.branch,
        room: d.room,
        check_in: d.check_in,
        check_out: d.check_out,
        adults: String(d.adults),
        // NULL when not asked (room only): an empty value the server stores as NULL
        children: d.children === null ? '' : String(d.children),
        children_ages: d.children_ages.map(String),
        // one age band per child (7 Dec 2026): the server prices each through Settings → meal_child_tiers
        ...(d.children_bands.length ? { children_bands: d.children_bands.map(String) } : {}),
        extra_beds: String(d.extra_beds),
        breakfast: d.breakfast,
        meal_plan: d.meal_plan,
        // the event meal the guest added (13 Dec 2026): the server prices it again and checks its seats
        ...(d.meal_event ? { meal_event: d.meal_event } : {}),
        name: d.name,
        phone: d.phone,
        country: p.country,
        email: d.email,
        notes: d.notes,
        website: String(new FormData(form).get('website') ?? ''),
        page: location.href,
        // the total the guest saw (null without a quote): the server confirms only on the same total
        quoted_total: quotedTotal === null ? null : String(quotedTotal),
        // the offer's code (the server applies the offer, never the browser)
        ...(d.promo_code ? { promo_code: d.promo_code } : {}),
        // the marketing consent (3 Nov 2026): recorded with the version of the text the form showed
        marketing_consent: marketing,
        ...(marketing ? { consent_version: data.consentVersion } : {}),
        // the visit's first-touch source (3 Nov 2026, part G): no personal data (src/lib/visit.ts)
        // + ads_consent (27 Nov 2026): whether advertising consent was granted at this moment (a boolean)
        ...(firstTouch() ? { visit: { ...firstTouch(), ads_consent: adUserDataGranted() } } : {}),
        // «مصدر الحجز» + the device's team token — internal devices only (the server checks the token, 11 Nov 2026)
        ...(internal() ? { booking_source: d.booking_source, team_token: teamToken() } : {}),
      };
      // Cloudflare Turnstile (content/turnstile.json — src/lib/turnstile.ts): a fresh token per submission
      const ts = await turnstileToken(form);
      if (ts !== null) (body as Record<string, unknown>).turnstile_token = ts;
      const res = await fetch(data.endpoint, { method: 'POST', headers, body: JSON.stringify(body) });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; ref?: string; error?: string; status?: string; reason?: string | null; quote?: Quote | null; whatsapp_sent?: boolean; eyab_invite?: string; event?: EventPrice | null; fields?: Record<string, string> };
      if (res.status === 422 && json.fields?.promo_code && promoIn) {
        // the code does not apply to this request (the database decided): say why, next to the field
        const why = json.fields.promo_code;
        promoState = why;
        showError('promo_code', Q.promo[why] ?? Q.promo.unknown);
        promoIn.focus();
        return;
      }
      if (res.status === 422 && json.fields?.meal_plan) {
        // the plan is not offered for these nights (the database decided): ask again on the cards
        touched.add('meal_plan');
        showError('meal_plan', S.planUnavailable.unpriced);
        schedulePlans();
        control('meal_plan')?.focus();
        return;
      }
      if (res.status === 422 && (json.fields?.children_bands || json.fields?.children_ages) && !bandsWrap.classList.contains('hidden')) {
        // the server refused the bands (one per child; a band the Settings no longer have) — nothing was stored: say it on
        // the bands and read the plans (and so the tiers) again
        touched.add('children_bands');
        showError('children_bands', message('children_bands', (json.fields.children_bands ?? json.fields.children_ages) as FieldError));
        schedulePlans();
        control('children_bands')?.focus();
        return;
      }
      if (res.status === 422 && json.fields?.check_in === 'rates_closed') {
        // the server found a night without a dated rate (9 Dec 2026): nothing was stored
        showError('check_in', S.ratesClosed);
        showFallback(S.ratesClosed);
        hideQuote(S.ratesClosed);
        return;
      }
      if (res.status === 409 && json.status === 'price_changed') {
        // nothing was stored: show the current price, the guest confirms again. An event meal no longer offered (its seats
        // gone, its cut-off passed — 13 Dec 2026) is taken off the form and its card left out; the price shown is without it
        if (d.meal_event && json.event && json.event.ok === false) {
          form.querySelectorAll<HTMLInputElement>('input[name="meal_event"]').forEach((x) => (x.checked = false));
          eventsList.querySelector(`[data-event="${d.meal_event}"]`)?.remove();
          if (!eventsList.children.length) setStep(eventsSet, false);
          syncSteps();
          scheduleEvents();
        }
        showPriceChanged(json.quote ?? null);
        return;
      }
      if (!res.ok || !json.ok || !json.ref) throw new Error(json.error || `HTTP ${res.status}`);
      const confirmed = json.status === 'confirmed';
      const params = new URLSearchParams({
        ref: json.ref,
        branch: d.branch,
        room: d.room || 'any',
        nights: String(d.nights),
        breakfast: d.breakfast,
        plan: d.meal_plan,
        beds: String(d.extra_beds),
        nc: d.needs_coordination ? '1' : '0',
        c: d.email ? 'email' : 'whatsapp',
        // the marketing box was ticked: the success page leaves out the club link
        mc: marketing ? '1' : '0',
        s: confirmed ? 'confirmed' : 'request',
        ...(json.reason && !confirmed ? { reason: json.reason } : {}),
        // YCloud accepted the guest's WhatsApp message: the success page says so (task 5 A)
        ...(json.whatsapp_sent ? { wa: '1' } : {}),
      });
      // the breakdown travels in sessionStorage (never in the URL): the success page renders it once
      try {
        if (confirmed && json.quote) {
          const roomName = data.rooms.find((x) => x.slug === d.room && x.branch === d.branch)?.name ?? '';
          sessionStorage.setItem(`armada_confirmed_${json.ref}`, JSON.stringify({ quote: json.quote, room: roomName, branch: d.branch, check_in: d.check_in, check_out: d.check_out, adults: d.adults, children: d.children, breakfast: d.breakfast, meal_plan: d.meal_plan, extra_beds: d.extra_beds }));
        }
        // «انضم إلى إياب» (9 Nov 2026): the booking's signed invite (no personal data) for the success page's card;
        // absent for a member or a ticked box
        // never on an internal device (11 Nov 2026): staff must not join a guest from the success page
        if (typeof json.eyab_invite === 'string' && !internal()) sessionStorage.setItem(`armada_invite_${json.ref}`, json.eyab_invite);
      } catch {
        /* storage unavailable: the success page shows the ref and the generic text */
      }
      // the conversion «ticket» (9 Nov 2026 — DECISIONS.md «Conversion data»): the success page pushes booking_confirmed /
      // booking_request only while this one-shot entry exists, then deletes it and remembers the ref — so a reload, a
      // reopened link or a new tab never counts the booking again. value = the total the guest was shown (confirmed: the
      // booking's total; a request: the quote, when prices were shown); the customer data only hashed, and only with
      // advertising consent (src/lib/user-data.ts) — never the raw email or phone.
      try {
        const total = confirmed ? Number(json.quote?.total ?? NaN) : quotedTotal ?? NaN;
        const user = await hashedUserData(d.email, d.phone);
        sessionStorage.setItem(`armada_track_${json.ref}`, JSON.stringify({ s: confirmed ? 'confirmed' : 'request', ...(Number.isFinite(total) && total > 0 ? { value: total } : {}), ...(user ? { user } : {}) }));
      } catch {
        /* storage unavailable: no conversion event (never one that could repeat) */
      }
      leaving = true;
      // the ad click IDs of this page (11 Nov 2026 — src/lib/click-ids.ts): the success page is the conversion page, so
      // while ads consent is not granted the click ID travels to it in the URL (url passthrough)
      location.assign(withClickIds(`${data.successPath}?${params.toString()}`));
    } catch {
      showFallback(S.errors.server);
    } finally {
      if (!leaving) setSending(false);
    }
  });

  const q = new URLSearchParams(location.search);
  prefill({ branch: q.get('branch'), room: q.get('room'), check_in: q.get('check_in'), check_out: q.get('check_out'), promo: q.get('promo'), adults: q.get('adults'), meal: q.get('meal') });
  // every part of an itinerary in the link (a room, both dates, the adults and the meal): its price is shown on load
  deepLinkShow = !!(roomSel.value && roomTouched && checkIn.value && checkOut.value && q.get('adults') && MEALS[(q.get('meal') ?? '').trim().toUpperCase()]);
  form.addEventListener('booking:prefill', (e) => prefill((e as CustomEvent<Prefill>).detail || {}));
  refresh();
  // last line: the drawer opens this form only once it is ready (src/lib/drawer.ts); `booking:ready` tells a drawer
  // that was asked to open while this code was still arriving (9 Nov 2026)
  form.setAttribute('data-booking-ready', '');
  form.dispatchEvent(new CustomEvent('booking:ready'));
}

/** Start one booking form: its date fields first, then the form (prefill writes the dates the picker shows). */
export function startBookingForm(form: HTMLFormElement): void {
  form.querySelectorAll<HTMLElement>('[data-daterange]').forEach((root) => {
    if (bindOnce(root)) initDateRange(root);
  });
  initForm(form);
}
