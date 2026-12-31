// Routes + the auth gate. Order of gates: still resolving → a neutral splash (never a wrong state, 26 Oct 2026);
// my_staff() failed → «تعذّر الاتصال» with retry; no session → /login; no staff row or inactive → "no access";
// the second step not passed → /code (phase 2a.2: the email code, for everyone; /mfa redirects there); an admin
// without backup codes → /backup-codes once per tab («لاحقًا» continues); a screen the matrix does not grant → the
// first granted screen (phase 2a.1: the matrix, not the role, decides what shows). An empty matrix sees «لا صلاحية».
// Signing in lands on «النظرة العامة» for those who hold it, else «الحجوزات» (lib/nav.ts landing(), 4 Nov 2026).
import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { SessionProvider, useSession } from './lib/session';
import { canView } from './lib/api';
import { landing } from './lib/nav';
import { LeaveGuardProvider, ToastProvider, Splash } from './components/ui';
import Shell from './components/Shell';
import Login from './pages/Login';
import SetPassword from './pages/SetPassword';
import Code from './pages/Code';
import BackupCodes, { BACKUP_LATER_KEY } from './pages/BackupCodes';
import Security from './pages/Security';
import Overview from './pages/Overview';
import Reports from './pages/Reports';
import Bookings from './pages/Bookings';
import Calendar from './pages/Calendar';
import Rooms from './pages/Rooms';
import Media from './pages/Media';
import Dining from './pages/Dining';
import Offers from './pages/Offers';
import Blog from './pages/Blog';
import Faq from './pages/Faq';
import Reviews from './pages/Reviews';
import PartnerLogos from './pages/PartnerLogos';
import Partners from './pages/Partners';
import Guests from './pages/Guests';
import EyabWhatsApp from './pages/EyabWhatsApp';
import Assistant from './pages/Assistant';
import Inbox from './pages/Inbox';
import Knowledge from './pages/Knowledge';
import ServicePrices from './pages/ServicePrices';
import Radar from './pages/Radar';
import Now from './pages/Now';
import HubTeam from './pages/HubTeam';
import Departures from './pages/Departures';
import { alertOpen } from './lib/team';
import Content from './pages/Content';
import Settings from './pages/Settings';
import Users from './pages/Users';
import Audit from './pages/Audit';
import Voice from './pages/Voice';
import VoiceKey from './pages/VoiceKey';
import { myKey } from './lib/voice';

const SCREENS: { path: string; section: string }[] = [
  { path: 'overview', section: 'overview' },
  { path: 'reports', section: 'reports' },
  { path: 'bookings', section: 'bookings' },
  { path: 'rates', section: 'rates' },
  { path: 'inventory', section: 'inventory' },
  { path: 'rooms', section: 'rooms' },
  { path: 'media', section: 'media' },
  { path: 'dining', section: 'dining' },
  { path: 'offers', section: 'offers' },
  { path: 'blog', section: 'blog' },
  { path: 'content', section: 'content' },
  { path: 'faq', section: 'content' },
  { path: 'reviews', section: 'content' },
  { path: 'partner-logos', section: 'content' },
  { path: 'partners', section: 'partners' },
  { path: 'guests', section: 'guests' },
  { path: 'eyab-whatsapp', section: 'eyab_wa' },
  { path: 'inbox', section: 'inbox' },
  { path: 'assistant', section: 'assistant' },
  { path: 'radar', section: 'radar' },
  { path: 'now', section: 'now' },
  { path: 'hub-team', section: 'hub_team' },
  { path: 'departures', section: 'departures' },
  { path: 'settings', section: 'settings' },
  { path: 'voice', section: 'voice' },
  { path: 'users', section: 'users' },
  { path: 'audit', section: 'audit' },
];

function Gate({ children }: { children: React.ReactNode }) {
  const { session, me, status, refresh } = useSession();
  const loc = useLocation();
  if (status === 'loading') return <Splash />;
  if (!session) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  if (status === 'error') return <Unreachable onRetry={refresh} />;
  if (!me || !me.active) return <NoAccess />;
  if (me.needs_second_factor) {
    if (loc.pathname !== '/code') return <Navigate to="/code" replace state={{ from: loc.pathname + loc.search }} />;
  } else if (me.is_admin && me.backup_codes_left === 0 && loc.pathname !== '/backup-codes' && loc.pathname !== '/code' && !backupLater()) {
    return <Navigate to="/backup-codes" replace state={{ from: loc.pathname + loc.search }} />;
  }
  return <>{children}</>;
}

/** «لاحقًا» on the backup-codes page: this tab continues without codes (reminded at the next sign-in) */
function backupLater(): boolean {
  try {
    return sessionStorage.getItem(BACKUP_LATER_KEY) === '1';
  } catch {
    return false;
  }
}

