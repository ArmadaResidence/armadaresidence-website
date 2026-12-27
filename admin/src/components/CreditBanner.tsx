// The credit hold's staff banner (Ahmed, 29 Nov 2026 — DECISIONS.md 2026-11-29 «Guest Hub: the credit hold — the staff
// banner and the test mode»): while Anthropic's credit hold is open, EVERY signed-in staff user (every unit, branch and
// role) sees «المساعد متوقف مؤقتًا — رد على الضيوف من جوال الفرع» above the page, so reception knows the guests are not
// being answered. public.hub_credit_banner() (any staff session) answers held / since only. Read on load and every five
// minutes while the tab is visible (27 Dec 2026 — it was every minute in every open tab, hidden ones too: 2,300 reads a
// day), and only with a session that is still valid: a tab left open past its session asked as nobody and was refused
// («permission denied» 210 times that night). A failed read shows nothing (never a false alarm). The system admin also gets the link to
// «استئناف المساعد».
import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { createPoll } from '../lib/poll';
import { useSession } from '../lib/session';
import { riyadhDateTime } from '../lib/format';

export const CREDIT_BANNER = 'المساعد متوقف مؤقتًا — رد على الضيوف من جوال الفرع';
const EVERY_MS = 5 * 60_000;

export default function CreditBanner() {
  const [since, setSince] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
  const admin = useSession().me?.role === 'admin';
  useEffect(() => {
    let live = true;
    const read = async (): Promise<boolean> => {
      try {
        // the session is read first (it is renewed here when it is about to end): none → nothing is asked
        const { data: auth } = await supabase.auth.getSession();
        if (!live || !auth.session) return true;
        const { data, error } = await supabase.rpc('hub_credit_banner');
        if (error || !data) return false;
        if (!live) return true;
        setHeld(Boolean(data.held));
        setSince(data.started_at ?? null);
        return true;
      } catch {
        return false; // a failed read shows nothing
      }
    };
    void read();
    const p = createPoll(read, { every: EVERY_MS });
    return () => {
      live = false;
      p.stop();
    };
  }, []);
  if (!held) return null;
  return (
    <div className="update-bar update-bar-alert" role="alert" data-credit-banner>
      <span className="font-semibold">{CREDIT_BANNER}</span>
      {since && <span className="update-bar-note num">منذ {riyadhDateTime(since)}</span>}
      {admin && <NavLink to="/assistant" className="link" data-action="credit-banner-open">استئناف المساعد</NavLink>}
    </div>
  );
}
