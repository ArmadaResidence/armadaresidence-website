// Guest Hub — the ONE switch for conversation-alert emails (Ahmed, 28 Nov 2026 — DECISIONS.md 2026-11-28
// «Guest Hub: one switch for every conversation-alert email»).
//
// A conversation-alert email is an email to staff about ONE conversation, tagged AR-HUB-{conversation id}:
//   «محادثة بانتظار الرد» (hubWaitingMail — wa-automation, hub_escalations_claim),
//   «شكوى من ضيف» (hubComplaintMail — hub-agent, hub_complaint_claim),
//   «تحويل بلا رد خلال N» (hubHandoffMail — hub-agent, hub_handoffs_unanswered_claim; since 26 Dec 2026 only to a
//   hub_escalation recipient, never info@),
//   the system admin's escalations in one email (hubEscalationAdminMail — hub-agent, hub_escalation_admin_claim).
// While the dashboard switch «تنبيه التحويل بلا رد» (public.settings → hub_handoff_email) is OFF none of them goes to
// ANY mailbox. The switch is read here, by the function, right before each send — independent of the database claim
// (which gates it too, migration 20261128100000) — and a read that fails counts as OFF (fail closed). The dashboard's
// own alerts and the WhatsApp staff alerts are not emails and are not gated here.

export const CONV_ALERT_SWITCH = 'hub_handoff_email';

/** the switch's stored jsonb value → on only for an explicit true (true, "true") */
export function switchValueOn(value: unknown): boolean {
  if (value === true) return true;
  if (typeof value === 'string') return value.trim().toLowerCase() === 'true';
  return false;
}

/** one claimed item (or claim answer) may be emailed only when the switch read at send time is on AND the database claim
 *  itself says the email is on (an older claim without the flag never sends) */
export function emailAllowed(switchOn: boolean, claimed: unknown): boolean {
  if (!switchOn) return false;
  return !!claimed && typeof claimed === 'object' && (claimed as { email_on?: unknown }).email_on === true;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** reads public.settings → hub_handoff_email with the service role; any failure → false */
export async function convAlertEmailsOn(baseUrl: string, serviceKey: string, f: Fetch = fetch): Promise<boolean> {
  if (!baseUrl || !serviceKey) return false;
  try {
    const res = await f(`${baseUrl}/rest/v1/settings?key=eq.${CONV_ALERT_SWITCH}&select=value`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Accept: 'application/json' },
    });
    if (!res.ok) return false;
    const rows = (await res.json()) as { value?: unknown }[];
    return Array.isArray(rows) && rows.length === 1 && switchValueOn(rows[0]?.value);
  } catch {
    return false;
  }
}
