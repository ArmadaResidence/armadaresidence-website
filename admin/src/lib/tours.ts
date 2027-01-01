// The dashboard's guided tour (Ahmed, 4 Nov 2026 — DECISIONS.md 2026-11-04 «Guided tour»). Arabic only. Each step
// points at existing controls marked with `data-tour` tokens (`[data-tour~="…"]`); a step lists fallbacks (the first
// whose element is on screen wins) and every match of that selector is spotlit together (one rectangle around them).
// A step the user cannot see — no permission, or not on screen — is left out before the tour starts, so «2 من 5»
// counts only the steps shown. A step may `open` something first (the first booking request, enquiry or guest): the
// tour clicks it, waits for the target and closes what it opened when it ends. Texts are Ahmed's (4 Nov 2026); where a
// control works differently the text follows the control (DECISIONS.md lists each change).
import type { Me } from './api';
import { canEdit } from './api';

export const t = (token: string) => `[data-tour~="${token}"]`;

export interface TourStep {
  /** CSS selectors in order of preference; the first with an element on screen wins (all its matches are spotlit) */
  target: string[];
  title: string;
  text: string;
  /** a permission the step needs beyond seeing its target */
  needs?: (me: Me | null) => boolean;
  /** clicked first when the target is not on screen (opens a drawer); the step counts only if this is on screen */
  open?: string;
}
export interface Tour {
  id: string;
  /** the welcome tour starts by itself and offers «لا تعرض الجولة مرة أخرى»; page tours run only from «؟» */
  welcome?: boolean;
  steps: TourStep[];
}

export const WELCOME: Tour = {
  id: 'welcome',
  welcome: true,
  steps: [
    // on phones the sidebar lives in the drawer: the menu button stands in for it
    { target: [t('sidebar'), t('nav-open')], title: 'القائمة', text: 'من هنا تنتقل بين أقسام اللوحة. تظهر لك فقط الأقسام المسموح لك بها.' },
    { target: [t('overview-cards')], title: 'ملخص اليوم', text: 'الوصول والمغادرة والطلبات المنتظرة. اضغط أي بطاقة لتفتح قائمتها مباشرة.' },
    { target: [t('overview-alerts')], title: 'التنبيهات', text: 'كل ما يحتاج تصرّفًا اليوم في مكان واحد. ابدأ يومك من هنا.' },
    { target: [t('nav-bookings'), t('nav-open')], title: 'الحجوزات', text: 'كل حجز أو طلب يصل من الموقع يظهر هنا فورًا. فعّل إشعار المتصفح من قائمة حسابك حتى لا يفوتك شيء.' },
    { target: [t('help')], title: 'المساعدة', text: 'من هذا الزر تعيد الجولة أو تفتح شرح الصفحة التي أنت فيها، في أي وقت.' },
  ],
};

