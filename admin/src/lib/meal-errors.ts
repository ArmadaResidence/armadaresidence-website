// «الوجبات والخطط» in Settings (admin/src/components/MealPlans.tsx): its server refusals as short Arabic lines.
/** The server's refusals in this card, each as one short Arabic line (Ahmed, 7 Dec 2026): the raw code (api.fail keeps it
 *  in err.raw) read in the action's context; anything else keeps the shared mapping (errors.ts → arabicError). */
export type MealAction = 'price' | 'delete' | 'tiers' | 'plan' | 'meal' | 'period' | 'event' | 'serve' | 'undo';
export const MEAL_ERRORS: Record<string, Partial<Record<MealAction, string>> & { any?: string }> = {
  meal_price_past: {
    price: 'لا يمكن تغيير سعر سارٍ أو بدء سعر بتاريخ مضى. اختر تاريخ بدء لاحقًا.',
    delete: 'لا يمكن حذف سعر سارٍ أو سابق. أضف سعرًا جديدًا بتاريخ لاحق بدلًا منه.',
  },
  meal_price_key: { any: 'لا يتغير فرع السعر أو وجبته أو تاريخ بدئه. احذفه وأضف سعرًا جديدًا.' },
  price: { any: 'السعر من 0 إلى 9999.99 ريال، بخانتين عشريتين على الأكثر.' },
  meal: { any: 'اختر وجبة من قائمة الوجبات.' },
  not_found: { delete: 'هذا السعر لم يعد موجودًا. حدّث الصفحة.', plan: 'هذه الخطة لم تعد موجودة. حدّث الصفحة.', meal: 'هذه الوجبة لم تعد موجودة. حدّث الصفحة.', period: 'هذه الفترة لم تعد موجودة. حدّث الصفحة.', event: 'هذه المناسبة لم تعد موجودة. حدّث الصفحة.' },
  names: { event: 'اكتب اسم المناسبة بالعربية وبالإنجليزية، من 2 إلى 60 حرفًا لكل اسم، والاسم الإنجليزي بحروف إنجليزية.', meal: 'اكتب اسم الوجبة بالعربية وبالإنجليزية، من 2 إلى 40 حرفًا لكل اسم، والاسم الإنجليزي بحروف إنجليزية.', any: 'اكتب اسم الخطة بالعربية وبالإنجليزية، من 2 إلى 40 حرفًا لكل اسم، وأي أرقام فيه تكون بالأرقام الإنجليزية مثل 123.' },
  discount: { any: 'الخصم نسبة أكبر من 0 وأقل من 100، أو اتركه فارغًا.' },
  sort: { any: 'الترتيب رقم من 0 إلى 99.' },
  branches: { any: 'حدّد لكل فرع هل تعمل الخطة فيه.' },
  room_only_always: { any: '«الغرفة فقط» تبقى متاحة في كل الفروع ولا تُوقف.' },
  meal_plan_fixed: { any: 'وجبات الخطة ثابتة ولا تتغير.' },
  // 13 Dec 2026 — new meals and plans, the periods (staff wording of the seasonal-meals session)
  meal_fixed: { any: 'رمز الوجبة ثابت ولا يتغير.' },
  meal_builtin: { any: 'الإفطار والغداء والعشاء ثابتة ولا تُحذف، ويمكن إخفاء غيرها.' },
  meal_in_plan: { any: 'هذه الوجبة ضمن خطة. احذفها من الخطة أولًا، أو أخفِ الوجبة.' },
  meal_booked: { any: 'هذه الوجبة في حجز سابق، فلا تُحذف. يمكنك إخفاؤها.' },
  meal_priced: { any: 'لهذه الوجبة سعر سارٍ أو سابق، فلا تُحذف. يمكنك إخفاؤها.' },
  meal_plan_builtin: { any: 'الخطط الست الأساسية لا تُحذف، ويمكن إيقافها في الفروع.' },
  meal_plan_booked: { any: 'هذه الخطة في حجز سابق، فلا تُحذف ولا تتغير وجباتها. يمكنك إخفاؤها.' },
  plan_meals: { any: 'اختر وجبة واحدة على الأقل من قائمة الوجبات الظاهرة.' },
  plan_name_taken: { any: 'يوجد خطة بهذا الاسم. اختر اسمًا آخر.' },
  period_past: { any: 'تبدأ الفترة اليوم أو بعده.' },
  period_current: { any: 'الفترة سارية الآن: يتغير تاريخ نهايتها فقط.' },
  period_end_past: { any: 'لا تنتهي الفترة قبل اليوم.' },
  period_ended: { any: 'الفترة منتهية، وتبقى في السجل كما هي.' },
  period_started: { any: 'الفترة بدأت، فلا تُحذف. غيّر تاريخ نهايتها بدلًا من ذلك.' },
  period_targets: { any: 'اختر فرعًا واحدًا وخطة واحدة على الأقل.' },
  dates: { event: 'اختر ليلة المناسبة.', any: 'تاريخ النهاية في يوم البداية أو بعده، ولمدة سنتين على الأكثر.' },
  weekdays: { any: 'اختر يومًا واحدًا على الأقل من أيام الأسبوع.' },
  note: { any: 'الملاحظة 300 حرف على الأكثر.' },
  // 13 Dec 2026 (session 2) — «وجبات المناسبات» and «يُقدَّم في» (staff wording)
  meal_event_booked: { any: 'على هذه المناسبة حجوزات، فلا يتغير تاريخها أو سعرها أو خيار العشاء، ولا تُحذف. يمكنك إيقافها في الفرع.' },
  meal_event_seats: { any: 'عدد المقاعد أقل من المحجوز فعلًا. اختر عددًا يساوي المحجوز أو أكثر.' },
  meal_event_seats_limit: { any: 'عدد المقاعد رقم صحيح من 1 إلى 5000.' },
  meal_event_price: { any: 'سعر البالغ أكبر من 0 وحتى 100000 ريال، بخانتين عشريتين على الأكثر.' },
  meal_event_cutoff: { any: 'آخر موعد للحجز مطلوب، ويكون قبل صباح اليوم التالي لليلة المناسبة.' },
  meal_event_tiers: { any: 'شرائح الأطفال بأعمار تصاعدية من 0 إلى 17، ونسبة كل شريحة من 0 إلى 100، أو اتركها لتُستخدم شرائح الإعدادات.' },
  meal_event_branches: { any: 'أضف فرعًا واحدًا على الأقل بسعره وعدد مقاعده وآخر موعد للحجز.' },
  meal_event_ended: { any: 'انتهت المناسبة، وتبقى في السجل كما هي.' },
  meal_event_past: { any: 'ليلة المناسبة اليوم أو بعده.' },
  meal_event_fixed: { any: 'فرع المناسبة ثابت. احذف الفرع وأضفه من جديد إن لم تكن عليه حجوزات.' },
  description: { any: 'الوصف سطر واحد من 2 إلى 140 حرفًا، أو اتركه فارغًا.' },
  serve_day: { any: 'اختر «صباح اليوم التالي لليلة» أو «نفس يوم الليلة».' },
  conflict: { undo: 'تغيّر هذا البند بعد الحفظ، فلم يُتراجع عنه. حدّث الصفحة وراجعه.' },
  'settings.meal_child_tiers': { any: 'الشرائح بأعمار تصاعدية من 0 إلى 17، ونسبة كل شريحة من 0 إلى 100.' },
};
export function mealError(e: unknown, action: MealAction): string {
  const err = e as Error & { raw?: string };
  const raw = String(err?.raw ?? '').trim();
  const key = Object.keys(MEAL_ERRORS).find((k) => raw === k || raw.startsWith(`${k}:`));
  const hit = key ? MEAL_ERRORS[key][action] ?? MEAL_ERRORS[key].any : undefined;
  return hit ?? err?.message ?? 'تعذّر الحفظ.';
}