function Unreachable({ onRetry }: { onRetry: () => Promise<void> }) {
  const { signOut } = useSession();
  return (
    <main className="min-h-dvh grid place-items-center p-6 text-center">
      <div className="card p-8 max-w-md" data-state="unreachable">
        <img src={`${import.meta.env.BASE_URL}logo-bronze.svg`} alt="أرمادا ريزيدنس" className="h-10 mx-auto mb-6" />
        <h1 className="text-xl font-bold mb-2">تعذّر الاتصال بالخادم</h1>
        <p className="text-ink-muted text-sm mb-6">تحقق من الشبكة ثم أعد المحاولة.</p>
        <div className="flex gap-2 justify-center">
          <button type="button" className="btn btn-primary" onClick={() => void onRetry()} data-action="retry">إعادة المحاولة</button>
          <button type="button" className="btn btn-ghost" onClick={signOut}>تسجيل الخروج</button>
        </div>
      </div>
    </main>
  );
}

/** «النظرة العامة», else «الحجوزات», else the first screen the matrix grants (4 Nov 2026), or «لا صلاحية». */
function Home() {
  const { me } = useSession();
  const loc = useLocation();
  // H6c: the WhatsApp alert's ?hub_c=<token> and the daily report's ?hub_r=YYYY-MM-DD, after the sign-in
  const q = new URLSearchParams(loc.search);
  const hubC = q.get('hub_c');
  const hubR = q.get('hub_r');
  if (hubC) return <HubLink token={hubC} />;
  // H9 fix 1 (16 Nov 2026): the upload reminder's ?hub_d=<branch> opens «قائمة المغادرين» on that branch
  const hubD = q.get('hub_d');
  if (hubD && /^(airport-road|shafa-road)$/.test(hubD) && canView(me, 'departures')) return <Navigate to={`/departures?branch=${hubD}`} replace />;
  // H8 (16 Nov 2026): the daily report opens «التقارير» → «المحادثات والمساعد» for that day (else «الفريق والتقارير» as before)
  if (hubR && /^\d{4}-\d{2}-\d{2}$/.test(hubR) && canView(me, 'reports')) return <Navigate to={`/reports?day=${hubR}`} replace />;
  if (hubR && /^\d{4}-\d{2}-\d{2}$/.test(hubR) && canView(me, 'hub_team')) return <Navigate to={`/hub-team?tab=reports&day=${hubR}`} replace />;
  const to = landing(me);
  try {
    sessionStorage.removeItem('armada-signed-out');
  } catch { /* private mode */ }
  if (to) return <Navigate to={to} replace />;
  const first = SCREENS.find((s) => canView(me, s.section));
  return first ? <Navigate to={`/${first.path}`} replace /> : <ReaderOnly />;
}

/** no section at all: a comment reader of «صوتك» still reaches their key screen (30 Dec 2026); anyone else sees «لا صلاحية» */
function ReaderOnly() {
  const [reader, setReader] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    myKey().then((k) => live && setReader(k.reader), () => live && setReader(false));
    return () => {
      live = false;
    };
  }, []);
  if (reader === null) return <Splash />;
  return reader ? <Navigate to="/voice-key" replace /> : <NoAccess sectionless />;
}

/** ?hub_c=<token>: open the alert's conversation when this user may see it (the first opening is recorded), else land */
function HubLink({ token }: { token: string }) {
  const navigate = useNavigate();
  const { me } = useSession();
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    let live = true;
    alertOpen(token)
      .then((r) => {
        if (!live) return;
        if (r.allowed && r.conversation_id) navigate(`/inbox?c=${r.conversation_id}`, { replace: true });
        // S2: a complaint in a comment has no conversation — «المحادثات» → «التعليقات» on that comment
        else if (r.allowed && r.comment_id) navigate(`/inbox?tab=comments&cm=${r.comment_id}`, { replace: true });
        // S9 (Ahmed, 26 Nov 2026): a social chat booking request's alert opens the booking for the chosen branch's reception
        else if (r.allowed && r.booking_ref) navigate(`/bookings?ref=${encodeURIComponent(r.booking_ref)}`, { replace: true });
        else setDenied(true);
      })
      .catch(() => live && setDenied(true));
    return () => {
      live = false;
    };
  }, [token, navigate]);
  if (!denied) return <Splash />;
  const to = landing(me) ?? `/${SCREENS.find((s) => canView(me, s.section))?.path ?? ''}`;
  return <Navigate to={to} replace state={{ notice: 'hub_c_denied' }} />;
}

function Allowed({ section, children }: { section: string; children: React.ReactNode }) {
  const { me } = useSession();
  if (canView(me, section)) return <>{children}</>;
  return <Home />;
}

