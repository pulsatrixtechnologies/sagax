import { PanelRight } from "lucide-react";
import { CIRCLE_BUTTON } from "@/lib/circle-button";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import type { CSSProperties, Dispatch, HTMLAttributes, ReactNode } from "react";
import { downloadBotZip, showBotZipExport } from "@/lib/bot-zip";
import { splitBesideMain } from "@/lib/split-view";
import { CallOverlay } from "../CallView";
import { ExportTranscriptMenu } from "../ExportTranscriptMenu";
import { TaskPicker } from "../TaskPicker";
import { LiveCallChip } from "../LiveCallPill";
import { WatchScreenButton } from "../WatchScreenButton";
import { useConversationHeader } from "@/lib/conversation-header";
import { useSidebarViewport } from "@/lib/sidebar-preferences";
import { useStoreSelector } from "@/state/store-selector";
import { openBotThread, startNewTopic, type Action, type Bot, type ConfigStatus, type Message } from "@/state/store";
import type { SideChat } from "./sideChat";
import { ChatHeaderBar } from "@/components/ChatHeaderBar";
import { ChatPinnedPages } from "@/components/ChatPinnedPages";
import { useWebPanels } from "@/lib/web-panel-preferences";
import { UiMovable, uiMovableTag, useUiCustomize, useUiZoneProps } from "@/components/ui-customize";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { useSyncExternalStore } from "react";
import {
  conversationHeaderControlOrder,
  conversationHeaderTitleVisible,
} from "@/lib/ui-layout/conversation-header-order";
import type { EffectivePlace } from "@/lib/place";
import { useScreenPanelOpen } from "@/lib/screen-panel";

/** #6992: whether this chat is drawn in a bot's window of its own
 * (BotChatWindow). `artifactWindowSelf` is exposed by that window's preload
 * (electron/artifact-window-preload.cjs); the preload runs before the page,
 * so the answer never changes during the window's life and no subscription
 * is needed. */
function usePoppedOutWindow(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => typeof window !== "undefined" && (window as { artifactWindowSelf?: unknown }).artifactWindowSelf !== undefined,
    () => false,
  );
}