const editBookings = (me: Me | null) => canEdit(me, 'bookings');
const editRooms = (me: Me | null) => canEdit(me, 'rooms');
export const PAGE_TOURS: Record<string, Tour> = {
  '/bookings': {
    id: 'bookings',
    steps: [
      { target: [t('booking-filters')], title: 'الفلاتر', text: 'اعرض الحجوزات حسب الحالة والفرع والتاريخ.' },
      { target: [t('booking-row')], title: 'تفاصيل الحجز', text: 'اضغط أي حجز لتفتح تفاصيله: الضيف والليالي والسعر والملاحظات الداخلية.' },
      // the confirm button lives in a request's details: the tour opens the first request in the list
      { target: [t('booking-confirm')], open: t('booking-request-row'), needs: editBookings, title: 'التأكيد', text: 'التأكيد يخصم من المخزون ويرسل التأكيد للضيف بالبريد وواتساب، ولا يمكن التراجع عنه.' },
      { target: [t('booking-confirm')], open: t('booking-request-row'), needs: editBookings, title: 'بعد كل حجز مؤكد', text: 'أغلق الغرفة نفسها على Booking.com والمنصات الأخرى فورًا، حتى لا تُباع مرتين.' },
      // 6 Dec 2026 (DECISIONS.md 2026-12-06): «إلغاء الحجز» for holders of «إلغاء الحجوزات», «طلب إلغاء» for everyone else
      { target: [t('booking-cancel')], open: t('booking-request-row'), needs: editBookings, title: 'الإلغاء أو طلب الإلغاء', text: 'إذا كانت لديك صلاحية «إلغاء الحجوزات» يظهر لك «إلغاء الحجز». وإلا يظهر «طلب إلغاء»: اختر السبب واكتب ملاحظة، فيبقى الحجز كما هو حتى يوافق عليه من يملك الصلاحية. قبل أي إلغاء بسبب عدم التوفر، حدّث المخزون أولًا.' },
      { target: [t('cancel-requests')], needs: editBookings, title: 'طلبات الإلغاء', text: 'هنا طلبات الإلغاء المعلّقة ونتائج طلباتك. من يملك «إلغاء الحجوزات» يوافق أو يرفض، والرفض يحتاج سببًا.' },
      // 10 Nov 2026: «حذف نهائي» — the system admin only, in the details of a booking cancelled as «حجز تجريبي»
      { target: [t('booking-delete-test')], open: t('booking-test-row'), needs: (me) => me?.role === 'admin', title: 'حذف حجز تجريبي', text: 'يظهر «حذف نهائي» لك وحدك، وعلى الحجوزات الملغاة بسبب «حجز تجريبي» فقط. اكتب رقم الحجز للتأكيد، فيختفي من كل القوائم والتقارير، ويمكنك استرجاعه من «السجل».' },
    ],
  },
  // 10 Nov 2026: room types managed from «الغرف» (DECISIONS.md 2026-11-10 «Room types from the dashboard»)
  '/rooms': {
    id: 'rooms',
    steps: [
      { target: [t('room-row')], title: 'أنواع الغرف', text: 'كل نوع غرفة في الفرع: اسمه وسعته وسعره الأساسي وعدد وحداته الفعلي ورابط صفحته على الموقع.' },
      { target: [t('room-add')], needs: editRooms, title: 'إضافة نوع غرفة', text: 'أضف نوعًا جديدًا بالاسمين والمساحة والسرير والسعة والسعر والوحدات والمزايا والوصفين. يبدأ مخفيًا من الموقع حتى تُظهره.' },
      { target: [t('room-edit')], title: 'تعديل', text: 'عدّل أي بيانات للنوع، والاسم أيضًا. رابط الصفحة لا يتغير بتغيير الاسم، والحجوزات القديمة تحتفظ بالاسم الذي حُجزت به.' },
      { target: [t('room-units')], title: 'عدد الوحدات', text: 'إجمالي الفرع على الموقع هو مجموع الوحدات الفعلية للأنواع الظاهرة. المخزون المفتوح على الموقع لا يزيد أبدًا عن العدد الفعلي.' },
      { target: [t('room-visibility')], needs: editRooms, title: 'إظهار وإخفاء', text: 'لا يظهر النوع على الموقع إلا مكتملًا: الاسمان والوصفان والسعر الأساسي وعدد الوحدات وصورة غلاف منشورة في «الصور». ستظهر لك قائمة بما ينقص.' },
      { target: [t('room-order')], needs: editRooms, title: 'الترتيب', text: 'رتّب الأنواع داخل الفرع؛ الموقع ونموذج الحجز يعرضانها بهذا الترتيب.' },
      { target: [t('room-delete')], needs: editRooms, title: 'الحذف', text: 'يُحذف النوع الذي لم يُحجز أبدًا فقط. النوع الذي له حجز يُخفى ولا يُحذف. وكل تغيير هنا يمكن التراجع عنه من «تراجع» أو من «السجل».' },
    ],
  },
  '/inventory': {
    id: 'inventory',
    steps: [
      { target: [t('cal-cell')], title: 'الخانة', text: 'الرقم الأول هو المتبقي للبيع على الموقع، والثاني هو المحجوز.' },
      { target: [t('row-open-close')], title: 'فتح وإغلاق', text: 'الليلة المغلقة لا تُباع على الموقع، ويبقى عددها محفوظًا حتى تفتحها.' },
      // the button reads «تعديل جماعي» (the brief's «تعديل لفترة» named it differently)
      { target: [t('cal-bulk')], title: 'تعديل جماعي', text: 'غيّر المتبقي أو افتح وأغلق عدة ليالٍ وأنواع غرف مرة واحدة.' },
      { target: [t('cal-grid')], title: 'إذا بِعت خارج الموقع', text: 'عند أي حجز من Booking.com أو من الفندق، خفّض المتبقي هنا فورًا حتى لا يبيعه الموقع مرة ثانية.' },
    ],
  },
  '/rates': {
    id: 'rates',
    steps: [
      { target: [t('base-rate')], title: 'السعر الأساسي', text: 'مرجع داخلي لا يظهر على الموقع: تُقارن به الأسعار للتنبيه، ويُستخدم لأي ليلة ليس لها سعر خاص. «يبدأ من» على الموقع يُحسب تلقائيًا.' },
      { target: [t('cal-bulk')], title: 'سعر لفترة', text: 'حدّد سعرًا لأيام بعينها، مثل الويكند أو موسم، لنوع غرفة أو أكثر.' },
      // the warning appears wherever a price is entered (a night of the grid or «سعر لفترة»): only for those who can edit
      { target: [t('cal-grid')], needs: (me) => canEdit(me, 'rates'), title: 'تنبيه السعر', text: 'إذا كان السعر بعيدًا عن المعتاد ستظهر لك رسالة للتأكد قبل الحفظ.' },
    ],
  },
  // «العروض» (18 Nov 2026): the packages offer type and «يظهر في المناسبات» — the steps open a new offer's form
  '/offers': {
    id: 'offers',
    steps: [
      { target: [t('offer-add')], needs: (me) => canEdit(me, 'offers'), title: 'إضافة عرض', text: 'أضف عرضًا في التبويب الذي أنت فيه: الأفراد أو الشركات أو المطعم والمقهى. يبقى مسودة لا تظهر على الموقع حتى «نشر».' },
      { target: [t('offer-type')], open: t('offer-add'), needs: (me) => canEdit(me, 'offers'), title: 'باقات بسعر خاص', text: 'نوع للأفراد لا يغيّر سعر الغرفة ولا الحجز: حتى أربع باقات، لكل باقة اسمها وسعرها و«بدلًا من» اختياريًا ومحتوياتها سطرًا سطرًا، ثم ملاحظة عامة وزر «راسلنا على واتساب» لفروع العرض فقط. الصورة اختيارية لهذا النوع وحده.' },
      { target: [t('offer-celebrations')], open: t('offer-add'), needs: (me) => canEdit(me, 'offers'), title: 'يظهر في المناسبات', text: 'شغّله ليظهر العرض في صفحة «المناسبات» على الموقع، في أي تبويب. تظهر الصفحة ورابطها في القائمة ما دام فيها عرض منشور.' },
    ],
  },
  '/partners': {
    id: 'partners',
    steps: [
      { target: [`${t('partner-status')}, label[for="pf-status"]`], title: 'حالة الطلب', text: 'تابع كل طلب من «جديد» حتى «مؤكد» أو «لم يتم».' },
      // logging a contact and attaching a file need edit; both live in an enquiry's details
      { target: [t('partner-contact')], open: t('partner-row'), needs: (me) => canEdit(me, 'partners'), title: 'أول تواصل', text: 'التواصل من أزرار واتساب أو البريد أو الاتصال داخل الطلب يسجّل وقت أول تواصل تلقائيًا.' },
      { target: [t('partner-quote')], open: t('partner-row'), needs: (me) => canEdit(me, 'partners'), title: 'عرض السعر', text: 'أرفق ملف عرض السعر PDF داخل الطلب ليبقى مع سجله.' },
    ],
  },
  '/guests': {
    id: 'guests',
    steps: [
      // the search also matches the email
      { target: [`${t('guest-search')}, label[for="gf-q"]`], title: 'البحث', text: 'ابحث عن أي ضيف بالاسم أو الجوال أو البريد.' },
      { target: [t('guest-row')], title: 'ملف الضيف', text: 'إقاماته وإنفاقه وموافقته على العروض في مكان واحد.' },
      // the in-person consent is recorded from the guest's profile (here) as well as from a booking's details
      { target: [t('guest-consent')], open: t('guest-row'), needs: (me) => canEdit(me, 'guests'), title: 'الموافقة الحضورية', text: 'إذا وافق الضيف أمامك على تلقي العروض، سجّلها من ملفه هنا أو من تفاصيل الحجز.' },
    ],
  },
  // 13 Nov 2026: «إعدادات المساعد» of «مركز الضيوف» (Guest Hub H1; H2 the same day: «تخزين المحادثات» may be on, «استقبال واتساب»)
  // «المحادثات» (Guest Hub H3, 13 Nov 2026): desktop-first; the shortcuts named in the last step
  '/inbox': {
    id: 'inbox',
    steps: [
      { target: [t('inbox-tabs')], title: 'التبويبات', text: '«بانتظار موظف» أولًا: محادثات ينتظر فيها الضيف ردًا من الفريق. «متابعة» طلبات حجز كتبها الضيف ولم يكملها، بلا تنبيه. «لم يُرد عليها» محادثات أُغلقت نافذة الرد فيها قبل أن يجيب أحد. «مع المساعد» ما يتولاه المساعد، و«مسودات للموافقة» ردوده التي تنتظر ضغطة منك. «الكل» للمفتوحة و«مغلقة» للمنتهية.' },
      // S2 (26 Nov 2026): «التعليقات»
      { target: [t('inbox-comments')], title: 'التعليقات', text: 'تعليقات انستجرام وفيسبوك العامة: ردنا العلني والرسالة الخاصة وحالة كل تعليق. «تعليقات تحتاج مراجعة» للمزعجة والمسيئة، ولا يُخفى شيء أو يُحذف تلقائيًا.' },
      { target: [t('comments-actions')], needs: (me) => canEdit(me, 'inbox'), title: 'الرد على تعليق', text: '«رد علني» يظهر للجميع بلا أرقام أو أسعار، و«رسالة خاصة» مرة واحدة خلال 7 أيام من التعليق وتفتح محادثة خاصة إذا رد المعلّق. «تمت المراجعة» للتعليق الذي راجعته.' },
      { target: [t('inbox-filters')], title: 'البحث والتصفية', text: 'ابحث بالاسم أو رقم الجوال أو رقم الحجز AR-، وصفِّ بالوحدة والحالة والمسؤول واللغة.' },
      { target: [t('inbox-list')], title: 'القائمة', text: 'لكل محادثة: الاسم والوحدة والحالة والمسؤول، ومؤقت الانتظار — أخضر ثم كهرماني ثم أحمر كلما طال الانتظار.' },
      { target: [t('inbox-thread')], title: 'المحادثة', text: 'رسائل الضيف وردود الفريق، والقوالب التي وصلته من الحجوزات وإياب (موسومة «قالب»)، والملاحظات الداخلية والأحداث.' },
      { target: [t('inbox-actions')], needs: (me) => canEdit(me, 'inbox'), title: 'الإجراءات', text: '«تولّي المحادثة» لتصبح مسؤولها، «تحويل» إلى وحدة أخرى مع ملاحظة، «ملاحظة» لا تصل للضيف، «إغلاق المحادثة»، و«رقم داخلي» لرقم زميل، و«حظر الرقم» عند الإزعاج. والمحادثة المغلقة بالخطأ تعود بزر «إعادة فتح المحادثة».' },
      { target: [t('inbox-draft')], needs: (me) => canEdit(me, 'inbox'), title: 'مسودة المساعد', text: 'رد كتبه المساعد ولم يُرسل بعد: «إرسال» كما هو، أو «تعديل ثم إرسال»، أو «رفض» مع السبب فتصبح المحادثة معك. ويظهر تحته مصدره من قاعدة المعرفة. ردود «تجربة» لا تصل للضيف أبدًا.' },
      { target: [t('inbox-suggestions')], needs: (me) => canEdit(me, 'inbox'), title: 'اقتراحات', text: 'ثلاثة ردود مقترحة من قاعدة المعرفة عند الطلب. اختر واحدًا وعدّله إن شئت؛ يُفحص قبل الإرسال.' },
      { target: [t('inbox-release')], needs: (me) => canEdit(me, 'inbox'), title: 'إعادة للمساعد', text: 'يعيد المحادثة إلى المساعد بعد أن ينتهي دورك فيها، فقط حين يعمل المساعد في الوحدة.' },
      { target: [t('inbox-composer')], needs: (me) => canEdit(me, 'inbox'), title: 'الرد', text: 'داخل نافذة الـ24 ساعة يُرسل ردك مباشرة. بعدها: «إرسال عند رد الضيف» يرسل قالبًا يدعوه إلى المتابعة، ثم يُرسل ردك وحده حين يكتب.' },
      { target: [t('inbox-panel')], title: 'الضيف', text: 'بياناته وحجوزاته وعضويته في إياب، والمسؤول عن المحادثة، والمحادثات السابقة.' },
      { target: [t('inbox-shortcuts'), t('inbox-tabs')], title: 'اختصارات لوحة المفاتيح', text: 'Alt + N المحادثة التالية المنتظرة · Alt + R كتابة رد · Alt + T تولّي المحادثة · Alt + C إغلاق المحادثة.' },
    ],
  },
  // «قاعدة المعرفة» (Guest Hub H4, 14 Nov 2026)
  '/knowledge': {
    id: 'knowledge',
    steps: [
      { target: [t('kn-tabs')], title: 'الأقسام', text: '«البطاقات» معلومات المساعد، و«لم أعرف الإجابة» أسئلة لم يجد لها جوابًا، و«الأسئلة الشائعة» كما يقرؤها من الموقع، و«تنتهي قريبًا» ما ينتهي من بطاقات وعروض.' },
      { target: [t('kn-cards')], title: 'البطاقات', text: 'لكل بطاقة وحداتها ومواضيعها ونصها بالعربية والإنجليزية ومصدرها وتاريخه. كل بطاقة منشورة تُقرأ على رقمي الفرعين، وبطاقات الرقم نفسه أولًا؛ قائمة المقهى وطلباته على رقم الشفا فقط إذا ذكر الضيف فرع طريق المطار.' },
      { target: [t('kn-add')], needs: (me) => canEdit(me, 'knowledge'), title: 'إضافة بطاقة', text: 'اكتب المعلومة من مصدرها، باللغتين، واختر موضوعها. لا تكتب سعر غرفة أو رسمًا: الأسعار من التقويم والرسوم من الإعدادات.' },
      { target: [t('kn-source')], title: 'ما تعلّمه المساعد', text: 'المصدر «تعلّمها المساعد»: ما علّمه أحمد أو مدير الاستقبال بـ «تعلّم:» على واتساب، وما تعلّمه من ردود الفريق. تعمل فورًا بلا «نشر»، ولكل منها من علّمها ومتى ورقمها في التقرير؛ «إيقاف» يُخرجها من الردود ولها «تراجع».' },
      { target: [t('kn-publish')], title: 'النشر', text: 'لا يقرأ المساعد أي بطاقة أو تعديل قبل «نشر». قبل النشر تمر أسئلة الاختبار المتأثرة على البطاقات الجديدة وتظهر تكلفتها أولًا؛ يتوقف النشر إن رسب سؤال كان ينجح. النشر لا يُتراجع عنه: عدّل ثم انشر من جديد. «أرشفة» تُخرج البطاقة من الردود فورًا.' },
      { target: ['[data-draft-card]'], title: 'مسودات من ردود الفريق', text: 'حين يرد موظف على سؤال لم يعرفه المساعد، يكتب النظام مسودة بطاقة من الرد بلا بيانات الضيف، والسعر إن ذُكر يظهر منفصلًا. «مراجعة ونشر» يفتحها لتراجعها؛ لا يُنشر شيء وحده.', open: '[data-tab="queue"]' },
    ],
  },
  // «الآن» (Guest Hub H8, 16 Nov 2026)
  '/now': {
    id: 'now',
    steps: [
      { target: [t('now-today')], title: 'اليوم', text: 'من ينتظر موظفًا الآن وأطول انتظار، وردود المساعد والتحويلات منذ منتصف الليل بتوقيت الرياض. إيراد المساعد يظهر لمن لديه صلاحية «الأرقام المالية» فقط.' },
      { target: [t('now-units')], title: 'المحادثات المفتوحة', text: 'لكل وحدة: ما مع المساعد (ومنها ما في الحجز)، وما ينتظر موظفًا، وما مع موظف. أعداد وأوقات فقط: لا أسماء ولا نصوص ولا أرقام هواتف.' },
      { target: [t('now-feed')], title: 'ما يحدث الآن', text: 'كل رسالة وتحويل وحجز يظهر هنا فور حدوثه، بالوقت والوحدة فقط، دون تحديث الصفحة.' },
      { target: [t('now-screen')], title: 'وضع الشاشة', text: 'ملء الشاشة بخط أكبر وبلا قوائم، مع الساعة بتوقيت الرياض — لشاشة الاستقبال. Esc أو «إنهاء وضع الشاشة» للخروج.' },
    ],
  },
  // «رادار الأسئلة» (Guest Hub H6, 14 Nov 2026)
  '/radar': {
    id: 'radar',
    steps: [
      { target: [t('radar-filters')], title: 'الفترة والتصفية', text: 'هذا الأسبوع (من الأحد) أو هذا الشهر أو فترة أخرى، ولكل وحدة أو قناة.' },
      { target: [t('radar-table')], title: 'المواضيع', text: 'كم سُئل كل موضوع، وكم أجاب المساعد، وكم حُوّل للفريق، وكم لم يجد جوابًا، ومقارنة بالفترة السابقة. «ارتفاع مفاجئ» يعني أن الموضوع قفز فجأة. «إنشاء بطاقة» يفتح بطاقة جديدة على الموضوع.' },
      { target: [t('radar-proposed')], title: 'مواضيع مقترحة', text: 'مواضيع جديدة تكررت؛ اقبلها موضوعًا، أو ادمجها في موضوع موجود، أو تجاهلها.' },
    ],
  },
  // «الفريق والتقارير» (Guest Hub H6c, 15 Nov 2026)
  '/hub-team': {
    id: 'hub-team',
    steps: [
      { target: [t('team-tabs')], title: 'الأقسام', text: '«فريق الاستقبال» من يصله تنبيه واتساب عند تحويل محادثة إلى الفريق، و«التقارير» التقرير اليومي على واتساب.' },
      { target: [t('team-on-shift')], title: 'في الوردية الآن', text: 'من يصله التنبيه لو حُوّلت محادثة الآن. إن لم يكن أحد في ورديته يذهب التنبيه إلى مدير الاستقبال، وإن لم يُضف أحد فبالبريد فقط.' },
      { target: [t('team-add')], title: 'إضافة موظف', text: 'حتى خمسة موظفين لكل فرع: الاسم ورقم واتساب والدور وأيام العمل وساعاتها (يصح أن تمتد الوردية إلى صباح اليوم التالي). لا يُضاف رقم قبل موافقة صاحبه على التنبيهات.' },
      { target: [t('team-slots')], title: 'الموظفون', text: '«يُعامَل كضيف للتجربة» يجعل رسائل الرقم تمر بمسار الضيوف للتجربة؛ وإلا فرقم الموظف لا يُعامَل كضيف أبدًا، ويرد عليه المساعد كزميل.' },
      { target: [t('team-settings')], title: 'العودة والتصعيد', text: 'بعد رد موظف يصمت المساعد، ويعود حين يكتب الضيف ولم يكتب أحد من الفريق خلال «عودة المساعد». ومحادثة لم تُفتح خلال «التصعيد» يصل تنبيهها إلى مدير الاستقبال أيضًا.' },
      { target: [t('team-standby')], title: 'وضع الاستعداد', text: 'حين تفعّله يمهل المساعد الفريق «مدة الانتظار» قبل أن يرد على أول رسالة وعلى رسالة الضيف بعد رد موظف، ما دام في الوردية موظف. الرسالة تبقى غير مقروءة على جوال الفرع؛ إن رد موظف يتوقف المساعد، وإلا يرد على كل ما وصل في رسالة واحدة. في «المحادثات» يظهر «المساعد يرد بعد» مع العد التنازلي.' },
      { target: [t('team-learning')], title: 'التعلّم', text: 'يتعلّم المساعد وحده من ردود الفريق، ويتعلّم بـ «تعلّم:» منك ومن مدير الاستقبال. المعلومات الجديدة مرقّمة في التقرير، و«امسح 2» ردًا عليه يحذف المعلومة رقم 2. تشغيل وإيقاف التعلّم لمدير النظام.', open: '[data-tab="reports"]' },
      { target: [t('team-report-view')], title: 'التقرير اليومي', text: 'أرقام كل يوم كما وصلت على واتساب، مع تفصيل التنبيهات: كم أُرسل ووصل وقُرئ وفُتح، وكم صُعّد.', open: '[data-tab="reports"]' },
      { target: [t('team-recipients')], title: 'مستلمو التقرير', text: 'حتى ثلاثة أرقام، ووقت الإرسال، لمدير النظام وحده.', open: '[data-tab="reports"]' },
      { target: [t('team-report-test')], title: 'إرسال تجربة لي', text: 'يُرسل تقرير اليوم حتى الآن إلى رقمك إن كان في القائمة، وإلا إلى أول مستلم.', open: '[data-tab="reports"]' },
      { target: [t('team-departures')], title: 'قائمة المغادرين', text: 'لكل فرع مفتاحان: «رسالة الخروج أو التمديد» و«طلبات التقييم من قائمة المغادرين». يشغّلهما مدير النظام وحده، وما داما متوقفين تعرض القائمة ما كان سيُرسل دون إرسال.', open: '[data-tab="departures"]' },
    ],
  },
  // «قائمة المغادرين» (Guest Hub H9, 16 Nov 2026)
  '/departures': {
    id: 'departures',
    steps: [
      { target: [t('dep-date')], title: 'الفرع وتاريخ المغادرة', text: 'اختر الفرع، وأكّد تاريخ المغادرة من التقويم (اليوم افتراضيًا). لا يُقرأ التاريخ المطبوع في ملف نزيل أبدًا.' },
      { target: [t('dep-upload')], needs: (me) => canEdit(me, 'departures'), title: 'رفع ملف نزيل', text: 'كل صباح قبل 7:00: اضغط «رفع ملف نزيل» أو اسحب الملف إلى المربع — ملف المغادرة من نزيل: لوحة المعلومات ← الحجوزات ← تبويب «المغادرة» ← «اليوم» ← أيقونة الطباعة ← التنزيل ← Excel Worksheet، ملف لكل فرع. يُقرأ في المتصفح ولا يُحفظ الملف؛ تظهر المعاينة بمن سيُحفظ ومن لن يُحفظ ولماذا، ثم «حفظ القائمة». إن لم تُرفع القائمة نذكّر المناوبين 7:00 و8:00 ومدير الاستقبال 8:30.' },
      { target: [t('dep-switches')], title: 'تجربة بدون إرسال', text: 'ما دام مفتاحا الفرع متوقفين لا يُرسل شيء، وتعرض الصفحة ما كان سيُرسل ومتى. يشغّلهما مدير النظام من «الفريق والتقارير».' },
      { target: [t('dep-table')], title: 'الضيوف', text: 'لكل ضيف: رسالة الخروج (9:30 صباحًا، أو خلال 5 دقائق إن رُفعت القائمة قبل 11:00)، وجوابه «خروج» أو «تمديد» أو «لم يرد»، وطلب التقييم (7:00 مساءً بعد «خروج»، أو 10:00 صباح الغد إن لم يرد). «استبعاد» و«تمديد» متاحان حتى وقت الإرسال، ومع كل منهما «تراجع».' },
    ],
  },
  '/service-prices': {
    id: 'service-prices',
    steps: [
      { target: [t('prices-table')], title: 'أسعار الخدمات', text: 'الرسوم كما هي في مصادرها: الإفطار والسرير الإضافي من الإعدادات، والمغادرة المتأخرة وبطاقة الغرفة من المحتوى. السعر العادي لباقات المناسبات وحده يُسجَّل هنا.' },
    ],
  },
  '/assistant': {
    id: 'assistant',
    steps: [
      { target: [t('hub-tabs')], title: 'الأقسام', text: '«الإعدادات» الوحدات والمفاتيح والميزانية، و«الشخصية» أسلوب الردود والتحية، و«التراخيص» المواضيع التي يرد فيها المساعد وحده، و«مختبر الاختبار» أسئلة تختبر المساعد، و«المحاكي» محادثة تجريبية.' },
      { target: [t('hub-persona')], title: 'الشخصية', text: 'الأسلوب من رسمي إلى قريب، والرموز التعبيرية، وتحية الضيف الجديد والعائد. لا اسم للمساعد ولا شيء يقدّمه. «حفظ» مسودة، و«نشر» بعد نجاح الاختبار.' },
      { target: [t('hub-persona-publish')], title: 'نشر الشخصية', text: 'قبل النشر تمر أسئلة الوحدة على الشخصية الجديدة؛ يتوقف النشر إن رسب سؤال كان ينجح.' },
      // S2 (26 Nov 2026): «السوشيال» → «التعليقات»
      { target: [t('social-comments')], title: 'التعليقات', text: 'لكل حساب مفتاحان يبدآن متوقفين ويشغّلهما مدير النظام: «التعليقات» للرد العلني على التعليقات بنص معتمد، و«الرسائل الخاصة» لرسالة واحدة للمعلّق. لا تعمل قبل اعتماد نصوص الردود.' },
      { target: [t('hub-licences')], title: 'التراخيص', text: 'لكل موضوع: بموافقة الفريق، أو رد تلقائي، أو للفريق دائمًا. يفعّل الرد التلقائي ويوقفه مدير النظام وحده مع سبب. الأرقام بجانبه للاطلاع فقط ولا تغيّر شيئًا.' },
      { target: [t('hub-lab')], title: 'مختبر الاختبار', text: 'بنك أسئلة يمر على المحرك الحقيقي دون إرسال، ويُصحَّح بالكود. «فجوة معروفة» سؤال معروف أن المساعد لا يجيبه بعد، ولا يمنع «بموافقة الفريق».' },
      { target: [t('hub-lab-run')], needs: (me) => canEdit(me, 'assistant'), title: 'تشغيل الآن', text: 'تظهر التكلفة المتوقعة قبل البدء وتُحسب ضمن الميزانية، ولا يبدأ تشغيل يتجاوز الحد.' },
      { target: [t('hub-sim')], title: 'المحاكي', text: 'اكتب كما يكتب الضيف وشاهد الرد: الفهم والقرار والمصادر ورأي الحارس والتكلفة. لا يُرسل شيء ولا يُحجز شيء. ارفع رسالة صوتية أو صورة لترى التفريغ أو تصنيف الصورة قبل تشغيل «الفويس» و«الصور». «حفظ كسؤال اختبار» يضيف المحادثة إلى البنك.' },
      { target: [t('hub-switches')], title: 'المفاتيح العامة', text: '«تخزين المحادثات» يحفظ رسائل واتساب لتظهر في «المحادثات». «المساعد يعمل» المفتاح العام للمساعد: يشغّله مدير النظام وحده بعد تحديد الميزانية، ويظهر تحته ما ينقصه. «اللغات الإضافية (ماليزي وإندونيسي)» يشغّله مدير النظام بعد نجاح أسئلتهما في «مختبر الاختبار».' },
      { target: [t('hub-limit')], title: 'حد الإرسال المشترك', text: 'كم شخصًا وصلته قوالب واتساب من الرقمين خلال آخر 24 ساعة، من حد حساب Meta المشترك، مع احتياطي 20% للرسائل الأساسية. ما يقترب من الحد يتأجل ولا يضيع، ويظهر في التنبيهات والتقرير.' },
      { target: [t('hub-budget')], title: 'الميزانية', text: 'الميزانية اليومية والشهرية بالدولار ونسبة التنبيه، وما صُرف اليوم وهذا الشهر لكل وحدة ومرحلة، وأسعار النماذج وتاريخ قراءتها، وحالة رصيد كلود. عند بلوغ الحد تذهب المحادثات إلى الفريق.' },
      { target: [t('hub-webhook')], title: 'استقبال واتساب', text: 'الأحداث التي تصل من واتساب. «تحديث أحداث الاستقبال» يضيف الردود من جوال الفرع وجودة الرقم دون حذف شيء، ويظهر لمدير النظام وحده.' },
      { target: [t('hub-units')], title: 'الوحدات', text: 'أربع وحدات: الفرعان، ومقهى اللوبي والمطعم العلوي مخفيان حتى يحين وقتهما. الوحدة المخفية لا تُشغَّل أبدًا.' },
      { target: [t('hub-verify')], needs: (me) => canEdit(me, 'assistant') && me?.branch === null, title: 'تحقق من القناة', text: 'يقرأ رقم واتساب من YCloud ويسجل جودته وحد رسائله. قراءة فقط، لا يغيّر شيئًا في YCloud.' },
      { target: [t('hub-team')], title: 'الفريق', text: 'فريق الوحدة وحده يرى محادثاتها لاحقًا. استقبال كل فرع في وحدة فرعه فقط.' },
      { target: [t('hub-media')], title: 'الرسائل الصوتية والصور', text: '«الفويس»: تُفرَّغ الرسالة الصوتية ويُرد عليها نصًا. «الصور»: تُصنَّف الصورة أولًا، فالمستندات وإيصالات الدفع تذهب إلى الفريق دون قراءة، وصور المشاكل بأولوية عالية. كلاهما متوقف حتى يشغّله مدير النظام بعد تجربته في «المحاكي».' },
      { target: [t('hub-mode')], title: 'وضع المساعد', text: 'متوقف، تجربة، بموافقة الفريق، رد تلقائي. في «تجربة» يعمل المساعد كاملًا ولا يصل شيء للضيف. «بموافقة الفريق» يحتاج آخر تشغيل كامل لمختبر الاختبار بلا سؤال راسب إلا «فجوة معروفة»، ثم ينتظر كل رد ضغطة من الفريق. «يرد تلقائيًا» يرسل وحده في المواضيع المفعّلة فقط.' },
      { target: [t('hub-templates')], title: 'قوالب واتساب', text: '«تحديث حالة القوالب» يقرأ القوالب المعتمدة لكل رقم من YCloud. لن يرسل المركز إلا قالبًا معتمدًا على رقمه.' },
      { target: [t('hub-summary')], title: 'ملخص الصباح', text: 'من يصله بريد الملخص اليومي. لا يُفعَّل عنوان قبل تأكيد فلتر صندوقه.' },
      { target: [t('hub-alerts')], title: 'التنبيهات', text: 'تنبيهات المركز تظهر هنا وتصل بالبريد، ولا تُرسل بواتساب أبدًا.' },
    ],
  },
  '/reports': {
    id: 'reports',
    steps: [
      { target: [`${t('report-period')}, label[for="rp-period"], label[for="rp-cmp"]`], title: 'الفترة والمقارنة', text: 'اختر الفترة وما تقارنها به، وتتغير كل الأرقام معها.' },
      { target: ['[data-section="performance"] [data-how]'], title: 'كيف نحسب', text: 'اضغط هذه العلامة لتعرف كيف حُسب الرقم.' },
      { target: [t('report-export')], title: 'التصدير', text: 'نزّل التقرير Excel أو اطبعه PDF.' },
    ],
  },
};

