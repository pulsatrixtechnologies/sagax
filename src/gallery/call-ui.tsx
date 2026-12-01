/** Isolated gallery for the five voice-call surfaces (#5982):
 * 1. sidebar bot row with the live call pill
 * 2. the same pill alone
 * 3. chat header with the floating call pill (call with another bot)
 * 4. the same floating pill alone
 * 5. the call panel with settings open (speed, voices, language)
 * ?skin=<id>&lang=<code>&panel=settings|none&item=1|2|3|4|5|all
 */
import { StrictMode, useMemo } from "react";
import { createRoot } from "react-dom/client";

import { BotAvatar } from "../components/Avatar";
import { CHAT_PILL_AVATAR_PX, CHAT_PILL_CLASS, CHAT_PILL_TEXT_CLASS, PillName } from "../components/BotHeaderPill";
import { LiveCallChip, LiveCallRowPill } from "../components/LiveCallPill";
import { VoiceModeBar } from "../components/voice-mode/VoiceModeBar";
import { loadLocale } from "../lib/i18n";
import { configureLiveMedia, startLiveCall } from "../lib/live-call-media";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import type { CallControls } from "../lib/voice-mode/live-call-store";
import type { CallState } from "../lib/voice-mode/call-machine";
import { BotEditorStore, initialState, type Bot } from "../state/store";
import { VOICE_MODE_STORAGE_KEY } from "../../shared/voice-mode";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "en");
localStorage.setItem(VOICE_MODE_STORAGE_KEY, JSON.stringify({ voice: "ara", speed: 1, language: "auto" }));

const calling = {
  id: "nova", threadId: "nova-main", name: "Nova", title: "Ops lead", description: "",
  notifications: true, color: "violet", unread: false, messages: [],
  modelSelection: { instanceId: "fake", model: "test" },
} as unknown as Bot;

const viewing = {
  id: "quasar", threadId: "quasar-main", name: "Quasar", title: "Research", description: "",
  notifications: true, color: "green", unread: false, messages: [],
  modelSelection: { instanceId: "fake", model: "test" },
} as unknown as Bot;

const sidebarBots: Bot[] = [
  calling,
  viewing,
  ...(["Atlas", "Juniper Research Companion", "Helios"] as const).map((name, i) => ({
    id: `bot-${i}`, name, title: i === 1 ? "Desk" : "", description: "",
    color: (["blue", "orange", "teal"] as const)[i], threadId: `t-${i}`, tasks: [],
    notifications: true, unread: false, messages: [],
  }) as unknown as Bot),
];

configureLiveMedia({ getUserMedia: () => new Promise<MediaStream>(() => {}) });
void startLiveCall({ botId: calling.id, threadId: calling.threadId });

const call = {
  analysers: { mic: null, bot: null },
  enrolled: false,
  endpointMs: 850,
  modelsReady: true,
  setMuted: () => {},
  pushToTalk: () => {},
  interrupt: () => {},
  hold: () => {},
  resume: () => {},
  enroll: async () => false,
  forgetVoice: () => {},
  current: { phase: "listening", muted: false, botBusy: false, botAudible: false, ducked: false, duplex: false, backgroundWork: false },
} as unknown as CallControls;

const state: CallState = {
  phase: "listening", muted: false, botBusy: false, botAudible: false,
  ducked: false, duplex: false, backgroundWork: false,
};

const item = params.get("item") ?? "all";
const panel = params.get("panel") === "none" ? undefined : "settings" as const;
const show = (n: string) => item === "all" || item === n;

