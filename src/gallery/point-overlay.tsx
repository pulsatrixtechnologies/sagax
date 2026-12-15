/** Isolated gallery for screenshots of the layer shown while pointing at
 * another app (PickOverlay): its six states over a plain mail window drawn
 * from the skin's own surfaces. Fixtures only. Not shipped in the app.
 * ?state=rest|hover|picked|several|listening|sending&lang=en|fr&skin=<id>&x=<px>&y=<px>&held=1 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PickOverlay } from "../components/quick-bar/PickOverlay";
import type { PickFrame, QuickView } from "../components/quick-bar/protocol";
import { loadLocale } from "../lib/i18n";
import { applySkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
const skin = skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : "midnight";
applySkin(skin);
const lang = params.get("lang") ?? "en";
await loadLocale(lang);
document.documentElement.lang = lang;
const state = params.get("state") ?? "rest";

// The mail window's message and table, where the outlines go.
const message: PickFrame = { x: 176, y: 62, width: 352, height: 62 };
const table: PickFrame = { x: 176, y: 130, width: 352, height: 108 };
const row: PickFrame = { x: 12, y: 92, width: 152, height: 40 };
const voice = { engine: "native", offer: true, dictation: { phase: "idle", seconds: 0, levels: [] } } as unknown as NonNullable<QuickView["voice"]>;
const call = { phase: "listening", muted: false } as NonNullable<NonNullable<QuickView["voice"]>["call"]>;
const picking: Record<string, QuickView["picking"]> = {
  rest: {},
  hover: { frame: message, role: "AXTextArea", app: "Mail" },
  picked: { frame: message, role: "AXTextArea", app: "Mail", picked: [message] },
  several: { frame: table, role: "AXTable", app: "Mail", picked: [row, message, table] },
  listening: { picked: [message, table] },
  sending: { picked: [message, table] },
};
const view: QuickView = {
  bots: [{ id: "sagax", name: "Sagax", title: "", color: "purple" }], selected: "sagax", locale: lang, app: "Sagax",
  // Listening is a live call; sending is a busy answer, as after a send from the bar.
  voice: state === "listening" ? { ...voice, call } : voice,
  answer: state === "sending" ? { lines: [], busy: true, waiting: false, error: false } : undefined,
  picking: picking[state] ?? {},
};

const mails = [["Finance", "Q4 numbers"], ["Marie Roy", "Q4 budget review"], ["IT desk", "Laptop refresh"], ["Board", "Agenda, Dec 18"]];
const lines = [["Licences", "42 000 $", "+4 %"], ["Hardware", "18 500 $", "-12 %"], ["Cloud", "27 300 $", "+9 %"]];

function MailWindow() {
  return (
    <div className="absolute inset-0 flex bg-panel text-[13px] text-ink">
      <aside className="w-[164px] border-r-[0.5px] border-hairline bg-sidebar px-2 py-2.5">
        <div className="mb-3 ml-1 flex gap-1.5">{[0, 1, 2].map(i => <i key={i} className="size-2.5 rounded-full bg-raised-hover" />)}</div>
        <div className="mb-1.5 ml-1 text-[12px] font-semibold text-ink-secondary">Inbox</div>
        {mails.map(([who, what], i) => <div key={who} className={"flex h-10 items-center gap-2 rounded-lg px-1.5 " + (i === 1 ? "bg-sidebar-selected" : "")}>
          <span className="size-[22px] shrink-0 rounded-full bg-raised" />
          <span><b className="block text-[12.5px] font-semibold">{who}</b><i className="block text-[11.5px] text-ink-secondary not-italic">{what}</i></span>
        </div>)}
      </aside>
      <main className="relative flex-1">
        <h1 className="absolute top-[22px] left-3 text-[18px] leading-7 font-semibold">Q4 budget review</h1>
        <p className="absolute top-[62px] left-3 w-[344px] text-[13px] leading-[18px] text-ink-secondary">
          Hi team, here is the Q4 budget before Thursday&apos;s meeting. Licences went up, hardware went down. Can someone check the cloud line before I send it to the board?
        </p>
        <table className="absolute top-[132px] left-3 w-[344px] border-collapse text-[12.5px]">
          <thead><tr>{["Line", "Q4", "vs Q3"].map(h => <th key={h} className="h-4 border-b-[0.5px] border-hairline px-1.5 py-[3px] text-left font-medium text-ink-tertiary">{h}</th>)}</tr></thead>
          <tbody>{lines.map(cells => <tr key={cells[0]}>{cells.map(c => <td key={c} className="h-4 border-b-[0.5px] border-hairline px-1.5 py-[3px]">{c}</td>)}</tr>)}</tbody>
        </table>
        <div className="absolute top-[240px] left-3 flex gap-2">{["Reply", "Forward"].map(b => <span key={b} className="rounded-full bg-raised px-3 py-[5px] text-[12px]">{b}</span>)}</div>
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <div data-gallery-state={state} className="relative h-[350px] w-[560px] overflow-hidden">
      <MailWindow />
      <PickOverlay view={view} input={() => {}} />
    </div>
  </StrictMode>,
);
