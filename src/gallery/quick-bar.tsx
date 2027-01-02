/** Isolated gallery for screenshots of the one Quick bar (QuickPanel.tsx, D-20261217-018) on a synthetic Mac
 * screen of 1440 x 900 with a 25 px menu bar, at the place it opens (D-20261217-017): right after the shortcut,
 * with a pick and the answer under it, in a call, and while the point layer is up (PickOverlay draws the same bar
 * in the same frame). Fixtures only. Not shipped in the app. ?mode=bar|answer|call|layer&lang=en|fr&skin=<id>
 * Point and chat (#11705): &picked=1 a pick from a named window, &note=layer why pointing stopped, and on the layer &missed=1, &mascot=1. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { DEFAULT_CALL_SETTINGS } from "../lib/voice-mode/call-settings";
import { DEFAULT_VOICE_MODE_SETTINGS } from "../../shared/voice-mode";
import { PickOverlay } from "../components/quick-bar/PickOverlay";
import { QuickBar } from "../components/quick-bar/QuickPanel";
import { pickChips } from "../components/quick-bar/picks";
import type { PickNote, QuickView } from "../components/quick-bar/protocol";
import { loadLocale } from "../lib/i18n";
import { applySkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { MailWindow, mailIcon } from "./mail-window";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
const skin = skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : "midnight";
applySkin(skin);
const lang = params.get("lang") ?? "en";
await loadLocale(lang);
document.documentElement.lang = lang;
const mode = params.get("mode") ?? "bar";

// The screen's work area is under the menu bar: 1440 x 875 from y 25. barPlace (electron/quick-bar.mjs) puts the
// Quick bar's window, 544 wide, centred on it and a quarter down.
const entry = params.get("entry") === "1";
const place = entry ? { x: 356, y: 351, width: 728 } : { x: (1440 - 544) / 2, y: 25 + Math.floor(875 * 0.24), width: 544 };
// The mail window the person points at, and its message on the screen.
const app = { x: 96, y: 404 };
const message = { x: app.x + 176, y: app.y + 62, width: 352, height: 62 };
const voice = { engine: "native", offer: true, dictation: { phase: "idle", seconds: 0, levels: [] } } as NonNullable<QuickView["voice"]>;
const call: NonNullable<QuickView["voice"]>["call"] = { phase: "listening", startedAt: Date.now() - 42_000, muted: false, botAudible: false,
  settings: DEFAULT_VOICE_MODE_SETTINGS, callSettings: DEFAULT_CALL_SETTINGS, line: "", transcript: [], note: null, notice: null,
  voices: [], voicesError: null, push: false, enrollment: { state: "none" }, previewing: null };
const view: QuickView = {
  ...(entry ? {
    entry: { recent: [] },
    target: { kind: "privateBot" as const, account: "demo", viewer: "demo", botId: "wren", threadId: "chat", revision: 1 },
    permission: { state: "entry" as const, canPick: true, drag: false, failed: false, needs: false, relaunch: false },
  } : {}),
  bots: [{ id: "wren", name: "Wren", title: "Research", color: "purple" }],
  selected: "wren", locale: lang, app: "Sagax",
  voice: mode === "call" ? { ...voice, call } : voice,
  ...(mode === "answer" ? {
    picks: [{ id: "1", app: "Mail", label: "Q4 budget review", quoted: false }],
    answer: { busy: false, waiting: false, error: false, lines: [
      { id: "1", user: true, text: "Check the cloud line before I send it" },
      { id: "2", user: false, text: "The cloud line is **27 300 $**, up 9 % on Q3: it is the only line above its budget." },
    ] },
  } : {}),
  ...(params.get("picked") === "1" ? { picks: pickChips([{ id: "1", kind: "element", app: "Mail", window: "Inbox - 3 unread", icon: mailIcon, title: "Q4 budget review", text: "" }]) } : {}),
  ...(params.get("note") ? { pickNote: params.get("note") as PickNote } : {}),
  ...(mode === "layer" ? { picking: { ...(params.get("mascot") === "1" ? { mascot: true } : {}), ...(params.get("missed") === "1" ? { missed: true } : {}), frame: message, role: "AXTextArea", app: "Mail", icon: mailIcon, title: "Q4 budget review",
    pointer: { x: message.x + 216, y: message.y + 34 }, bar: place } } : {}),
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <div data-gallery-mode={mode} className="relative h-[900px] w-[1440px] overflow-hidden bg-sidebar">
      <div className="absolute inset-x-0 top-0 h-[25px] border-b-[0.5px] border-hairline bg-panel" />
      <div className="absolute h-[350px] w-[560px] overflow-hidden rounded-xl shadow-xl" style={{ left: app.x, top: app.y }}>
        <MailWindow />
      </div>
      {mode === "layer" ? <PickOverlay view={view} input={() => {}} />
        : <div className="absolute" style={{ left: place.x, top: place.y, width: place.width }}>
          <QuickBar view={view} input={() => {}} />
        </div>}
    </div>
  </StrictMode>,
);
