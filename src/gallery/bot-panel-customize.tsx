/** Gallery for the bot panel's sections and buttons and the message bar's Stop,
 * hidden and moved by the person (M-20261203-037): the real BotSettingsDialog
 * beside a conversation column whose message bar draws the real Stop button
 * and the real slots of the layout, inside the real Customize mode and its
 * Save / Cancel / Reset bar. Synthetic data only, the server answered by a
 * fetch stub. Not shipped in the app.
 * ?state=default|edit|after  default: today's layout, a turn running;
 *   edit: the Customize mode open; after: Computer and Voice chat hidden,
 *   Suggested moved to the top, the message bar's Stop hidden.
 * &panel=0 (the conversation column alone) &skin=<id>&lang=<code>&width=<px> */
import { StrictMode, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { AudioLines, Paperclip } from "lucide-react";

import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import { loadLocale, t } from "../lib/i18n";
import { BotEditorStore, initialState, type Bot } from "../state/store";
import { BotSettingsDialog } from "../components/BotSettingsDialog";
import { ConfirmProvider } from "../components/ConfirmProvider";
import { UiCustomizeChrome, UiCustomizeProvider, useUiCustomize, useUiZoneProps } from "../components/ui-customize";
import { ComposerMovable, useComposerCustomize, useComposerCustomizeLayout } from "../components/Composer.tsx-parts/ComposerCustomize";
import { ComposerStopButton } from "../components/Composer.tsx-parts/ComposerActionBar";
import { COMPOSER_PILL } from "../components/Composer.tsx-parts/ComposerEditor";
import { ComposerMicButton, ComposerSendButton, SECONDARY_CIRCLE } from "../components/ComposerControls";
import { ComposerVoiceButton } from "../components/ComposerVoiceButton";
import { composerBarSlots, type ComposerBarItem } from "../lib/composer-bar-layout";
import { hideInZone } from "../lib/ui-layout/draft";
import { stepInList } from "../lib/ui-layout/bot-panel-order";
import { defaultUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "../lib/ui-layout/preference";
import { BOT_PANEL_SECTION_IDS } from "../lib/ui-layout/types";
import type { Routine } from "../../shared/routines";
import "../styles.css";

Object.assign(globalThis, { __APP_VERSION__: "0.8.190", __BASE_VERSION__: "0.26.0" });

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
const lang = params.get("lang") ?? "fr";
await loadLocale(lang);
const fr = lang === "fr";
const width = Number(params.get("width") ?? 1280);
const state = params.get("state") ?? "default";
const showPanel = params.get("panel") !== "0";

resetUiLayoutStoreForTests();
let seed = defaultUiLayout();
if (state === "after") {
  seed = hideInZone(seed, "botPanelSections", "computer");
  seed = hideInZone(seed, "botPanelSections", "voiceChat");
  seed = stepInList(seed, "botPanelSections", "suggestions", -1, BOT_PANEL_SECTION_IDS);
  seed = hideInZone(seed, "composerBar", "stop");
}
setUiLayout(seed);

const NOW = Date.now();
const H = 3_600_000;
const bot = {
  id: "osprey", threadId: "t-osprey", name: "Osprey", title: fr ? "Recherche" : "Research",
  description: "", notifications: true, color: "green", unread: false, mascotLook: { character: "shape" },
  messages: [], tasks: [], computer: "local", modelSelection: { instanceId: "x", model: "x" },
} as unknown as Bot;
const routine = (id: string, name: string, expression: string, offset: number): Routine => ({
  id, name, prompt: "Report", target: "bot", botId: "osprey", runOn: "cloud", enabled: true,
  schedule: { type: "cron", expression, timeZone: "America/Toronto" }, durationMinutes: 30, nextRunAt: NOW + offset, createdAt: 1, updatedAt: 1,
} as Routine);
const routines = [
  routine("r-morning", fr ? "Résumé du matin" : "Morning summary", "30 8 * * 1-5", H),
  routine("r-tickets", fr ? "Revue des billets ouverts" : "Open tickets review", "0 * * * *", 2 * H),
];

const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
window.fetch = ((input: RequestInfo | URL) => {
  const url = String(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (/\/task-list/.test(url)) return json({ tasks: [] });
  if (/\/team-work/.test(url)) return Promise.resolve(new Response("{}", { status: 404, headers: { "content-type": "application/json" } }));
  if (/\/activity/.test(url)) return json({ items: [], subagents: [], launchedAgents: [] });
  if (/\/overview/.test(url)) return json({ setup: [] });
  if (/\/files/.test(url)) return json({ files: [] });
  if (url.includes("/api/artifacts")) return json({ artifacts: [] });
  if (url.includes("/api/pages")) return json({ pages: [] });
  return json({});
}) as typeof fetch;
(window as unknown as { EventSource: unknown }).EventSource = class { close() {} addEventListener() {} removeEventListener() {} onmessage = null; onerror = null; onopen = null; readyState = 0; };

/** The message bar: the real slots of the layout, the real Stop and the real
 * movable wrapper; a turn runs, so Stop shows unless the person hid it. */
function MessageBar() {
  const { layout, placement } = useComposerCustomizeLayout();
  const customize = useComposerCustomize();
  const slots = composerBarSlots(layout, placement);
  const node = (id: ComposerBarItem): ReactNode => {
    const inner = id === "plus"
      ? <button type="button" data-composer-plus="" className={SECONDARY_CIRCLE} aria-label="+"><Paperclip size={16} aria-hidden="true" /></button>
      : id === "stop" ? <ComposerStopButton onStop={() => undefined} />
      : id === "model" ? <span className="rounded-full px-2 py-1 text-[13px] text-ink-secondary">Auto</span>
      : id === "usage" ? null
      : (
        <ComposerVoiceButton
          engine="xai"
          dictation={<ComposerMicButton onClick={() => undefined} engine="xai" shortcut="Cmd+D" />}
          conversation={<button type="button" aria-label="Voice" className={SECONDARY_CIRCLE}><AudioLines size={16} aria-hidden="true" /></button>}
        />
      );
    if (!inner) return null;
    return <ComposerMovable key={id} id={id} customizing={customize.customizing} api={customize}>{inner}</ComposerMovable>;
  };
  return (
    <div data-gallery-message-bar="" {...useUiZoneProps("composerBar")} className="w-full max-w-[720px]">
      <div className={COMPOSER_PILL}>
        <div data-composer-row="" className="flex items-end gap-1">
          <div className="composer-band flex items-center gap-2">{slots.left.map(node)}</div>
          <div className="min-h-6 flex-1 px-1 py-1.5 text-[14px] text-ink-tertiary">{t("composer.placeholder.bot", { name: bot.name })}</div>
          <div data-composer-actions="" className="composer-band flex items-center gap-2">
            {slots.right.map(node)}
            <ComposerSendButton onClick={() => undefined} disabled tone={null} queued label="Send" title="Send" />
          </div>
        </div>
      </div>
    </div>
  );
}

function Scene() {
  const ui = useUiCustomize();
  useEffect(() => {
    if (state === "edit") ui.begin();
    // once, as the person opening the mode
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      data-gallery-sample=""
      data-ui-customize={ui.active ? "1" : undefined}
      data-ui-jiggle-frame={ui.active ? "1" : undefined}
      className="relative flex h-[860px] bg-app text-ink"
      style={{ width }}
    >
      <div data-gallery-conversation="" className="flex min-w-0 flex-1 flex-col justify-between bg-panel p-6 text-[13px] text-ink-secondary">
        <span>{fr ? "Conversation (galerie) : une réponse est en cours." : "Conversation (gallery): a reply is running."}</span>
        <MessageBar />
      </div>
      {showPanel && <BotSettingsDialog bot={bot} />}
    </div>
  );
}

function Gallery() {
  const store = {
    state: { ...initialState, bots: [bot], groups: [], routines, routineRuns: [], routinesLoadState: "ready", selectedId: "osprey", settingsOpen: true, config: null,
      instances: [{ instanceId: "x", displayName: "Fixture", engineId: "fixture", models: { options: [{ id: "x", label: "Fixture" }] }, snapshot: { authenticated: true, installed: true } }] },
    dispatch: () => {},
    flushBotPatches: () => Promise.resolve(bot),
  } as never;
  return (
    <BotEditorStore value={store}>
      <ConfirmProvider>
        <UiCustomizeProvider>
          <Scene />
          <UiCustomizeChrome jiggleFrame />
        </UiCustomizeProvider>
      </ConfirmProvider>
    </BotEditorStore>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Gallery />
  </StrictMode>,
);
