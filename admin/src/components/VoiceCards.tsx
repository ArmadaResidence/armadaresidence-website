// The printed cards of «صوتك» (30 Dec 2026 — docs/your-voice/SPEC.md §7): A4 portrait, ten cards of 85 × 55 mm a sheet
// (2 × 5) with cutting guides, every branch on a new sheet, readable in black and white. Folded once down the middle the
// code is inside: the QR and the code stand in one half, clear of the fold. No serial number, nothing that tells two cards
// of a branch apart but the code itself.
// Portalled into <body> while the codes are on screen; the print rules are scoped to it (styles.css → .voice-print).
import { createPortal } from 'react-dom';
import { monthTitle } from '../lib/format';
import { qr, qrPath } from '../lib/qr';
import { branchName, cardUrl, shownCode, solidDate, solidDateEn, type IssuedCards, type Round, type VoiceBranch } from '../lib/voice';

const PER_SHEET = 10;

function Qr({ text }: { text: string }) {
  const g = qr(text);
  return (
    <svg className="voice-qr" viewBox={`0 0 ${g.length} ${g.length}`} shapeRendering="crispEdges" aria-hidden="true">
      <path d={qrPath(g)} fill="#000" />
    </svg>
  );
}

export default function VoiceCards({ round, cards, branches }: { round: Round; cards: IssuedCards[]; branches: VoiceBranch[] }) {
  const sheets = cards.flatMap((b) => Array.from({ length: Math.ceil(b.codes.length / PER_SHEET) }, (_, i) => ({ branch: b.branch, codes: b.codes.slice(i * PER_SHEET, (i + 1) * PER_SHEET) })));
  return createPortal(
    <div className="voice-print" dir="rtl" data-voice-print aria-hidden="true">
      {sheets.map((s, i) => (
        <section key={i} className="voice-sheet" data-branch={s.branch}>
          <div className="voice-grid">
            {s.codes.map((c) => (
              <article key={c} className="voice-card">
                <div className="voice-card-text">
                  <img src={`${import.meta.env.BASE_URL}logo-bronze.svg`} alt="" />
                  <p className="voice-card-name">صوتك</p>
                  <p className="voice-card-where">{monthTitle(round.date)} · {branchName(branches, s.branch)}</p>
                  <p className="voice-card-day">المشاركة يوم {solidDate(round.date)} فقط، من أي مكان.</p>
                  <p className="voice-card-en" lang="en" dir="ltr">Your Voice: take part on {solidDateEn(round.date)} only</p>
                  <p className="voice-card-promise">شارك برأيك بحرية، ولا نطلب اسمك</p>
                </div>
                <div className="voice-card-code">
                  <Qr text={cardUrl(c)} />
                  <b dir="ltr">{shownCode(c)}</b>
                  {round.test && <p className="voice-card-test">جولة تجريبية</p>}
                </div>
              </article>
            ))}
          </div>
        </section>
      ))}
    </div>,
    document.body,
  );
}