/** Call overlay strip and the floating bot-pill header (or a side header). */
export function ChatViewHeader({
  side,
  bot,
  state,
  dispatch,
  botPill,
  chatHeader,
  headerDragProps,
  headerNoDragStyle,
  controlsShiftStyle,
  macInset,
  browser,
  panelOpen,
  pillPanelOpen,
  onTogglePanel,
  showInspector,
  advanced,
  remoteClient,
  showThreads,
  confidential,
  messages,
  dataItem,
  place,
  liveTools,
}: {
  side?: SideChat;
  bot: Bot;
  state: {
    config: ConfigStatus | null | undefined;
    inspectorOpen: boolean;
  };
  dispatch: Dispatch<Action>;
  botPill: ReactNode;
  chatHeader: ReactNode;
  headerDragProps: Record<string, unknown>;
  headerNoDragStyle: CSSProperties;
  controlsShiftStyle: CSSProperties | undefined;
  macInset: boolean;
  browser: boolean;
  panelOpen: boolean;
  pillPanelOpen: boolean;
  onTogglePanel: () => void;
  showInspector: boolean;
  advanced: boolean;
  remoteClient: boolean;
  showThreads: boolean;
  confidential: boolean;
  messages: Message[];
  dataItem: unknown;
  place: EffectivePlace;
  liveTools: ReadonlySet<string>;
}) {
  const bots = useStoreSelector((current) => current.bots);
  const poppedOut = usePoppedOutWindow();
  const conversationHeader = useConversationHeader();
  const sidebarViewport = useSidebarViewport();
  // Re-render when the Screen panel opens or closes so Watch hides itself.
  useScreenPanelOpen();
  // Only mount the start slot when a page is pinned, so an empty wrapper
  // does not push the title (#5463).
  const pinnedPages = useWebPanels();
  const uiCustomize = useUiCustomize();
  const storedLayout = useUiLayout();
  const headerZone = uiCustomize.active
    ? uiCustomize.draft.zones.conversationHeader
    : storedLayout.zones.conversationHeader;
  const titleVisible = conversationHeaderTitleVisible(headerZone);
  const controlOrder = conversationHeaderControlOrder(headerZone);
  // #5985: on the automatic rail and the drawer the reference keeps the
  // centred pill with one round control at its right (the bot panel). Export,
  // tasks and Watch stay on the wide layout.
  const narrowHeader = sidebarViewport !== "wide";

  const headerZoneProps = useUiZoneProps("conversationHeader");
  const wrapControl = (id: string, node: ReactNode): ReactNode => {
    if (!node) return null;
    // Outside the mode, the span this row always drew, so its gaps stay put
    // (a control that draws nothing still holds its place); it only wears
    // the two ids the right click reads (M-20261129-029).
    if (!uiCustomize.active) return <span key={id} {...uiMovableTag("conversationHeader", id)}>{node}</span>;
    return (
      <UiMovable
        key={id}
        zoneId="conversationHeader"
        id={id}
        label={t(`ui.customize.item.${id}` as LocaleKey)}
      >
        {node}
      </UiMovable>
    );
  };

  const botPanelButton = !remoteClient ? (
    <button
      type="button"
      data-chat-bot-panel
      aria-expanded={pillPanelOpen}
      onClick={onTogglePanel}
      aria-label={pillPanelOpen ? t("chat.closePanel") : t("chat.openPanel")}
      title={pillPanelOpen ? t("chat.closePanel") : t("chat.openPanel")}
      className={cn(CIRCLE_BUTTON, pillPanelOpen && "bg-circle-hover")}
    >
      <PanelRight size={18} strokeWidth={1.75} aria-hidden="true" />
    </button>
  ) : null;

  const exportMenu = !narrowHeader && (!panelOpen || !showThreads) ? (
    <ExportTranscriptMenu
      title={bot.name}
      messages={messages}
      botName={bot.name}
      onExportBot={showBotZipExport(state.config, bot) ? () => downloadBotZip(bot.id, { conversations: false, sharing: false }) : undefined}
      confidential={confidential}
      {...(!remoteClient && showInspector && advanced ? { onToggleInspector: () => dispatch({ type: "toggleInspector" }), inspectorOpen: state.inspectorOpen } : {})}
      {...(dataItem ? { data: dataItem as never } : {})}
      onSplit={(edge) => splitBesideMain(showThreads ? { kind: "bot", botId: bot.id, threadId: bot.threadId } : { kind: "bot", botId: bot.id }, edge)}
      {...(!showThreads ? { onClearChat: () => startNewTopic(dispatch, bot), clearChatKey: bot.id } : {})}
    />
  ) : null;

  const openLiveCall = (botId: string, threadId: string) => {
    const target = bots.find((candidate) => candidate.id === botId);
    if (target) openBotThread(dispatch, target, threadId, showThreads);
  };
  // Listening stays a narrow-window chip; a voice/Live call with another bot
  // floats next to the header pill on every width (#5982).
  const liveCall = (
    <>
      <LiveCallChip variant="listening" currentBotId={bot.id} onOpen={openLiveCall} />
      <LiveCallChip currentBotId={bot.id} onOpen={openLiveCall} />
    </>
  );

  const watchScreen = !narrowHeader && !side ? (
    <WatchScreenButton messages={messages} liveTools={liveTools} place={place} />
  ) : null;

  const tasks = narrowHeader ? null : <TaskPicker bot={bot} />;

  const controlById: Record<string, ReactNode> = {
    botPanel: botPanelButton,
    exportMenu,
    liveCall,
    tasks,
  };

  // The title wears its id outside the mode too (no box of its own there), so
  // a right click on it holds the title, not the whole header (M-20261129-029).
  const centerNode = !titleVisible || !chatHeader
    ? null
    : (
        <UiMovable
          zoneId="conversationHeader"
          id="title"
          label={t("ui.customize.item.title")}
        >
          {chatHeader}
        </UiMovable>
      );

  return (
    <>
      {/* The older call mode covers the thread while the bot is on the line;
          a voice mode call docks at the top of the banner stack below */}
      {!side && <>
      <CallOverlay bot={bot} />
      {/* #6992: not in a bot's window of its own. The strip reserves the
          title bar's band for the sidebar's logo row and Pulsatrix Light's
          navy band; this window has neither, and its title bar already pads
          past the traffic lights (`.bot-chat-window[data-inset]`, 84px). */}
      {(macInset || browser) && !poppedOut && <div className="content-topbar-strip" />}
      </>}
      {/* Header */}
      {side ? (typeof side.header === "function" ? side.header(side.panel ? botPill : null) : side.header) : <ChatHeaderBar
        {...(headerDragProps as HTMLAttributes<HTMLDivElement>)}
        // The person's choice (Settings > Appearance > Conversation, #4536):
        // the centred pill (the default), or a plain title at the top left of
        // this bar, on the bar's own ground, which hides whatever scrolls
        // there. The transcript keeps its room under the bar either way.
        align={conversationHeader === "title" ? "start" : "center"}
        // Pinned published pages (#5463): chips on the left of the top bar,
        // separate from Library pin / favorite.
        start={pinnedPages.length > 0 ? <ChatPinnedPages /> : undefined}
        // @container/chathead lets the chips on the right fold to icon
        // bubbles when the column is narrow. Pulsatrix Light makes it
        // `relative`.
        center={centerNode}
        centerStyle={headerNoDragStyle}
        // The zone a right-click menu names (M-20261129-029). After the drag
        // props, so the header's drag contract reads exactly as it did.
        {...headerZoneProps}
      >
        <div
          data-chathead-controls
          className="flex shrink-0 items-center gap-2 @max-[30rem]/chathead:ml-auto @max-[30rem]/chathead:flex-wrap @max-[30rem]/chathead:justify-end @min-[30rem]/chathead:col-start-3 @min-[30rem]/chathead:justify-self-end"
          // The caption buttons sit over the header's right end; drop this
          // icon row 16px (visual only — the header keeps its height) so the
          // buttons clear the 26px overlay while the rest of the layout stays.
          style={controlsShiftStyle}
        >
          {watchScreen}
          {controlOrder.map((id) => wrapControl(id, controlById[id] ?? null))}
        </div>
      </ChatHeaderBar>}
    </>
  );
}
