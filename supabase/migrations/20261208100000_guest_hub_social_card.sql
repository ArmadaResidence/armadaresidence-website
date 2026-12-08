-- Guest Hub: the social accounts card follows content/contact.json (Ahmed, 8 Dec 2026 in chat — DECISIONS.md 2026-12-08
-- «Instagram handle @armada.residence; Facebook by its username»). Data only: no function, table, switch, mode or licence
-- changes. Instagram moved from @armadar25 to @armada.residence; Facebook is linked by its username (facebook.com/armadar25
-- opens the same Page as profile.php?id=61586163807495). TikTok, Snapchat, X and YouTube unchanged. The WHERE names the
-- card and its current wording, so a card edited since does not change.
update public.hub_knowledge_cards
   set text_ar = 'حسابات أرمادا ريزيدنس: إنستجرام https://www.instagram.com/armada.residence/ — تيك توك https://www.tiktok.com/@armadar25 — سناب شات https://www.snapchat.com/@armadar25 — فيسبوك https://www.facebook.com/armadar25 — إكس https://x.com/ArmadaR25 — يوتيوب https://www.youtube.com/@ArmadR25',
       text_en = 'Armada Residence accounts: Instagram https://www.instagram.com/armada.residence/ — TikTok https://www.tiktok.com/@armadar25 — Snapchat https://www.snapchat.com/@armadar25 — Facebook https://www.facebook.com/armadar25 — X https://x.com/ArmadaR25 — YouTube https://www.youtube.com/@ArmadR25',
       source_date = date '2026-12-08',
       live = live || jsonb_build_object(
         'text_ar', 'حسابات أرمادا ريزيدنس: إنستجرام https://www.instagram.com/armada.residence/ — تيك توك https://www.tiktok.com/@armadar25 — سناب شات https://www.snapchat.com/@armadar25 — فيسبوك https://www.facebook.com/armadar25 — إكس https://x.com/ArmadaR25 — يوتيوب https://www.youtube.com/@ArmadR25',
         'text_en', 'Armada Residence accounts: Instagram https://www.instagram.com/armada.residence/ — TikTok https://www.tiktok.com/@armadar25 — Snapchat https://www.snapchat.com/@armadar25 — Facebook https://www.facebook.com/armadar25 — X https://x.com/ArmadaR25 — YouTube https://www.youtube.com/@ArmadR25',
         'source_date', '2026-12-08'),
       updated_at = now()
 where key = 'k-social' and id = '5547e396-81ad-4d57-af3f-6dca392d53a2'
   and text_ar = 'حسابات أرمادا ريزيدنس: إنستجرام https://www.instagram.com/ArmadaR25 — تيك توك https://www.tiktok.com/@armadar25 — سناب شات https://www.snapchat.com/@armadar25 — فيسبوك https://www.facebook.com/profile.php?id=61586163807495 — إكس https://x.com/ArmadaR25 — يوتيوب https://www.youtube.com/@ArmadR25'
   and text_en = 'Armada Residence accounts: Instagram https://www.instagram.com/ArmadaR25 — TikTok https://www.tiktok.com/@armadar25 — Snapchat https://www.snapchat.com/@armadar25 — Facebook https://www.facebook.com/profile.php?id=61586163807495 — X https://x.com/ArmadaR25 — YouTube https://www.youtube.com/@ArmadR25';
