/** Isolated gallery for headless VoiceModeBar captures (labels + speeds).
 * Not shipped. ?skin=<id>&lang=<code>&panel=settings|transcript */
import { StrictMode, useMemo } from "react";
import { createRoot } from "react-dom/client";

import { VoiceModeBar } from "../components/voice-mode/VoiceModeBar";
import { loadLocale } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import type { CallControls } from "../lib/voice-mode/live-call-store";
import type { CallState } from "../lib/voice-mode/call-machine";
import { StoreProvider, type Bot } from "../state/store";
import { VOICE_MODE_STORAGE_KEY } from "../../shared/voice-mode";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
localStorage.setItem(VOICE_MODE_STORAGE_KEY, JSON.stringify({ voice: "ara", speed: 1, language: "auto" }));

const bot = {
  id: "quasar", threadId: "quasar-main", name: "Quasar", title: "", description: "",
  notifications: true, color: "green", unread: false, messages: [],
  modelSelection: { instanceId: "fake", model: "test" },
} as unknown as Bot;

const call = {
  analysers: { mic: null, bot: null },
  enrolled: false,
  endpointMs: 850,
  modelsReady: true,
  setMuted: () => {},
  pushToTalk: () => {},
} as unknown as CallControls;

const state: CallState = {
  phase: "listening", muted: false, botBusy: false, botAudible: false,
  ducked: false, duplex: false, backgroundWork: false,
};

const panel = params.get("panel") === "transcript" || params.get("panel") === "settings"
  ? params.get("panel") as "settings" | "transcript"
  : "settings";

function Shell() {
  const transcript = useMemo(() => [
    { id: "1", who: "you" as const, text: "Are you there?" },
    { id: "2", who: "bot" as const, text: "Yes, listening." },
  ], []);
  return (
    <div className="flex min-h-screen items-start justify-center bg-canvas p-8 text-ink" data-gallery-voice-bar>
      <div className="w-full max-w-[480px]">
        <VoiceModeBar
          bot={bot}
          call={call}
          state={state}
          heard=""
          note={null}
          refusal={null}
          transcript={transcript}
          onRetry={() => {}}
          onEnd={() => {}}
          startedAt={Date.now() - 12_000}
          defaultPanel={panel}
        />
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <StoreProvider>
      <Shell />
    </StoreProvider>
  </StrictMode>,
);
