// «الوجبات والخطط» in Settings (admin/src/components/MealPlans.tsx): its server refusals as short Arabic lines.
/** The server's refusals in this card, each as one short Arabic line (Ahmed, 7 Dec 2026): the raw code (api.fail keeps it
 *  in err.raw) read in the action's context; anything else keeps the shared mapping (errors.ts → arabicError). */
export type MealAction = 'price' | 'delete' | 'tiers' | 'plan';
export const MEAL_ERRORS: Record<string, Partial<Record<MealAction, string>> & { any?: string }> = {
  meal_price_past: {
    price: 'لا يمكن تغيير سعر سارٍ أو بدء سعر بتاريخ مضى. اختر تاريخ بدء لاحقًا.',
    delete: 'لا يمكن حذف سعر سارٍ أو سابق. أضف سعرًا جديدًا بتاريخ لاحق بدلًا منه.',
  },
  meal_price_key: { any: 'لا يتغير فرع السعر أو وجبته أو تاريخ بدئه. احذفه وأضف سعرًا جديدًا.' },
  price: { any: 'السعر من 0 إلى 9999.99 ريال، بخانتين عشريتين على الأكثر.' },
  meal: { any: 'اختر وجبة: الإفطار أو الغداء أو العشاء.' },
  not_found: { delete: 'هذا السعر لم يعد موجودًا. حدّث الصفحة.', plan: 'هذه الخطة لم تعد موجودة. حدّث الصفحة.' },
  names: { any: 'اكتب اسم الخطة بالعربية وبالإنجليزية، من 2 إلى 40 حرفًا لكل اسم، وأي أرقام فيه تكون بالأرقام الإنجليزية مثل 123.' },
  discount: { any: 'الخصم نسبة أكبر من 0 وأقل من 100، أو اتركه فارغًا.' },
  sort: { any: 'الترتيب رقم من 0 إلى 99.' },
  branches: { any: 'حدّد لكل فرع هل تعمل الخطة فيه.' },
  room_only_always: { any: '«الغرفة فقط» تبقى متاحة في كل الفروع ولا تُوقف.' },
  meal_plan_fixed: { any: 'وجبات الخطة ثابتة ولا تتغير.' },
  'settings.meal_child_tiers': { any: 'الشرائح بأعمار تصاعدية من 0 إلى 17، ونسبة كل شريحة من 0 إلى 100.' },
};
export function mealError(e: unknown, action: MealAction): string {
  const err = e as Error & { raw?: string };
  const raw = String(err?.raw ?? '').trim();
  const key = Object.keys(MEAL_ERRORS).find((k) => raw === k || raw.startsWith(`${k}:`));
  const hit = key ? MEAL_ERRORS[key][action] ?? MEAL_ERRORS[key].any : undefined;
  return hit ?? err?.message ?? 'تعذّر الحفظ.';
}