/** the page tour of a path (none for the others: «شرح هذه الصفحة» is hidden there) */
export const pageTour = (pathname: string): Tour | null => PAGE_TOURS[pathname.replace(/\/+$/, '') || '/'] ?? null;

/** «2 من 5» */
export const stepCounter = (i: number, n: number) => `${i + 1} من ${n}`;

// ── DOM helpers (also used by the e2e through the same selectors) ──
/** on screen = rendered with a box, not hidden, not inside an inert or aria-hidden subtree we did not make inert */
export function onScreen(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return false;
  const cs = getComputedStyle(el);
  if (cs.visibility === 'hidden' || cs.display === 'none') return false;
  return el.getClientRects().length > 0;
}
/** the elements a step spotlights: every on-screen match of its first selector that has one */
export function stepElements(step: TourStep): HTMLElement[] {
  for (const sel of step.target) {
    const els = Array.from(document.querySelectorAll<HTMLElement>(sel)).filter(onScreen);
    if (els.length) return els;
  }
  return [];
}
export function openerOf(step: TourStep): HTMLElement | null {
  if (!step.open) return null;
  return Array.from(document.querySelectorAll<HTMLElement>(step.open)).find(onScreen) ?? null;
}
/** a step is shown when the user may use it and its target (or what opens it) is on screen */
export function available(step: TourStep, me: Me | null): boolean {
  if (step.needs && !step.needs(me)) return false;
  return stepElements(step).length > 0 || !!openerOf(step);
}
