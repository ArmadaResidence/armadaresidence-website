// The credit hold's staff banner (Ahmed, 29 Nov 2026 — DECISIONS.md 2026-11-29 «Guest Hub: the credit hold — the staff
// banner and the test mode»): while Anthropic's credit hold is open, EVERY signed-in staff user (every unit, branch and
// role) sees «المساعد متوقف مؤقتًا — رد على الضيوف من جوال الفرع» above the page, so reception knows the guests are not
// being answered. public.hub_credit_banner() (any staff session) answers held / since only. Read on load, every minute
// and when the tab comes back; a failed read shows nothing (never a false alarm). The system admin also gets the link to
// «استئناف المساعد».
import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useSession } from '../lib/session';
import { riyadhDateTime } from '../lib/format';

export const CREDIT_BANNER = 'المساعد متوقف مؤقتًا — رد على الضيوف من جوال الفرع';
const EVERY_MS = 60_000;

export default function CreditBanner() {
  const [since, setSince] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
  const admin = useSession().me?.role === 'admin';
  useEffect(() => {
    let live = true;
    const read = async () => {
      try {
        const { data, error } = await supabase.rpc('hub_credit_banner');
        if (!live || error || !data) return;
        setHeld(Boolean(data.held));
        setSince(data.started_at ?? null);
      } catch {
        /* a failed read shows nothing */
      }
    };
    void read();
    const t = window.setInterval(() => void read(), EVERY_MS);
    const vis = () => { if (document.visibilityState === 'visible') void read(); };
    document.addEventListener('visibilitychange', vis);
    return () => {
      live = false;
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', vis);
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
