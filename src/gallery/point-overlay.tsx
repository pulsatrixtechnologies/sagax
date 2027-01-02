/** Isolated gallery for screenshots of the layer shown while pointing at
 * another app (PickOverlay): its six states over a plain mail window drawn
 * from the skin's own surfaces. Fixtures only. Not shipped in the app.
 * ?state=rest|hover|picked|several|listening|sending&lang=en|fr&skin=<id>&x=<px>&y=<px>&held=1
 * &mascot=1: point and chat, with the bot's mascot at the pointer (#11705). */
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { PickOverlay } from "../components/quick-bar/PickOverlay";
import type { PickFrame, QuickView } from "../components/quick-bar/protocol";
import { loadLocale } from "../lib/i18n";
import { MailWindow, mailIcon } from "./mail-window";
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
const mail = { app: "Mail", icon: mailIcon, title: "Q4 budget review" };
// The pointer's place as the main process sends it, so the arrow shows before any move.
const picking: Record<string, QuickView["picking"]> = {
  rest: { pointer: { x: 420, y: 190 } },
  hover: { frame: message, role: "AXTextArea", ...mail, pointer: { x: 392, y: 96 } },
  picked: { frame: message, role: "AXTextArea", ...mail, picked: [message], pointer: { x: 392, y: 96 } },
  several: { frame: table, role: "AXTable", ...mail, title: "Q4 lines", picked: [row, message, table], pointer: { x: 300, y: 196 } },
  listening: { picked: [message, table] },
  sending: { picked: [message, table] },
};
const view: QuickView = {
  bots: [{ id: "sagax", name: "Sagax", title: "", color: "purple" }], selected: "sagax", locale: lang, app: "Sagax",
  // Listening is a live call; sending is the answer that turns busy once the layer is up (below).
  voice: state === "listening" ? { ...voice, call } : voice,
  picking: { ...picking[state], ...(params.get("mascot") ? { mascot: true, window: "Inbox - Q4 budget review" } : {}) },
};
const busy: QuickView["answer"] = { lines: [], busy: true, waiting: false, error: false };

/** The layer shows a send only when it saw it start, never for an answer already running when it opened: the
 * sending state opens the layer first and starts the answer right after. */
function Layer() {
  const [sent, setSent] = useState(false);
  useEffect(() => { if (state === "sending") setSent(true); }, []);
  return <PickOverlay view={sent ? { ...view, answer: busy } : view} input={() => {}} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <div data-gallery-state={state} className="relative h-[350px] w-[560px] overflow-hidden">
      <MailWindow />
      <Layer />
    </div>
  </StrictMode>,
);
