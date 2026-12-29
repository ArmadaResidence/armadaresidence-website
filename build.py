#!/usr/bin/env python3
"""
build.py — Armada Residence website build (CLAUDE.md §2 "build.py and qa.py pattern").

Steps:
  0. «المحتوى والظهور» (3 Nov 2026): scripts/content-build.mjs → content/content.generated.json (the texts published from
     the dashboard, what is hidden, the announcement bar); the published texts are applied to the content here — after
     each field's anchor is checked — so validation, the functions' content and the pages all see them.
  1. Validate content/*.json (parse + structural sanity, no guessing of values).
  2. Generate supabase/functions/booking-request/content.generated.json from content/ so the
     Edge Function never hardcodes emails, numbers or names.
  3. Generate content/lqip.json (16 px blurred previews of the approved photos, scripts/lqip.mjs) and render the
     default Open Graph image from the approved SVG logo (scripts/og.mjs). The photos published from the dashboard
     «الصور» (1 Nov 2026): scripts/media-build.mjs → .media-build/images/media (copied to public/images/media, never
     committed) + content/media.generated.json (the data src/lib/content.ts merges); without the service-role key the
     data is empty and the pages keep their placeholders. The offers of «العروض» (2 Nov 2026): scripts/offers-build.mjs →
     content/offers.generated.json (without the key: content/offers.json, the dashboard's seed).
     The articles of «المدونة» (3 Nov 2026): scripts/blog-build.mjs → content/articles.generated/ (the folder the
     articles collection reads; without the key: a copy of content/articles, the dashboard's seed).
     The FAQ of «الأسئلة الشائعة» (3 Nov 2026): scripts/faq-build.mjs → content/faq.generated.json (without the key:
     content/faq.json, the dashboard's seed).
     The guest reviews of «آراء الضيوف» (7 Nov 2026): scripts/reviews-build.mjs → content/reviews.generated.json (without
     the key: content/reviews.json, the dashboard's seed).
     The partner logos of «شعارات الشركاء» (7 Nov 2026): scripts/partner-logos-build.mjs → public/images/partner-logos/
     (the files, never committed) + content/partner-logos.generated.json (without the key: content/partner-logos.json,
     the dashboard's seed — empty).
  4. Run `astro build` → dist/ (static).
  5. Print the list of generated pages.

Run `python qa.py` afterwards (the deploy workflow does). Exit non-zero on any error.
`--content-only` stops after step 2 (a docs-only commit's routed checks read the generated function content; 2 Nov 2026).
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CONTENT = ROOT / "content"
DIST = ROOT / "dist"
FUNC_DIR = ROOT / "supabase" / "functions" / "booking-request"

E164 = re.compile(r"^\+[1-9]\d{7,14}$")
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

REQUIRED_FILES = [
    "branches.json", "rooms.json", "pricing.json", "policies.json", "contact.json",
    "legal.json", "offers.json", "site-texts.json", "seo.json", "ui.json",
    "taif-guide.json", "partners.json", "partners-pages.json", "halls.json", "careers.json", "club.json", "turnstile.json", "team.json",
]


def fail(msg: str) -> None:
    print(f"ERROR: {msg}", file=sys.stderr)
    sys.exit(1)


def load_json(name: str) -> dict:
    path = CONTENT / name
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        fail(f"content/{name} is missing")
    except json.JSONDecodeError as e:
        fail(f"content/{name} is not valid JSON: {e}")
    return {}


def validate(content: dict[str, dict]) -> list[str]:
    """Structural checks only. Missing facts are reported by qa.py as [TODO: confirm] markers."""
    problems: list[str] = []
    branches = content["branches.json"]["branches"]
    slugs = {b["slug"] for b in branches}
    if slugs != {"airport-road", "shafa-road"}:
        problems.append(f"branches.json slugs must be airport-road + shafa-road, got {sorted(slugs)}")
    for b in branches:
        for k in ("name_ar", "name_en", "type_ar", "type_en", "address_ar", "address_en", "phone", "whatsapp",
                  "email", "lat", "lng", "check_in", "check_out", "description_ar", "description_en"):
            if b.get(k) in (None, ""):
                problems.append(f"branches.json[{b['slug']}].{k} is empty")
        if b["slug"] == "airport-road" and b.get("type_ar") != "شقق فندقية":
            problems.append("branches.json: airport-road type_ar must be «شقق فندقية» (brand policy)")
        if not E164.match(b.get("phone", "")):
            problems.append(f"branches.json[{b['slug']}].phone is not E.164")

    contact = content["contact.json"]
    for slug, c in contact["branches"].items():
        if slug not in slugs:
            problems.append(f"contact.json has unknown branch {slug}")
        for k in ("phone", "whatsapp"):
            if not E164.match(c.get(k, "")):
                problems.append(f"contact.json.branches[{slug}].{k} is not E.164")
        b = next(x for x in branches if x["slug"] == slug)
        if b["phone"] != c["phone"] or b["whatsapp"] != c["whatsapp"]:
            problems.append(f"branches.json and contact.json disagree on {slug} phone/whatsapp")
    if not E164.match(contact["sales"]["phone"]):
        problems.append("contact.json.sales.phone is not E.164")
    if "booking_notification_emails" in contact["emails"]:
        problems.append("contact.json.emails.booking_notification_emails must not exist: recipients live only in Supabase "
                        "booking_notification_recipients (DECISIONS.md 2026-10-22)")
    # careers (Ahmed, 28 Oct 2026): the privacy notice has ONE copy, policies.json → page.sections[jobs]; the careers
    # page renders it from there, and the applicant email's retention / rights lines must be its own sentences
    jobs_email = contact["emails"].get("jobs", "")
    if not EMAIL.match(jobs_email):
        problems.append("contact.json.emails.jobs is missing or not an email (careers page, job-application emails)")
    jobs_sec = next((s for s in content["policies.json"]["page"]["sections"] if s.get("id") == "jobs"), None)
    careers = content["careers.json"]
    if not jobs_sec:
        problems.append("policies.json: page.sections[jobs] (job applications privacy notice) is missing")
    else:
        for loc in ("ar", "en"):
            body = jobs_sec[f"body_{loc}"]
            if jobs_email not in body:
                problems.append(f"policies.json jobs.body_{loc} must name {jobs_email} (contact.json emails.jobs)")
            for k in ("retention_line", "rights_line"):
                line = careers[loc]["email"][k].replace("{email}", jobs_email)
                if line not in body:
                    problems.append(f"careers.json {loc}.email.{k} is not word for word a sentence of policies.json jobs.body_{loc}")
    if "{entity}" not in careers["ar"]["form"]["consent"] or "{entity}" not in careers["en"]["form"]["consent"]:
        problems.append("careers.json form.consent must take the company name from legal.json ({entity})")
    if not re.match(r"^GTM-[A-Z0-9]+$", contact.get("gtm_container", "")):
        problems.append("contact.json.gtm_container is not a GTM id")

    rooms = content["rooms.json"]["rooms"]
    for r in rooms:
        if r.get("extra_beds_max") not in (0, 1, 2):
            problems.append(f"rooms.json[{r['branch']}/{r['slug']}].extra_beds_max must be 0, 1 or 2 (23 Oct 2026)")
    if not isinstance(content["pricing.json"].get("extra_bed_per_night"), (int, float)):
        problems.append("pricing.json.extra_bed_per_night must be a number (SAR per extra bed per night)")
    if "extra_person_per_night" in content["pricing.json"]:
        problems.append("pricing.json.extra_person_per_night must not exist: the extra-person fee was abolished on 23 Oct 2026")
    seen: set[tuple[str, str]] = set()
    for r in rooms:
        key = (r["branch"], r["slug"])
        if key in seen:
            problems.append(f"rooms.json duplicate slug {key}")
        seen.add(key)
        if r["branch"] not in slugs:
            problems.append(f"rooms.json[{r['slug']}] unknown branch {r['branch']}")
        if not re.match(r"^[a-z0-9-]+$", r["slug"]):
            problems.append(f"rooms.json[{r['slug']}] slug must be a readable kebab-case slug")
        if r.get("pricing_mode") not in ("starting_from", "calendar", "hidden"):
            problems.append(f"rooms.json[{r['slug']}] pricing_mode invalid")
        if r.get("availability") not in ("available", "sold_out"):
            problems.append(f"rooms.json[{r['slug']}] availability invalid")
        plans = r.get("rate_plans", [])
        shown = [p for p in plans if isinstance(p, dict) and p.get("show_on_site")]
        if [p.get("code") for p in shown] != ["room_only"]:
            problems.append(f"rooms.json[{r['slug']}] phase 1 must show exactly the room_only plan")
        bp = r.get("base_price")
        if not isinstance(bp, (int, float)) or isinstance(bp, bool) or bp <= 0:
            problems.append(f"rooms.json[{r['slug']}] base_price must be a positive number")
        elif shown and shown[0].get("base_price") != bp:
            problems.append(f"rooms.json[{r['slug']}] room_only plan price != base_price")
        if not r.get("verified"):
            problems.append(f"rooms.json[{r['slug']}] is not verified")
        for k in ("name_ar", "name_en", "description_ar", "description_en", "bed_ar", "bed_en"):
            if not r.get(k):
                problems.append(f"rooms.json[{r['slug']}].{k} is empty")
        for k in ("size_m2", "capacity", "included_guests"):
            v = r.get(k)
            if not isinstance(v, (int, float)) or isinstance(v, bool) or v <= 0:
                problems.append(f"rooms.json[{r['slug']}].{k} must be a positive number")
        feats = r.get("features", {})
        for k in ("kitchen", "living_room", "balcony", "jacuzzi", "washer", "fridge", "kettle"):
            if not isinstance(feats.get(k), bool):
                problems.append(f"rooms.json[{r['slug']}].features.{k} must be true/false")
        if not isinstance(r.get("in_room_amenities"), list):
            problems.append(f"rooms.json[{r['slug']}].in_room_amenities must be a list")
        if r["branch"] == "airport-road" and feats.get("fridge") is not True:
            problems.append(f"rooms.json[{r['slug']}] Airport Road rooms all have a fridge (DECISIONS 8 Oct)")
        if feats.get("washer") is True:
            problems.append(f"rooms.json[{r['slug']}] no in-room washers anywhere (DECISIONS 8 Oct)")

    pricing = content["pricing.json"]
    if pricing.get("display_mode") not in ("hidden", "runtime") and ("{price}" not in pricing["display_ar"] or "{price}" not in pricing["display_en"]):
        problems.append("pricing.json display strings must contain {price} unless display_mode is hidden")
    if pricing["rate_plans"]["bed_and_breakfast"].get("show_on_site") is not False:
        problems.append("pricing.json: bed_and_breakfast must stay hidden in phase 1")

    seo = content["seo.json"]
    if not seo.get("site_url", "").startswith("https://"):
        problems.append("seo.json.site_url must be https")
    if not seo.get("live_url", "").startswith("https://"):
        problems.append("seo.json.live_url must be https (where the site answers today: the base of every email link)")
    for key in ("home", "airport-road", "shafa-road", "offers", "contact", "policies", "booking", "booking-success", "404"):
        if key not in seo["pages"]:
            problems.append(f"seo.json.pages missing {key}")

    ui = content["ui.json"]
    if set(ui.keys()) - {"_note"} != {"ar", "en"}:
        problems.append("ui.json must have exactly ar and en blocks")

    taif = content["taif-guide.json"]
    places = taif["places"]
    if len(places) != 17:
        problems.append(f"taif-guide.json must have 17 places, has {len(places)}")
    cats = {c["key"] for c in taif["categories"]}
    seen_ids: set[str] = set()
    for pl in places:
        if pl["id"] in seen_ids:
            problems.append(f"taif-guide.json duplicate id {pl['id']}")
        seen_ids.add(pl["id"])
        if pl["category"] not in cats:
            problems.append(f"taif-guide.json[{pl['id']}] unknown category {pl['category']}")
        if pl["nearest_branch"] not in slugs:
            problems.append(f"taif-guide.json[{pl['id']}] nearest_branch must be a branch slug")
        if not pl.get("maps") or not all(m.get("url", "").startswith("https://") for m in pl["maps"]):
            problems.append(f"taif-guide.json[{pl['id']}] needs at least one https maps link")
        img = pl["image"]
        base = img["base"].split("/images/", 1)[1]
        for w in img["widths"]:
            if not (CONTENT / "images" / f"{base}-{w}.webp").is_file():
                problems.append(f"taif-guide.json[{pl['id']}] missing content/images/{base}-{w}.webp")
        for k in ("alt_ar", "alt_en"):
            if len(img.get(k, "")) < 8:
                problems.append(f"taif-guide.json[{pl['id']}] image.{k} is not descriptive")

    for n in ("airport-exterior", "shafa-exterior", "suite-living", "umrah-room", "function-hall"):
        for w in (800, 1400):
            if not (CONTENT / "images" / "partners" / f"{n}-{w}.webp").is_file():
                problems.append(f"content/images/partners/{n}-{w}.webp missing (approved legacy B2B photo)")
    pr = content["partners.json"]
    f = pr["facts"]
    if f["units_airport"] + f["units_shafa"] != f["units_total"]:
        problems.append("partners.json units_airport + units_shafa != units_total")
    for b in branches:
        key = "units_airport" if b["slug"] == "airport-road" else "units_shafa"
        if b.get("units") != f[key]:
            problems.append(f"partners.json {key} ({f[key]}) != branches.json units ({b.get('units')})")
    if f["room_types"] != len([r for r in rooms if r.get("show_on_site")]):
        problems.append("partners.json room_types != rooms shown on site")
    if f["hall"]["capacity"] != 50 or f["hall"]["branch"] != "airport-road":
        problems.append("partners.json hall must be airport-road / 50 (branches description)")
    if pr["contact"]["phone"] != contact["sales"]["phone"] or pr["contact"]["email"] != contact["sales"]["email"]:
        problems.append("partners.json contact must match contact.json sales line")
    for row in pr["room_table"]["rows"]:
        for ref in [x.strip() for x in row["room"].split("|")]:
            br, sl = ref.split("/")
            if not any(r["branch"] == br and r["slug"] == sl for r in rooms):
                problems.append(f"partners.json room_table references unknown room {ref}")
    fs = pr.get("fact_sheet", {})
    if fs.get("show_button") and fs.get("approved_for_site"):
        for lang, name in fs["files"].items():
            if not (ROOT / "public" / "docs" / name).is_file():
                problems.append(f"partners.json fact_sheet.files.{lang} = {name} missing from public/docs/")

    # café: dining block on Airport Road must agree with contact.json → cafe; the menu data + frames must be complete
    cafe = contact.get("cafe")
    airport = next(b for b in branches if b["slug"] == "airport-road")
    dining = airport.get("dining")
    if not cafe or not dining:
        problems.append("contact.json cafe / branches.json airport-road dining missing")
    else:
        for k in ("phone", "whatsapp", "phone_display"):
            if dining.get(k) != cafe.get(k):
                problems.append(f"branches.json dining.{k} != contact.json cafe.{k}")
        if dining.get("name") != cafe.get("name") or "Café & Restaurant" not in dining.get("name", ""):
            problems.append("dining.name must be the 'Armada Residence Café & Restaurant' sub-brand (CLAUDE.md §4)")
        if dining.get("menu_url") != contact.get("menu_url"):
            problems.append("branches.json dining.menu_url != contact.json menu_url")
        if dining.get("rooftop", {}).get("show_on_site"):
            problems.append("dining.rooftop.show_on_site must stay false until name, menu and opening date are confirmed")
    for n in ("cutlet-penne", "cutlet-alfredo", "caesar-salad", "pizza-margherita"):
        for w in (800, 1400):
            if not (CONTENT / "images" / "dining" / f"{n}-{w}.webp").is_file():
                problems.append(f"content/images/dining/{n}-{w}.webp missing (approved café photo)")
    # /menu/ = the published café menu copied verbatim by scripts/menu-publish.py (public/menu + public/en/menu)
    menu_index = ROOT / "public/menu/index.html"
    if not menu_index.is_file() or not (ROOT / "public/en/menu/index.html").is_file():
        problems.append("public/menu/index.html or public/en/menu/index.html missing — run python scripts/menu-publish.py --prefetch")
    else:
        html = menu_index.read_text(encoding="utf-8")
        m = re.search(r'whatsappNumber:\s*"(\d+)"', html)
        if not m or "+" + m.group(1) != cafe.get("whatsapp"):
            problems.append("public/menu/index.html CONFIG.whatsappNumber != contact.json cafe.whatsapp")
        fm = re.search(r"^const FRAMES = (\{.*\});", html, re.M)
        if not fm:
            problems.append("public/menu/index.html: FRAMES constant not found")
        else:
            for folder, fr in json.loads(fm.group(1)).items():
                for key, st in fr["sets"].items():
                    for i in (0, fr["count"] - 1):
                        p = ROOT / "public/menu" / st["pattern"].replace("%04d", f"{i:04d}")
                        if not p.is_file():
                            problems.append(f"menu frames: public/menu/{st['pattern'].replace('%04d', f'{i:04d}')} missing")
        if "fonts.googleapis" in html:
            problems.append("public/menu/index.html still loads Google Fonts")
        if not (ROOT / "public/menu/assets/ARMADA_Cafe_Restaurant_Menu_2026.pdf").is_file():
            problems.append("public/menu/assets/ARMADA_Cafe_Restaurant_Menu_2026.pdf missing")
    problems += cancellation_problems(content)
    problems += cancellation_reason_problems(content)
    return problems


def cancellation_time(hhmm: str, loc: str) -> str:
    """policies.json → cancellation.deadline_time («14:00») as the texts write it: «2:00 ظهرًا» / "2:00 pm"."""
    h, m = (int(x) for x in hhmm.split(":"))
    h12 = h % 12 or 12
    if loc == "en":
        return f"{h12}:{m:02d} {'am' if h < 12 else 'pm'}"
    part = "صباحًا" if h < 12 else "ظهرًا" if h < 15 else "عصرًا" if h < 18 else "مساءً"
    return f"{h12}:{m:02d} {part}"


def cancellation_problems(content: dict[str, dict]) -> list[str]:
    """The ONE cancellation policy (Ahmed, 6 Nov 2026): policies.json → cancellation holds the data (deadline_time on the
    arrival day, Asia/Riyadh; fee = the first night) and the approved sentences; every other cancellation text of content/
    (the policies page, the «لماذا أرمادا» item the emails quote, «عن أرمادا ريزيدنس», the FAQ seed) must carry them, and
    each sentence must name the deadline the data holds — a change of the data without the texts (or the reverse) fails."""
    out: list[str] = []
    c = content["policies.json"]["cancellation"]
    if c.get("deadline_day") != "arrival" or c.get("fee") != "first_night" or c.get("timezone") != "Asia/Riyadh":
        out.append("policies.json cancellation: deadline_day arrival, fee first_night and timezone Asia/Riyadh expected")
    if not re.fullmatch(r"\d{2}:\d{2}", str(c.get("deadline_time", ""))):
        return out + ["policies.json cancellation.deadline_time must be HH:MM"]
    for loc in ("ar", "en"):
        when = cancellation_time(c["deadline_time"], loc)
        for key in (loc, f"short_{loc}", f"about_{loc}"):
            if when not in c.get(key, ""):
                out.append(f"policies.json cancellation.{key} does not name {when!r} (deadline_time {c['deadline_time']})")
        full = c[loc]
        sec = next((s for s in content["policies.json"]["page"]["sections"] if s["id"] == "cancellation"), None)
        if not sec or not sec[f"body_{loc}"].startswith(full):
            out.append(f"policies.json page.sections[cancellation].body_{loc} must start with cancellation.{loc}")
        item = next((x for x in content["site-texts.json"]["why_armada"]["items"] if x["title_en"] == "Flexible cancellation"), None)
        # the home card (7 Nov 2026) states the short line as a sentence: «إلغاء مجاني حتى 2:00 ظهرًا يوم الوصول.»
        if not item or item[f"body_{loc}"] != c[f"short_{loc}"] + ".":
            out.append(f"site-texts.json why_armada «Flexible cancellation» body_{loc} must equal policies.json cancellation.short_{loc} + '.'")
        if c[f"about_{loc}"] not in content["site-texts.json"]["about"][f"body_{loc}"]:
            out.append(f"site-texts.json about.body_{loc} must carry policies.json cancellation.about_{loc}")
    faq = json.loads((CONTENT / "faq.json").read_text(encoding="utf-8"))
    q = next((x for x in faq.get("items", []) if x.get("id") == "cancellation"), None)
    if not q or not q["a_ar"].startswith(c["ar"]) or not q["a_en"].startswith(c["en"]):
        out.append("faq.json «cancellation»: the answer must start with policies.json cancellation.ar / .en")
    return out


CANCEL_REASON_CODES = ("guest_request", "no_availability", "duplicate", "payment_not_completed", "other", "test_booking")


def cancellation_reason_problems(content: dict[str, dict]) -> list[str]:
    """policies.json → cancellation_reasons (9 Nov 2026): exactly the codes the database accepts (reservations.
    cancel_reason_code, migration 20261109200000), in `order`; every reason that notifies has a staff label and both
    guest phrases — single-line, no digits, short enough for a WhatsApp variable; the fallback notifies; test_booking
    never does."""
    out: list[str] = []
    cr = content["policies.json"].get("cancellation_reasons") or {}
    reasons = cr.get("reasons") or {}
    if tuple(cr.get("order") or ()) != CANCEL_REASON_CODES or set(reasons) != set(CANCEL_REASON_CODES):
        out.append(f"policies.json cancellation_reasons: order and reasons must be exactly {', '.join(CANCEL_REASON_CODES)}")
        return out
    for code, r in reasons.items():
        if not str(r.get("staff_ar", "")).strip():
            out.append(f"policies.json cancellation_reasons.{code}: staff_ar is empty")
        if r.get("notify") is not True:
            continue
        for loc in ("ar", "en"):
            t = str(r.get(f"guest_{loc}", ""))
            if not t.strip() or len(t) > 80 or re.search(r"[\r\n\t]|\d| {2,}", t):
                out.append(f"policies.json cancellation_reasons.{code}.guest_{loc}: one line, 1–80 characters, no digits")
    if cr.get("fallback") not in reasons or reasons[cr["fallback"]].get("notify") is not True:
        out.append("policies.json cancellation_reasons.fallback must be a reason that notifies")
    if reasons["test_booking"].get("notify") is not False:
        out.append("policies.json cancellation_reasons.test_booking must never notify the guest")
    return out


def apply_published_texts(content: dict[str, dict]) -> None:
    """The texts published from «المحتوى والظهور» (content/content.generated.json → texts): each is written at its JSON
    path (ar and en) of its content file, after its anchors (the item's slug / key / id at the time the field was made)
    are checked against the file — a moved or renamed item fails the build instead of landing on the wrong text."""
    gen_file = CONTENT / "content.generated.json"
    if not gen_file.is_file():
        return
    gen = json.loads(gen_file.read_text(encoding="utf-8"))
    texts = gen.get("texts") or []

    def walk(obj, path):
        for k in path:
            obj = obj[int(k)] if isinstance(obj, list) else obj[k]
        return obj

    problems = []
    for t in texts:
        doc = content.get(t["file"])
        if doc is None:
            problems.append(f"{t['key']}: unknown file {t['file']}")
            continue
        for a in t.get("anchor") or []:
            try:
                ok = walk(doc, a["path"]) == a["value"]
            except (KeyError, IndexError, TypeError):
                ok = False
            if not ok:
                problems.append(f"{t['key']}: content/{t['file']} {'/'.join(a['path'])} is no longer {a['value']!r}")
    if problems:
        fail("published texts do not match the content files (update the field in the dashboard or the file):\n  - " + "\n  - ".join(problems))
    for t in texts:
        doc = content[t["file"]]
        for lang in ("ar", "en"):
            path = t[f"path_{lang}"]
            parent = walk(doc, path[:-1])
            if isinstance(parent, list):
                parent[int(path[-1])] = t[lang]
            else:
                parent[path[-1]] = t[lang]
    if texts:
        print(f"✓ «المحتوى والظهور»: {len(texts)} published text(s) applied")


def sar_text(amount: float, L: str) -> str:
    """The riyal formatter of rules.ts → sarText (one rule for the site, the emails and the build): «50 ريالًا»,
    «200 ريال», «3 ريالات» / "SAR 50"."""
    whole = round(amount * 100) % 100 == 0
    num = str(round(amount)) if whole else f"{amount:.2f}"
    if L == "en":
        return f"SAR {num}"
    n = round(amount)
    k = n % 100
    noun = "ريال" if not whole else "ريالات" if 3 <= k <= 10 else "ريال" if k == 0 or (k <= 2 and n > 100) else "ريالًا"
    return f"{num} {noun}"


def resolve_fees(content: dict[str, dict]) -> dict:
    """The fees the static site states (E1, Ahmed 1 Nov 2026): the breakfast price per adult per night and the extra-bed
    fee per night from the dashboard Settings, read with the publishable key through the read-only RPC site_fees (saving
    those settings already asks for a rebuild). pricing.json is the seed and the fallback (astro dev, a scratch build, the
    project unreachable). Written to content/fees.generated.json (gitignored) for src/lib/content.ts and qa.py."""
    pricing = content["pricing.json"]
    out = {"source": "pricing.json", "extra_bed_per_night": pricing["extra_bed_per_night"], "breakfast_adult": pricing["breakfast"]["addon_price_per_person"],
           # the children's breakfast (Ahmed, 15 Nov 2026): Settings → breakfast.child_tiers [{max_age, price}]; the texts are
           # generated from them ({breakfast_free_age}, {breakfast_child_age}, {breakfast_child}) — never typed
           "breakfast_child_tiers": pricing["breakfast"]["child_tiers"]}
    endpoint = os.environ.get("PUBLIC_BOOKING_ENDPOINT", "")
    key = os.environ.get("PUBLIC_SUPABASE_ANON_KEY", "")
    if endpoint and key:
        try:
            import urllib.request
            origin = endpoint.split("/functions/")[0]
            req = urllib.request.Request(f"{origin}/rest/v1/rpc/site_fees", data=b"{}", method="POST",
                                         headers={"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=15) as res:
                live = json.loads(res.read().decode("utf-8"))
            for k in ("extra_bed_per_night", "breakfast_adult"):
                if isinstance(live.get(k), (int, float)) and live[k] >= 0:
                    out[k] = int(live[k]) if float(live[k]).is_integer() else live[k]
            # lunch and dinner (6 Dec 2026, «الوجبات والخطط»): the adult prices in effect on the build date (null before
            # they start — 1 Jan 2027); the scheduled New Year build (deploy.yml) brings them in
            for k in ("lunch_adult", "dinner_adult"):
                if isinstance(live.get(k), (int, float)) and live[k] >= 0:
                    out[k] = int(live[k]) if float(live[k]).is_integer() else live[k]
            tiers = live.get("breakfast_child_tiers")
            if isinstance(tiers, list) and tiers and all(isinstance(t, dict) and isinstance(t.get("max_age"), (int, float)) and isinstance(t.get("price"), (int, float)) for t in tiers):
                out["breakfast_child_tiers"] = [{"max_age": int(t["max_age"]), "price": int(t["price"]) if float(t["price"]).is_integer() else t["price"]} for t in tiers]
            # 26 Dec 2026 (Ahmed): the breakfast's next dated price — the static texts state until when today's price holds
            nxt = live.get("breakfast_next")
            if isinstance(nxt, dict) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(nxt.get("from", ""))) and isinstance(nxt.get("adult"), (int, float)) and nxt["adult"] > 0 and isinstance(nxt.get("child_tiers"), list) and nxt["child_tiers"]:
                num = lambda x: int(x) if float(x).is_integer() else x  # noqa: E731
                out["breakfast_next"] = {"from": nxt["from"], "adult": num(nxt["adult"]), "child_tiers": [{"max_age": int(t["max_age"]), "price": num(t["price"])} for t in nxt["child_tiers"]]}
            out["source"] = "supabase"
        except Exception as e:  # noqa: BLE001 — the build must not depend on the project being awake
            print(f"NOTE: fees from pricing.json (site_fees unreachable: {e})")
    # the sample qa (check-all): a next dated price, so the validity line is built and judged whatever the price list holds
    if os.environ.get("FEES_FIXTURE"):
        out.update(json.loads((ROOT / os.environ["FEES_FIXTURE"]).read_text(encoding="utf-8")))
        out["source"] = "fixture"
    print(f"✓ fees ({out['source']}): extra bed {out['extra_bed_per_night']}, breakfast {out['breakfast_adult']} per adult per day, children {out['breakfast_child_tiers']}{', next ' + str(out['breakfast_next']) if out.get('breakfast_next') else ''}")
    (CONTENT / "fees.generated.json").write_text(json.dumps({"_note": "Generated by build.py (resolve_fees) — do not edit.", **out}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return out


def team_hashes(team: dict) -> list[str]:
    """content/team.json → token_sha256 (11 Nov 2026): 64-hex SHA-256 values only — the token itself is never committed."""
    hashes = team.get("token_sha256", [])
    if not isinstance(hashes, list) or not hashes or not all(isinstance(h, str) and re.fullmatch(r"[0-9a-f]{64}", h) for h in hashes):
        fail("content/team.json: token_sha256 must be a non-empty list of lower-case 64-hex SHA-256 values")
    if not isinstance(team.get("max_age_days"), int) or not 1 <= team["max_age_days"] <= 400:
        fail("content/team.json: max_age_days must be a whole number of days (1-400)")
    return hashes


def generate_function_content(content: dict[str, dict], fees: dict) -> None:
    """Everything the Edge Function needs from content/, regenerated on every build."""
    branches = content["branches.json"]["branches"]
    contact = content["contact.json"]
    rooms = [r for r in content["rooms.json"]["rooms"] if r.get("show_on_site")]
    ui = content["ui.json"]
    counts = {b["slug"]: sum(1 for r in rooms if r["branch"] == b["slug"]) for b in branches}
    print(f"✓ rooms on site: {len(rooms)} ({', '.join(f'{k}: {v}' for k, v in counts.items())})")
    # the review request's link (9 Nov 2026): each branch's own Google review link, never another host
    for b in branches:
        if not re.fullmatch(r"https://g\.page/r/[A-Za-z0-9_-]+/review", b.get("google_review_url", "")):
            sys.exit(f"✗ branches.json: {b['slug']} needs google_review_url = https://g.page/r/<id>/review")
    out = {
        "_generated": "by build.py from content/ — do not edit",
        "site_url": content["seo.json"]["site_url"],
        # Cloudflare Turnstile (4 Nov 2026): the functions verify a token only while the setting is on with a site key
        "turnstile": {"enabled": bool(content["turnstile.json"].get("enabled") and content["turnstile.json"].get("site_key"))},
        # internal devices (11 Nov 2026): the SHA-256 of the team tokens; booking-request takes «مصدر الحجز» only from one
        "team_token_sha256": team_hashes(content["team.json"]),
        # where the site answers today (4 Nov 2026): every link in the emails (club, member offers, ?go=, dining) and the
        # email logo — the review address until switch day, then https://armadaresidence.com (seo.json → live_url)
        "live_url": content["seo.json"]["live_url"].rstrip("/"),
        "enquiry_types": content.get("partners.json", {}).get("enquiry_types", []),
        # sales line for the partner confirmation's WhatsApp link (public number). Recipient addresses are
        # never generated here: they live only in Supabase booking_notification_recipients.
        "sales_phone_display": contact["sales"]["phone_display"],
        # 15 Nov 2026 (Guest Hub): the sales email the assistant gives with a group or hall request
        "sales_email": contact["sales"]["email"],
        "sales_whatsapp": contact["sales"]["whatsapp"],
        # partner-form labels and request-type names for the reception email (Arabic) and confirmation
        "partner_labels": {loc: {k: v[loc] for k, v in content["partners-pages.json"]["form"]["fields"].items()} for loc in ("ar", "en")},
        "request_types": {loc: {k: v[loc] for k, v in content["partners-pages.json"]["form"]["reqtypes"]} for loc in ("ar", "en")},
        "meal_labels": {loc: {k: v[loc] for k, v in content["partners-pages.json"]["form"]["meal_opts"]} for loc in ("ar", "en")},
        "branches": [
            {
                "slug": b["slug"],
                "name_ar": b["name_ar"],
                "name_en": b["name_en"],
                "phone": contact["branches"][b["slug"]]["phone"],
                "phone_display": contact["branches"][b["slug"]]["phone_display"],
                "whatsapp": contact["branches"][b["slug"]]["whatsapp"],
                "address_ar": b["address_ar"],
                "address_en": b["address_en"],
                "maps_url": b["maps_url"],
                # the arrival reminder's {{4}} is maps_url; the review request's {{3}} the Google review link (9 Nov 2026)
                "google_review_url": b["google_review_url"],
            }
            for b in branches
        ],
        "rooms": [
            {"slug": r["slug"], "branch": r["branch"], "name_ar": r["name_ar"], "name_en": r["name_en"],
             "availability": r["availability"], "capacity": r["capacity"], "extra_beds_max": r.get("extra_beds_max", 0)}
            for r in rooms
        ],
        "labels": {loc: ui[loc]["form"] for loc in ("ar", "en")},
        "email": {loc: ui[loc]["email"] for loc in ("ar", "en")},
        # dashboard staff emails (26 Oct 2026): invite / recovery templates (scripts/auth-templates.mjs) and the sign-in code
        "staff_email": {loc: ui[loc]["staff_email"] for loc in ("ar", "en")},
        # dining (2 Nov 2026): the opening email of «أبلغني عند الافتتاح» (supabase/functions/dining-notify)
        "dining_email": {loc: ui[loc]["dining_email"] for loc in ("ar", "en")},
        # phase 2a (25 Oct 2026): price-breakdown labels shared by the form and the confirmed-booking emails, and the
        # dashboard origin the low-inventory alert links to (ADMIN_URL to point at a preview deployment)
        "quote": {loc: ui[loc]["quote"] for loc in ("ar", "en")},
        # dates in the emails follow the date picker (approved 25 Oct 2026): «الاثنين 2 نوفمبر 2026» / "Mon, 2 Nov 2026"
        "datepicker": {loc: {k: ui[loc]["datepicker"][k] for k in ("months", "months_short", "weekdays", "weekdays_short", "field_format")} for loc in ("ar", "en")},
        # every browser origin the public site functions answer (booking-request, job-application — supabase/functions/_shared/
        # site-cors.ts): the domain and its www form (30 Oct 2026). The GitHub Pages review origin was dropped once the switch
        # was verified (launch day, 8 Nov 2026): armadaresidence.github.io/armadaresidence-website now 301s to the domain
        "site_origins": [content["seo.json"]["site_url"], content["seo.json"]["site_url"].replace("https://", "https://www.", 1)],
        "admin_url": os.environ.get("ADMIN_URL", "https://admin.armadaresidence.com"),
        # every browser origin the dashboard is served from — the functions' CORS allow-list (supabase/functions/_shared/cors.ts):
        # the domain and, until the CNAME exists, the GitHub Pages deployment of ArmadaResidence/armadaresidence-admin
        "admin_origins": [os.environ.get("ADMIN_URL", "https://admin.armadaresidence.com"), os.environ.get("ADMIN_REVIEW_URL", "https://armadaresidence.github.io/armadaresidence-admin")],
        # approved copy reused by the email layout (23 Oct 2026) — no new wording in the function
        "success_heading": {loc: ui[loc]["success"]["heading"] for loc in ("ar", "en")},
        "check_in_line": {loc: content["policies.json"][f"check_in_{loc}"] for loc in ("ar", "en")},
        "check_out_line": {loc: content["policies.json"][f"check_out_{loc}"] for loc in ("ar", "en")},
        # the one cancellation policy (policies.json → cancellation, 6 Nov 2026): the full sentence
        "cancellation_line": {loc: content["policies.json"]["cancellation"][loc] for loc in ("ar", "en")},
        # the cancellation reasons (9 Nov 2026): the code staff pick → the guest phrase of booking_cancelled_v2 {{6}} and of
        # the cancellation email; notify false = nothing to the guest (cancellation_reason_problems checks the list)
        "cancel_reasons": content["policies.json"]["cancellation_reasons"],
        # 6 Dec 2026: the free-cancellation deadline the assistant checks before it cancels a guest's booking itself
        # (policies.json → cancellation.deadline_time on the arrival day, Asia/Riyadh — public.hub_cancel_booking)
        "cancellation_deadline_time": content["policies.json"]["cancellation"]["deadline_time"],
        # 29 Dec 2026: the approved times a learned card is held against (hub learn.ts officialPolicies — a card that says
        # otherwise never goes live): policies.json check-in / check-out and the breakfast hours of pricing.json
        "policy_times": {"check_in": content["policies.json"]["check_in"], "check_out": content["policies.json"]["check_out"],
                         "late_checkout": {k.removeprefix("until_"): v for k, v in content["policies.json"]["late_checkout"].items() if k.startswith("until_")},
                         "breakfast": [f"{int(h):02d}:{m}" for h, m in re.findall(r"(\d{1,2}):(\d{2})", content["pricing.json"]["breakfast"]["hours_ar"])]},
        # Guest Hub H5 (14 Nov 2026): the site's «يبدأ من» sentence (spec §4.2) and the booking form's request reasons, reused
        "price_from_line": {loc: ui[loc]["price"]["from_line"] for loc in ("ar", "en")},
        "quote_reasons": {loc: ui[loc]["quote"]["reasons"] for loc in ("ar", "en")},
        "partner_reply_line": content["partners-pages.json"]["form"]["sent_body"],
        "legal_line": {loc: content["legal.json"][f"footer_line_{loc}"] for loc in ("ar", "en")},
        # the two-line email footer (Ahmed, 26 Oct 2026): entity, then CR · VAT — from legal.json, never typed in email.ts
        "legal": {loc: {"entity": content["legal.json"][f"entity_{loc}"], "cr": content["legal.json"]["cr"], "vat": content["legal.json"]["vat"],
                        "cr_label": content["legal.json"][f"cr_label_{loc}"], "vat_label": content["legal.json"][f"vat_label_{loc}"]} for loc in ("ar", "en")},
        "brand": {loc: content["legal.json"][f"brand_{loc}"] for loc in ("ar", "en")},
        # extra bed (23 Oct 2026): fee per bed per night — Settings at build time (resolve_fees, 2 Nov 2026), the fallback
        # when a stored request carries no snapshot; the emails write the line from the request's own fee (sar())
        "extra_bed_fee": fees["extra_bed_per_night"],
        "wa_prefill": {loc: {"branch": ui[loc]["cta"]["whatsapp_prefill_branch"], "partners": ui[loc]["cta"]["whatsapp_prefill_partners"]} for loc in ("ar", "en")},
        # emails cannot show SVG: a 2x PNG of the approved logo (scripts/email-logo.mjs), hosted on the site. Until
        # the domain switch the site lives on the GitHub Pages project URL; set EMAIL_ASSETS_BASE to the domain then.
        # careers (28 Oct 2026): the job-application function's labels, options and email copy (careers.json), the
        # jobs mailbox named in the copy (contact.json; the recipients themselves live only in Supabase, scope careers)
        "careers": {loc: {"form": content["careers.json"][loc]["form"], "success": content["careers.json"][loc]["success"],
                          "email": content["careers.json"][loc]["email"]} for loc in ("ar", "en")},
        "jobs_email": contact["emails"]["jobs"],
        # «إياب» (3 Nov 2026): the welcome email (club function), the follow link and the consent version the
        # booking form and the club form record (club.json; the wording itself lives in public.consent_texts too)
        "club_email": {loc: {**content["club.json"][loc]["welcome_email"], "follow": content["club.json"][loc]["follow"]} for loc in ("ar", "en")},
        "club_follow_url": content["club.json"]["follow_url"],
        # «إرسال للأعضاء» (part E): the member-only offer email
        "club_offer_email": {loc: content["club.json"][loc]["offer_email"] for loc in ("ar", "en")},
        # WhatsApp (9 Nov 2026, wa-automation): the one plain reply to an opt-out message
        "club_whatsapp": {loc: content["club.json"][loc]["whatsapp"] for loc in ("ar", "en")},
        # «انضم إلى إياب» after a booking (9 Nov 2026): the request / confirmed emails' one line (club.json → invite)
        "club_invite": {loc: {k: v for k, v in content["club.json"][loc]["invite"].items() if not k.startswith("_")} for loc in ("ar", "en")},
        "club_consent_version": content["club.json"]["consent"]["version"],
        # versions a page loaded before a wording change may still send (accepted; the one the guest saw is recorded)
        "club_consent_previous": content["club.json"]["consent"].get("previous", []),
        # H9 fix 1 (16 Nov 2026): the confirmed links a WhatsApp teaching may give guests (contact.json -> social; the
        # hotel Linktree, never the cafe one) - learn.ts confirmedLinks
        "social": contact["social"],
        "email_logo_url": os.environ.get("EMAIL_ASSETS_BASE", content["seo.json"]["live_url"]).rstrip("/") + "/email/armada-residence-logo-reversed@2x.png",
    }
    FUNC_DIR.mkdir(parents=True, exist_ok=True)
    (FUNC_DIR / "content.generated.json").write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"✓ generated {FUNC_DIR.relative_to(ROOT) / 'content.generated.json'}")


FEATURE_KEYS = ("kitchen", "living_room", "balcony", "jacuzzi")


def room_catalog() -> tuple[list | None, str]:
    """The room types as the dashboard «الغرف» holds them (10 Nov 2026): public.site_room_catalog (publishable key) on
    the booking endpoint's project, or the file named by ROOMS_FIXTURE (the sample build of the checks). None when the
    project is unreachable, the keys are absent (astro dev, a scratch build) or the function does not exist yet."""
    fixture = os.environ.get("ROOMS_FIXTURE", "")
    if fixture:
        return json.loads(Path(fixture).read_text(encoding="utf-8")), "fixture"
    endpoint = os.environ.get("PUBLIC_BOOKING_ENDPOINT", "")
    key = os.environ.get("PUBLIC_SUPABASE_ANON_KEY", "")
    if not endpoint or not key:
        return None, "no Supabase endpoint / key in the environment"
    try:
        import urllib.request
        origin = endpoint.split("/functions/")[0]
        req = urllib.request.Request(f"{origin}/rest/v1/rpc/site_room_catalog", data=b"{}", method="POST",
                                     headers={"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=15) as res:
            rows = json.loads(res.read().decode("utf-8"))
        if not isinstance(rows, list) or not rows:
            return None, "site_room_catalog returned no room type"
        return rows, "supabase"
    except Exception as e:  # noqa: BLE001 — the build must not depend on the project being awake
        return None, f"site_room_catalog unreachable: {e}"


def num(v):
    """a JSON number from the dashboard as the seed writes it (57, not 57.0)"""
    return int(v) if float(v).is_integer() else float(v)


def room_from_catalog(row: dict, seed: dict | None, branch_seed: dict | None) -> dict:
    """One room type in the shape of rooms.json: the dashboard's values over the seed entry of the same branch/slug (its
    rate plans, legacy fields, laundry line and labels kept), or a new entry when the dashboard added the type."""
    base = json.loads(json.dumps(seed)) if seed else {
        "slug": row["slug"], "branch": row["branch"], "currency": "SAR", "pricing_mode": "hidden", "price_verified": True,
        "vat_included": True, "active": True, "show_on_site": True, "verified": True, "flags": [],
        "rate_plans": [{"code": "room_only", "breakfast_included": False, "show_on_site": True},
                       {"code": "bed_and_breakfast", "breakfast_included": True, "show_on_site": False, "phase": 2}],
        "features": {k: v for k, v in ((branch_seed or {}).get("features") or {}).items() if k.startswith("laundry_")},
        "description_note": "from the dashboard «الغرف»",
    }
    amen = list(row.get("amenities") or [])
    base.update({
        "name_ar": row["name_ar"], "name_en": row["name_en"], "category": row.get("category") or "standard",
        "capacity": int(row["capacity"]), "extra_beds_max": int(row.get("extra_beds_max") or 0), "included_guests": int(row["capacity"]),
        "bed_ar": row.get("bed_ar") or "", "bed_en": row.get("bed_en") or "",
        "in_room_amenities": amen,
        "description_ar": row.get("description_ar") or "", "description_en": row.get("description_en") or "",
        "availability": "available" if row.get("bookable") else "sold_out",
        "show_home": bool(row.get("show_home")), "show_on_site": True,
    })
    # the room type's Google room ID (10 Dec 2026): set once in the dashboard's database, never changed — ?room= takes it too
    if row.get("type_code"):
        base["type_code"] = row["type_code"]
    if row.get("size_m2") is not None:
        base["size_m2"] = num(row["size_m2"])
    if row.get("base_rate") is not None:
        rate = num(row["base_rate"])
        base["base_price"] = rate
        for plan in base["rate_plans"]:
            if plan.get("code") == "room_only":
                plan["base_price"] = rate
    feats = set(row.get("features") or [])
    f = dict(base.get("features") or {})
    for k in FEATURE_KEYS:
        f[k] = k in feats
    f["washer"] = False
    f["fridge"] = "fridge" in amen
    f["kettle"] = "kettle" in amen
    base["features"] = f
    if base["availability"] == "sold_out" and not base.get("availability_ar"):
        base["availability_ar"], base["availability_en"] = "غير متاح حاليًا", "Currently unavailable"
    return base


def resolve_rooms(content: dict[str, dict]) -> dict:
    """The room types the site shows (10 Nov 2026, dashboard «الغرف» — DECISIONS.md 2026-11-10): names, sizes, beds,
    capacities, extra beds, features, equipment, descriptions, order, availability (bookable), the home flag and the
    physical unit counts come from public.site_room_catalog; content/rooms.json and branches.json → units are the seed /
    fallback only. Writes content/rooms.generated.json (gitignored — src/lib/content.ts, astro.config.mjs and qa.py read
    it), adds the room types not shown (hidden in «الغرف», or a seed type deleted there) to content.generated.json →
    hidden.rooms (their addresses redirect to the branch, like «المحتوى والظهور»), and patches `content` in memory so
    everything built after this follows the dashboard. A branch's unit total is the sum of its shown types' counts once
    every one of them has its count; until then branches.json → units.
    Returns the availability map (dist/_availability.json, ROOM_AVAILABILITY / ROOM_HOME)."""
    seed_rooms = content["rooms.json"]["rooms"]
    seed = {f"{r['branch']}/{r['slug']}": r for r in seed_rooms}
    branches = content["branches.json"]["branches"]
    rows, source = room_catalog()
    out_file = CONTENT / "rooms.generated.json"
    if out_file.exists():
        out_file.unlink()
    cg_file = CONTENT / "content.generated.json"
    cg = json.loads(cg_file.read_text(encoding="utf-8")) if cg_file.is_file() else None
    if cg and cg.get("rooms_hidden"):  # a list this function added on an earlier build
        cg["hidden"]["rooms"] = sorted(set(cg["hidden"].get("rooms", [])) - set(cg.pop("rooms_hidden")))
        cg_file.write_text(json.dumps(cg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if rows is None:
        print(f"NOTE: room types from rooms.json ({source})")
        return resolve_availability(content)
    shown = [r for r in rows if r.get("on_site")]
    resolved = []
    for r in shown:
        first_of_branch = next((x for x in seed_rooms if x["branch"] == r["branch"]), None)
        resolved.append(room_from_catalog(r, seed.get(f"{r['branch']}/{r['slug']}"), first_of_branch))
    keys = {f"{r['branch']}/{r['slug']}" for r in shown}
    hidden = sorted({f"{r['branch']}/{r['slug']}" for r in rows if not r.get("on_site")}
                    | {k for k, r in seed.items() if r.get("show_on_site") and k not in keys})
    units, units_source = {}, {}
    for b in branches:
        mine = [r for r in shown if r["branch"] == b["slug"]]
        if mine and all(isinstance(r.get("units"), int) and r["units"] > 0 for r in mine):
            units[b["slug"]], units_source[b["slug"]] = sum(r["units"] for r in mine), "dashboard"
        else:
            units[b["slug"]], units_source[b["slug"]] = b.get("units"), "branches.json"
    gen = {"source": source, "rooms": resolved, "branch_units": units, "branch_units_source": units_source, "hidden": hidden}
    out_file.write_text(json.dumps(gen, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    # the redirects of the room types not shown: one list with «المحتوى والظهور»
    cg = cg or {
        "source": "none", "texts": [], "hidden": {"branches": [], "rooms": [], "sections": []}, "announcements": []}
    hid = cg.setdefault("hidden", {})
    for k in ("branches", "rooms", "sections"):
        hid.setdefault(k, [])
    hid["rooms"] = sorted(set(hid["rooms"]) | set(hidden))
    cg["rooms_hidden"] = hidden
    cg_file.write_text(json.dumps(cg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    # everything built after this follows the dashboard
    content["rooms.json"] = {**content["rooms.json"], "rooms": resolved}
    for b in branches:
        b["units"] = units[b["slug"]]
    if "partners.json" in content:
        f = content["partners.json"]["facts"]
        f["units_airport"] = units.get("airport-road", f["units_airport"])
        f["units_shafa"] = units.get("shafa-road", f["units_shafa"])
        f["units_total"] = f["units_airport"] + f["units_shafa"]
        f["room_types"] = len(resolved)
    by_key = {f"{r['branch']}/{r['slug']}": r for r in resolved}
    changed = sorted(k for k in keys if k in seed and any(seed[k].get(x) != by_key[k].get(x) for x in
                                                          ("name_ar", "name_en", "capacity", "extra_beds_max", "size_m2", "availability", "description_ar", "description_en")))
    print(f"✓ room types from the dashboard ({source}): {len(resolved)} shown, {len(hidden)} not shown"
          f"{' (' + ', '.join(hidden) + ')' if hidden else ''}; new: {', '.join(sorted(keys - set(seed))) or '—'};"
          f" changed: {', '.join(changed) or '—'}; units {', '.join(f'{k} {v} ({units_source[k]})' for k, v in units.items())}")
    return {"source": source,
            "rooms": {k: r["availability"] for k, r in by_key.items()},
            "home": {k: bool(r.get("show_home")) for k, r in by_key.items()}}


def write_room_covers() -> None:
    """Guest Hub H8 (16 Nov 2026): dist/_room-covers.json — each room type's PUBLISHED cover from «الصور» as its 1200 × 630
    JPEG ({'<branch>/<slug>': absolute https URL}). WhatsApp image headers take JPEG / PNG only, so the room cards of the
    chat use the cover's OG crop; a type without its own published cover is absent (its card goes without an image — never
    the branch's photo or a placeholder). Read at run time by hub-agent; the file exists in every build (empty without media)."""
    covers: dict[str, str] = {}
    gen = ROOT / "content" / "media.generated.json"
    base = json.loads((ROOT / "content" / "seo.json").read_text(encoding="utf-8")).get("live_url", "https://armadaresidence.com").rstrip("/")
    try:
        media = json.loads(gen.read_text(encoding="utf-8")) if gen.exists() else {}
    except json.JSONDecodeError:
        media = {}
    for key, entry in sorted((media.get("rooms") or {}).items()):
        og = (entry or {}).get("og_image")
        if isinstance(og, str) and re.fullmatch(r"/images/media/[A-Za-z0-9._-]+\.og\.jpg", og) and (DIST / og.lstrip("/")).exists():
            covers[key] = f"{base}{og}"
    (DIST / "_room-covers.json").write_text(json.dumps({"covers": covers}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"✓ dist/_room-covers.json: {len(covers)} room cover(s) for the chat's room cards")


def resolve_availability(content: dict[str, dict]) -> dict:
    """Room availability on the website (phase 2a.1, dashboard «الغرف»). The dashboard's room_types.bookable, read with
    the publishable key through the read-only RPC site_room_types on the booking endpoint's project, decides each
    room's static availability (available / sold_out: CTA, label, noindex, sitemap, JSON-LD). rooms.json is the seed and
    the fallback when the project is unreachable or the keys are absent (astro dev, a scratch build). The result is
    written to dist/_availability.json for qa.py.
    The home page's «الغرف والأجنحة» (7 Nov 2026): room_types.show_home («في الصفحة الرئيسية» in «الغرف») from the same
    RPC, rooms.json → show_home as the seed / fallback — `home` in the result (ROOM_HOME for the Astro build)."""
    rooms = [r for r in content["rooms.json"]["rooms"] if r.get("show_on_site")]
    out = {"source": "rooms.json", "rooms": {f"{r['branch']}/{r['slug']}": r["availability"] for r in rooms},
           "home": {f"{r['branch']}/{r['slug']}": bool(r.get("show_home")) for r in rooms}}
    endpoint = os.environ.get("PUBLIC_BOOKING_ENDPOINT", "")
    key = os.environ.get("PUBLIC_SUPABASE_ANON_KEY", "")
    if not endpoint or not key:
        print("NOTE: room availability from rooms.json (no Supabase endpoint / key in the environment)")
        return out
    try:
        import urllib.request
        origin = endpoint.split("/functions/")[0]
        req = urllib.request.Request(f"{origin}/rest/v1/rpc/site_room_types", data=b"{}", method="POST",
                                     headers={"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=15) as res:
            rows = json.loads(res.read().decode("utf-8"))
        live = {f"{r['branch']}/{r['slug']}": ("available" if r["bookable"] else "sold_out") for r in rows}
        changed = [k for k, v in out["rooms"].items() if k in live and live[k] != v]
        for k, v in live.items():
            if k in out["rooms"]:
                out["rooms"][k] = v
        for r in rows:
            k = f"{r['branch']}/{r['slug']}"
            if k in out["home"] and "show_home" in r:
                out["home"][k] = bool(r["show_home"])
        out["source"] = "supabase"
        print(f"✓ room availability from the dashboard ({len(live)} room types; {len(changed)} differ from rooms.json: {', '.join(changed) or '—'})")
    except Exception as e:  # noqa: BLE001 — the build must not depend on the project being awake
        print(f"NOTE: room availability from rooms.json (site_room_types unreachable: {e})")
    return out


def sync_images() -> None:
    """content/images/ (approved photos, hero video) → public/images/ so Astro serves them at /images/…"""
    src = CONTENT / "images"
    dst = ROOT / "public" / "images"
    if dst.exists():
        shutil.rmtree(dst)
    if src.is_dir():
        shutil.copytree(src, dst)
        n = sum(1 for p in dst.rglob("*") if p.is_file())
        print(f"✓ synced content/images → public/images ({n} files)")
    else:
        print("NOTE: content/images/ not present — placeholders stay in place (hero poster/video, room photos)")


def sync_media() -> None:
    """.media-build/images/media/ (the derived files of the photos published from the dashboard, scripts/media-build.mjs)
    → public/images/media/ so Astro serves them at /images/media/…"""
    src = ROOT / ".media-build" / "images" / "media"
    dst = ROOT / "public" / "images" / "media"
    if dst.exists():
        shutil.rmtree(dst)
    if src.is_dir() and any(src.iterdir()):
        shutil.copytree(src, dst)
        print(f"✓ synced .media-build/images/media → public/images/media ({sum(1 for p in dst.iterdir())} files)")


def menu_offers(content: dict[str, dict]) -> None:
    """/menu/ (the café app copied verbatim, scripts/menu-publish.py) shows the restaurant & café offers marked «المنيو»
    in «العروض» (2 Nov 2026): a list inserted after the build, above the café footer, in the app's own colours — the app
    itself is untouched, and nothing changes while there is no such offer. Same rules as the pages (src/lib/offers-data.ts):
    on the site, started, not ended on this build's Riyadh date; the explicit price through sarText."""
    data_file = CONTENT / "offers.generated.json"
    data = json.loads(data_file.read_text(encoding="utf-8")) if data_file.is_file() else {"source": "none"}
    if data.get("source") == "none":
        return  # the seed holds the two b2b offers only
    import datetime as dt
    today = data.get("today") or (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=3)).date().isoformat()
    offers = [o for o in data.get("offers") or []
              if o.get("category") == "dining" and o.get("show_menu") and o.get("show_site")
              and (not o.get("valid_from") or o["valid_from"] <= today) and (not o.get("valid_to") or o["valid_to"] >= today)]
    offers.sort(key=lambda o: (o.get("sort", 0), o["slug"]))
    if not offers:
        return
    ui = content["ui.json"]
    from html import escape
    for L, rel in (("ar", "menu/index.html"), ("en", "en/menu/index.html")):
        page = DIST / rel
        if not page.is_file():
            continue
        t = ui[L]["offers"]
        months = ui[L]["datepicker"]["months"]
        def date(iso: str) -> str:
            y, m, d = (int(x) for x in iso.split("-"))
            return f"{d} {months[m - 1]} {y}" if L == "ar" else f"{d} {months[m - 1]} {y}"
        items = []
        for o in offers:
            lines = [f'<h3 style="font-size:17px;font-weight:700;color:var(--ink);margin:0 0 6px">{escape(o["title_" + L])}</h3>',
                     f'<p style="margin:0">{escape(o["description_" + L])}</p>']
            if o.get("dining_price") is not None:
                lines.append(f'<p style="margin:6px 0 0;font-weight:700;color:var(--ink)">{escape(t["dining_price"].replace("{price}", sar_text(float(o["dining_price"]), L)))}</p>')
            if o.get("valid_to"):
                lines.append(f'<p style="margin:6px 0 0">{escape(t["valid_until"].replace("{date}", date(o["valid_to"])))}</p>')
            if o.get("terms_" + L):
                lines.append(f'<details style="margin-top:6px"><summary style="cursor:pointer;font-weight:600">{escape(t["terms"])}</summary><p style="margin:6px 0 0;white-space:pre-line">{escape(o["terms_" + L])}</p></details>')
            items.append(f'<li data-offer="{escape(o["slug"])}" data-offer-category="dining" data-offer-placement="menu" style="border:1px solid var(--line);border-radius:12px;padding:18px 20px;text-align:start">{"".join(lines)}</li>')
        block = (f'<section class="site-offers" aria-labelledby="site-offers-h" style="padding:40px 24px;background:var(--cherry);color:var(--ink-dim);font-size:14px;line-height:1.8">'
                 f'<div style="max-width:720px;margin:0 auto"><h2 id="site-offers-h" style="font-size:20px;font-weight:700;color:var(--ink);margin:0 0 16px;text-align:center">{escape(t["dining_heading"])}</h2>'
                 f'<ul style="list-style:none;margin:0;padding:0;display:grid;gap:14px">{"".join(items)}</ul></div></section>')
        html = page.read_text(encoding="utf-8")
        marker = '<footer class="site">'
        if html.count(marker) != 1:
            fail(f"{rel}: the café footer marker is missing — cannot place the menu offers")
        page.write_text(html.replace(marker, block + marker), encoding="utf-8")
    print(f"✓ /menu/: {len(offers)} restaurant offer(s)")


def run(cmd: list[str]) -> None:
    exe = shutil.which(cmd[0])
    if not exe:
        fail(f"{cmd[0]} not found on PATH — install Node.js LTS")
    print(f"$ {' '.join(cmd)}")
    res = subprocess.run([exe, *cmd[1:]], cwd=ROOT)
    if res.returncode != 0:
        fail(f"{cmd[0]} exited with {res.returncode}")


def build_commit() -> str:
    """The commit this build is made from: GITHUB_SHA in CI, else git's HEAD, else "unknown" (an exported snapshot — the
    check suite — has no .git). Also every page's <meta name="armada-build"> (11 Nov 2026 — the live checks confirm that
    a page they received is this site's, scripts/live-guard.mjs)."""
    commit = os.environ.get("GITHUB_SHA", "")
    if not commit:
        try:
            commit = subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
        except Exception:
            commit = "unknown"
    return commit


def write_version() -> None:
    """dist/version.json (5 Nov 2026 — the deploy watchdog, .github/workflows/deploy-watchdog.yml, compares it with main's
    HEAD): the commit this site was built from, when, by which run and event, and the snapshot of the dashboard's published
    photos it carries (media-build's manifest_at). Served at /version.json; nothing personal."""
    from datetime import datetime, timezone
    commit = build_commit()
    media_at = None
    report = ROOT / ".media-build" / "report.json"
    if report.is_file():
        try:
            media_at = json.loads(report.read_text(encoding="utf-8")).get("manifest_at")
        except Exception:
            media_at = None
    out = {
        "commit": commit,
        "built_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "run_id": os.environ.get("GITHUB_RUN_ID") or None,
        "event": os.environ.get("GITHUB_EVENT_NAME") or "local",
        "media_manifest_at": media_at,
    }
    (DIST / "version.json").write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8")


def main() -> int:
    content = {name: load_json(name) for name in REQUIRED_FILES}
    if (CONTENT / "partners.json").is_file():
        content["partners.json"] = load_json("partners.json")
    run(["node", "scripts/content-build.mjs"])
    apply_published_texts(content)
    problems = validate(content)
    if problems:
        print("content/ validation failed:")
        for p in problems:
            print(f"  - {p}")
        return 1
    print(f"✓ content/ validated ({len(REQUIRED_FILES)} files)")

    fees = resolve_fees(content)
    generate_function_content(content, fees)
    if "--content-only" in sys.argv[1:]:
        return 0
    availability = resolve_rooms(content)

    if DIST.exists():
        shutil.rmtree(DIST)
    sync_images()
    run(["node", "scripts/media-build.mjs"])
    run(["node", "scripts/offers-build.mjs"])
    run(["node", "scripts/blog-build.mjs"])
    run(["node", "scripts/faq-build.mjs"])
    run(["node", "scripts/reviews-build.mjs"])
    run(["node", "scripts/partner-logos-build.mjs"])
    sync_media()
    run(["node", "scripts/lqip.mjs"])
    run(["node", "scripts/og.mjs"])
    run(["node", "scripts/favicons.mjs"])
    run(["node", "scripts/flags.mjs"])
    run(["node", "scripts/email-logo.mjs"])
    os.environ["ROOM_AVAILABILITY"] = json.dumps(availability["rooms"])
    os.environ["ROOM_HOME"] = json.dumps(availability["home"])
    # every page names the commit it was built from (<meta name="armada-build">, 11 Nov 2026)
    os.environ["ARMADA_BUILD"] = build_commit()
    run(["npx", "astro", "build"])
    # the menu's dining offers are written into dist/menu/ first, so the typesetting pass covers them too (7 Nov 2026)
    menu_offers(content)
    # every number and its unit joined by a no-break space in the built pages (6 Nov 2026 — scripts/typeset.mjs)
    run(["node", "scripts/typeset.mjs"])
    (DIST / "_availability.json").write_text(json.dumps(availability, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    write_room_covers()
    write_version()
    # /sitemap.xml (11 Nov 2026, SEO audit): @astrojs/sitemap writes sitemap-index.xml + sitemap-0.xml only, and crawlers
    # and tools that ask for the conventional /sitemap.xml got the 404 page — the same index, byte for byte (qa.py checks)
    shutil.copyfile(DIST / "sitemap-index.xml", DIST / "sitemap.xml")

    pages = sorted(p.relative_to(DIST).as_posix() for p in DIST.rglob("*.html"))
    print(f"\n✓ {len(pages)} HTML files in dist/:")
    for p in pages:
        print(f"  /{p}")
    env_endpoint = os.environ.get("PUBLIC_BOOKING_ENDPOINT", "")
    if not env_endpoint:
        print("\nNOTE: PUBLIC_BOOKING_ENDPOINT is not set — the booking form falls back to WhatsApp (no email).")
    print("\nNext: python qa.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