function NoAccess({ sectionless }: { sectionless?: boolean }) {
  const { signOut } = useSession();
  return (
    <main className="min-h-dvh grid place-items-center p-6 text-center">
      <div className="card p-8 max-w-md" data-state="no-access">
        <img src={`${import.meta.env.BASE_URL}logo-bronze.svg`} alt="أرمادا ريزيدنس" className="h-10 mx-auto mb-6" />
        <h1 className="text-xl font-bold mb-2">لا صلاحية لهذا الحساب</h1>
        <p className="text-ink-muted text-sm mb-6">{sectionless ? 'حسابك مفعّل لكن بلا صلاحية على أي قسم. تواصل مع مدير النظام.' : 'هذا الحساب غير مفعّل في اللوحة. تواصل مع مدير النظام.'}</p>
        <button type="button" className="btn btn-ghost" onClick={signOut}>تسجيل الخروج</button>
      </div>
    </main>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <SessionProvider>
        <LeaveGuardProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/set-password" element={<SetPassword />} />
          <Route path="/mfa" element={<Navigate to="/code" replace />} />
          <Route
            path="/code"
            element={
              <Gate>
                <Code />
              </Gate>
            }
          />
          <Route
            path="/backup-codes"
            element={
              <Gate>
                <BackupCodes />
              </Gate>
            }
          />
          <Route
            path="/*"
            element={
              <Gate>
                <Shell>
                  <Routes>
                    <Route index element={<Home />} />
                    <Route path="overview" element={<Allowed section="overview"><Overview /></Allowed>} />
                    <Route path="reports" element={<Allowed section="reports"><Reports /></Allowed>} />
                    <Route path="bookings" element={<Allowed section="bookings"><Bookings /></Allowed>} />
                    <Route path="rates" element={<Allowed section="rates"><Calendar mode="rates" /></Allowed>} />
                    <Route path="inventory" element={<Allowed section="inventory"><Calendar mode="inventory" /></Allowed>} />
                    <Route path="rooms" element={<Allowed section="rooms"><Rooms /></Allowed>} />
                    <Route path="media" element={<Allowed section="media"><Media /></Allowed>} />
                    <Route path="dining" element={<Allowed section="dining"><Dining /></Allowed>} />
                    <Route path="offers" element={<Allowed section="offers"><Offers /></Allowed>} />
                    <Route path="blog" element={<Allowed section="blog"><Blog /></Allowed>} />
                    <Route path="blog/:id" element={<Allowed section="blog"><Blog /></Allowed>} />
                    <Route path="content" element={<Allowed section="content"><Content /></Allowed>} />
                    <Route path="faq" element={<Allowed section="content"><Faq /></Allowed>} />
                    <Route path="reviews" element={<Allowed section="content"><Reviews /></Allowed>} />
                    <Route path="partner-logos" element={<Allowed section="content"><PartnerLogos /></Allowed>} />
                    <Route path="partners" element={<Allowed section="partners"><Partners /></Allowed>} />
                    <Route path="guests" element={<Allowed section="guests"><Guests /></Allowed>} />
                    <Route path="eyab-whatsapp" element={<Allowed section="eyab_wa"><EyabWhatsApp /></Allowed>} />
                    <Route path="inbox" element={<Allowed section="inbox"><Inbox /></Allowed>} />
                    <Route path="knowledge" element={<Allowed section="knowledge"><Knowledge /></Allowed>} />
                    <Route path="service-prices" element={<Allowed section="knowledge"><ServicePrices /></Allowed>} />
                    <Route path="assistant" element={<Allowed section="assistant"><Assistant /></Allowed>} />
                    <Route path="radar" element={<Allowed section="radar"><Radar /></Allowed>} />
                    <Route path="now" element={<Allowed section="now"><Now /></Allowed>} />
                    <Route path="hub-team" element={<Allowed section="hub_team"><HubTeam /></Allowed>} />
                    <Route path="departures" element={<Allowed section="departures"><Departures /></Allowed>} />
                    <Route path="settings" element={<Allowed section="settings"><Settings /></Allowed>} />
                    <Route path="users" element={<Allowed section="users"><Users /></Allowed>} />
                    <Route path="audit" element={<Allowed section="audit"><Audit /></Allowed>} />
                    <Route path="voice" element={<Allowed section="voice"><Voice /></Allowed>} />
                    <Route path="voice-key" element={<VoiceKey />} />
                    <Route path="security" element={<Security />} />
                    <Route path="*" element={<Home />} />
                  </Routes>
                </Shell>
              </Gate>
            }
          />
        </Routes>
        </LeaveGuardProvider>
      </SessionProvider>
    </ToastProvider>
  );
}
