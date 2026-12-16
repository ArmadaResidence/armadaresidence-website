// «السجل»: the actor's name and email on every entry, «—» without one, the «المستخدم» filter as a list of the staff
// users (8 Nov 2026) — the offline check lives with the dashboard's tests (admin/tests/audit-actors-check.mjs: a stubbed
// session, no Supabase project reached); run here as part of the suite.
// 10 Nov 2026: then «حذف نهائي» of a test booking and «استرجاع الحجز» (admin/tests/test-delete-check.mjs — the system
// admin sees them, management does not; the publish filter of «السجل» for the admin only). Offline as well.
await import('../admin/tests/audit-actors-check.mjs');
await import('../admin/tests/test-delete-check.mjs');
// 10 Nov 2026: the update bar keeps the site's last update and its GitHub link on screen for the system admin only
// (admin/tests/deploy-bar-check.mjs — offline as well).
await import('../admin/tests/deploy-bar-check.mjs');
// 27 Nov 2026: «تسجيل أعمار الأطفال» in the booking details (admin/tests/children-ages-check.mjs — a request with children,
// breakfast and no ages; the dialog, staff_set_children_ages, the confirm's new needs_ages text). Offline as well.
await import('../admin/tests/children-ages-check.mjs');
// 6 Dec 2026: cancellation control — «طلب إلغاء» without «إلغاء الحجوزات», «موافقة» / «رفض» for its holders, the permission
// locked for anyone but the system admin (admin/tests/cancel-control-check.mjs). Offline as well.
await import('../admin/tests/cancel-control-check.mjs');
// 13 Dec 2026: seasonal meals — Settings → «الوجبات والخطط»: the meals, the plans' status lines, «فترات فتح وإيقاف الخطط»
// with «+ فترة» / «+ خطة» / «+ وجبة», «تراجع» through revert_batch, reception read only (admin/tests/meal-plans-ui-check.mjs).
// Offline as well.
await import('../admin/tests/meal-plans-ui-check.mjs');
// 13 Dec 2026 (seasonal meals, session 2): the event meals and «يُقدَّم في» are inside meal-plans-ui-check; «التقارير» →
// «الوجبات المتوقعة» (admin/tests/meals-forecast-ui-check.mjs — counts per serving day and age band, the events' people, no
// amount, Excel, the print mark). Offline as well.
await import('../admin/tests/meals-forecast-ui-check.mjs');
// 16 Dec 2026: multi-room booking in the chat — the room count on each room in «الحجوزات», the details' «عدد الغرف في
// الحجز» with the other room linked, «تأكيد الغرف كلها» / «إلغاء الغرف كلها», a refused room named, the print sheet
// (admin/tests/multi-room-ui-check.mjs). Offline as well.
await import('../admin/tests/multi-room-ui-check.mjs');