function SidebarRow({ bot, preview, forceStartedAt }: { bot: Bot; preview: string; forceStartedAt?: number }) {
  const title = (bot.title ?? "").trim();
  return (
    <div data-gallery-sidebar-row={bot.id} className="flex min-w-0 items-center gap-2.5 px-3 py-2">
      <BotAvatar bot={bot} size={36} animated={false} forward={false} trackPointer={false} />
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <div className="flex min-w-0 items-center gap-1">
          <span className="min-w-0 truncate text-[14px] font-medium leading-5 text-sidebar-ink">{bot.name}</span>
          {title ? <span className="shrink-0 rounded-full bg-sidebar-hover px-1.5 text-[11px] text-sidebar-ink-secondary">{title}</span> : null}
          <LiveCallRowPill botId={bot.id} forceStartedAt={forceStartedAt} />
        </div>
        <span className="truncate text-[13px] leading-[18px] text-sidebar-ink-secondary">{preview}</span>
      </div>
    </div>
  );
}

function Shell() {
  const transcript = useMemo(() => [
    { id: "1", who: "you" as const, text: "Are you there?" },
    { id: "2", who: "bot" as const, text: "Yes, listening." },
  ], []);
  return (
    <div className="flex min-h-screen flex-col gap-8 bg-canvas p-6 text-ink" data-gallery-call-ui>
      {show("1") && (
        <section data-gallery-item="1" className="w-[280px] rounded-2xl bg-sidebar py-2">
          {sidebarBots.map((bot) => (
            <SidebarRow
              key={bot.id}
              bot={bot}
              preview={bot.id === calling.id ? "On the line…" : "Last note about the board"}
              forceStartedAt={bot.id === calling.id ? Date.now() - 11_000 : undefined}
            />
          ))}
        </section>
      )}
      {show("2") && (
        <section data-gallery-item="2" className="flex items-start">
          <LiveCallRowPill botId={calling.id} forceStartedAt={Date.now() - 11_000} />
        </section>
      )}
      {show("3") && (
        <section data-gallery-item="3" className="relative mx-auto w-full max-w-[720px] rounded-2xl border border-hairline bg-panel p-4">
          <div className="flex items-center justify-center gap-2">
            <div className={CHAT_PILL_CLASS}>
              <BotAvatar bot={viewing} size={CHAT_PILL_AVATAR_PX} animated={false} forward={false} trackPointer={false} />
              <PillName name={viewing.name} label={viewing.title} className={CHAT_PILL_TEXT_CLASS} />
            </div>
            <LiveCallChip currentBotId={viewing.id} onOpen={() => {}} forceStartedAt={Date.now() - 16_000} />
          </div>
          <p className="mt-8 text-center text-[13px] text-ink-tertiary">Transcript of Quasar while Nova is on a call</p>
        </section>
      )}
      {show("4") && (
        <section data-gallery-item="4" className="flex items-start">
          <LiveCallChip currentBotId={viewing.id} onOpen={() => {}} forceStartedAt={Date.now() - 20_000} />
        </section>
      )}
      {show("5") && (
        <section data-gallery-item="5" className="mx-auto w-full max-w-[480px]">
          <VoiceModeBar
            bot={calling}
            call={call}
            state={state}
            heard=""
            note={null}
            refusal={null}
            transcript={transcript}
            onRetry={() => {}}
            onEnd={() => {}}
            startedAt={Date.now() - 42_000}
            defaultPanel={panel}
            galleryVoices={[
              { id: "ara", label: "Ara", description: "Warm, clear" },
              { id: "eve", label: "Eve", description: "Bright, quick" },
              { id: "leo", label: "Leo", description: "Deep, calm" },
              { id: "rex", label: "Rex", description: "Steady, low" },
              { id: "sal", label: "Sal", description: "Soft, even" },
              { id: "gork", label: "Gork", description: "Playful tone" },
            ]}
          />
        </section>
      )}
    </div>
  );
}

const storeValue = {
  state: { ...initialState, bots: sidebarBots, selectedId: viewing.id },
  dispatch: () => {},
  flushBotPatches: async () => null,
  refreshInstances: async () => {},
  refreshModels: async () => {},
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BotEditorStore value={storeValue as never}>
      <Shell />
    </BotEditorStore>
  </StrictMode>,
);
