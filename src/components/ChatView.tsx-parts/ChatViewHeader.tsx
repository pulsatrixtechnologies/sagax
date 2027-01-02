import { FocusToggle } from "../FocusPins";
import { useThreadsMode } from "@/lib/thread-preferences";
import { useDesktopStrip } from "../DesktopCapabilities";
import { ArrowLeft, ArrowRight, PanelRightClose, PanelRightOpen, PanelRight } from "lucide-react";
import { Settings as PanelGear } from "lucide-react";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { CIRCLE_BUTTON, CIRCLE_ICON, CIRCLE_LABEL_BUTTON } from "@/lib/circle-button";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { useLayoutEffect, useRef, useState, type CSSProperties, type Dispatch, type HTMLAttributes, type ReactNode } from "react";
import { downloadBotZip, showBotZipExport } from "@/lib/bot-zip";
import { splitBesideMain, useSplitPaneShown } from "@/lib/split-view";
import { CallOverlay } from "../CallView";
import { ExportTranscriptMenu, type ExportTranscriptMenuProps } from "../ExportTranscriptMenu";
import { BREADCRUMB_MENU, BreadcrumbTitle } from "./BreadcrumbTitle";
import { TaskPicker } from "../TaskPicker";
import { CallReducedPill, HeaderCallChips } from "../LiveCallPill";
import { CallHeaderLock } from "../CallHeaderLock";
import { LiveCall } from "../voice-mode/LiveCall";
import { useOnCall } from "@/lib/call";
import { useCallBarFolded } from "@/lib/voice-mode/call-bar-fold";
import { setCallBarColumnPx, useCallBarFitsHeader } from "@/lib/voice-mode/call-bar-fit";
import { useCallSettings } from "@/lib/voice-mode/call-settings";
import { WatchScreenButton, watchScreenPlace } from "../WatchScreenButton";
import { useConversationHeader } from "@/lib/conversation-header";
import { moveReadingPlace, readingTop } from "@/lib/reading-place";
import { useSidebarViewport } from "@/lib/sidebar-preferences";
import { useStoreSelector } from "@/state/store-selector";
import { openBotThread, startNewTopic, type Action, type Bot, type ConfigStatus, type Message } from "@/state/store";
import type { SideChat } from "./sideChat";
import { CHAT_HEADER_BAR_PX, ChatHeaderBar, HEADER_CONTROLS_RESERVE_PAD_PX, HEADER_CONTROLS_RESERVE_VAR } from "@/components/ChatHeaderBar";
import { ProjectConversationTitle } from "@/components/projects/ProjectConversationTitle";
import { ChatSharePill, chatShareOffered, chatShareState } from "@/components/bot-profile/ShareBotButton";
import { ChatPinnedPages } from "@/components/ChatPinnedPages";
import { DOTS_BAR_BUTTON, DotsBarActions, DotsProfileButton, DotsThreadHead, useDotsThreadHead } from "../DotsThread";
import { useWebPanels } from "@/lib/web-panel-preferences";
import { UiMovable, uiMovableTag, useUiCustomize, useUiZoneProps } from "@/components/ui-customize";
import { useUiLayout } from "@/lib/ui-layout/preference";
import {
  conversationHeaderControlOrder,
  conversationHeaderHidden,
  conversationHeaderTitleVisible,
} from "@/lib/ui-layout/conversation-header-order";
import type { EffectivePlace } from "@/lib/place";
import { openScreenPanel, useScreenPanelOpen } from "@/lib/screen-panel";

/** #9989: the room the Customize mode's title needs to stay readable (grip,
 * avatar, a dozen letters and Hide). With less than this between the start
 * slot and the controls, the title takes a second row. */
const TITLE_MIN_PX = 240;

/** The header's zone as the window shows it: the Customize mode's draft
 * while it is open, else the saved layout (D-20261127-004). The header and
 * the page's pane, which holds the panel button in Claude's layout (lot
 * D3c), read it here. */
export function useConversationHeaderZone() {
  const uiCustomize = useUiCustomize();
  const storedLayout = useUiLayout();
  return uiCustomize.active ? uiCustomize.draft.zones.conversationHeader : storedLayout.zones.conversationHeader;
}

function clearTitleInsets(center: HTMLElement) {
  if (!center.style.left) return;
  center.style.removeProperty("left");
  center.style.removeProperty("right");
  center.style.removeProperty(HEADER_CONTROLS_RESERVE_VAR);
  center.style.removeProperty("--header-title-inset");
}
/** #9989: the header's measuring effect, kept out of ChatViewHeader to
 * hold the function-size guard: publishes the call-bar column width, the
 * controls' reserve, and the title's second row and insets as the bar
 * resizes. The second row floats: the bar keeps its normal slot. */
function useChatHeaderFit({
  headerRef,
  controlsRef,
  hideName,
  customizeActive,
  titleVisible,
  breadcrumb,
  side,
}: {
  headerRef: { current: HTMLDivElement | null };
  controlsRef: { current: HTMLDivElement | null };
  hideName: boolean;
  customizeActive: boolean;
  titleVisible: boolean;
  breadcrumb: boolean;
  side: SideChat | undefined;
}) {
  const normalHeight = useRef(CHAT_HEADER_BAR_PX);
  useLayoutEffect(() => {
    const element = headerRef.current;
    if (!element) return;
    const start = element.querySelector<HTMLElement>("[data-chat-header-start]");
    // The rows the bar gains float over the thread. A bar in the flow takes
    // them back with a margin; the thread gets as much room above its first
    // message, already scrolled past, so nothing moves and the messages
    // under the rows can still be reached by scrolling.
    const float = (extra = customizeActive ? element.offsetHeight - normalHeight.current : 0) => {
      const thread = element.parentElement?.querySelector("[data-transcript-viewport]");
      const before = parseFloat(element.style.marginBottom || "0");
      if (before === -extra) return;
      // The bar loses its rows before its margin follows: the pane is then
      // taller for a moment, and the browser pulls a thread near its end up.
      // Start from the last place read, or those rows would count twice.
      const top = thread ? readingTop(thread) + Math.max(0, extra) - Math.max(0, -before) : 0;
      element.style.marginBottom = extra ? `${-extra}px` : "";
      element.parentElement?.style.setProperty("--header-extra-rows", `${Math.max(0, extra)}px`);
      if (thread) moveReadingPlace(thread, top);
    };
    const publish = () => {
      const width = element.clientWidth;
      // #8498: at narrow widths the centered pill covered the right controls
      // (the "Private" chip hid under it). The bar carries the controls'
      // width so the pill's max width stops before them.
      const controls = controlsRef.current;
      const zoom = element.currentCSSZoom || 1;
      const reserve = controls ? Math.ceil(controls.getBoundingClientRect().width / zoom) + HEADER_CONTROLS_RESERVE_PAD_PX : 0;
      // Match ChatHeaderBar's centered 60% cap and reserve both edges
      // symmetrically. Keep measuring the same controls in either row.
      const left = Math.ceil((start?.getBoundingClientRect().width ?? 0) / zoom) + HEADER_CONTROLS_RESERVE_PAD_PX;
      if (width > 0) {
        const center = Math.min(width * 0.6, width - 2 * Math.max(left, reserve));
        setCallBarColumnPx(width, center);
      }
      const value = width > 0 && reserve > HEADER_CONTROLS_RESERVE_PAD_PX ? `${reserve}px` : "";
      if (element.style.getPropertyValue(HEADER_CONTROLS_RESERVE_VAR) !== value) {
        element.style.setProperty(HEADER_CONTROLS_RESERVE_VAR, value);
      }
      // #9989: in Customize mode the title and the controls each wear a grip
      // and a Hide button. The title keeps a readable room beside them, or
      // takes a second row of the bar when there is none.
      const centerEl = element.querySelector<HTMLElement>("[data-chat-header-center]");
      if (!customizeActive) normalHeight.current = element.offsetHeight;
      if (!centerEl) return;
      let secondRow = false;
      let insets: { left: number; right: number } | null = null;
      if (customizeActive && width > 0 && !hideName && centerEl.querySelector('[data-ui-movable="title"]')) {
        const style = getComputedStyle(element);
        const startWidth = Math.ceil((start?.getBoundingClientRect().width ?? 0) / zoom);
        // The row's real interval: what the padding, the start slot, the
        // controls and the 8px gaps around the title leave.
        const room = width - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
          - startWidth - (reserve - HEADER_CONTROLS_RESERVE_PAD_PX) - 16;
        secondRow = room < TITLE_MIN_PX;
        // A centered pill has only twice the wider side's reserve taken off;
        // when that is too little but the interval is not, it takes the
        // interval. Below 30rem the pill is in flow and has it already.
        if (!secondRow && centerEl.getAttribute("data-chat-header-align") === "center"
          && width >= 480 && width - 2 * Math.max(left, reserve) < TITLE_MIN_PX) {
          const barLeft = element.getBoundingClientRect().left;
          insets = { left: Math.ceil(((start?.getBoundingClientRect().right ?? barLeft) - barLeft) / zoom) + HEADER_CONTROLS_RESERVE_PAD_PX, right: reserve };
        }
      }
      // Use the free interval when a symmetric reserve would squeeze the
      // name. A pill already in the flex row shares that space naturally.
      if (!customizeActive && !hideName && width - 2 * Math.max(left, reserve) < TITLE_MIN_PX
        && centerEl.querySelector("[data-bot-header-pill]") && getComputedStyle(centerEl).position === "absolute") {
        const edge = element.getBoundingClientRect().left;
        insets = { left: start ? Math.ceil((start.getBoundingClientRect().right - edge) / zoom) + 8 : left, right: reserve };
      }
      element.toggleAttribute("data-title-second-row", secondRow);
      if (insets) {
        centerEl.style.left = `${insets.left}px`;
        centerEl.style.right = `${insets.right}px`;
        // The symmetric reserve term would go negative here; the insets
        // carry the real room, so the centered cap reads a zero reserve.
        centerEl.style.setProperty(HEADER_CONTROLS_RESERVE_VAR, "0px");
        centerEl.style.setProperty("--header-title-inset", `${insets.left + insets.right}px`);
      } else {
        clearTitleInsets(centerEl);
      }
      float();
    };
    publish();
    if (typeof ResizeObserver === "undefined") return;
    // Moving the bar changes the observed header height. Publish outside
    // observer delivery so the resize cannot feed back into the same frame.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      float(); // before this frame paints: it changes no observed size
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(publish);
    });
    // The mode's styles arrive with this attribute. Measure at once: a pane
    // seen lower for even one frame scrolls its thread (lib/bottom-follow.ts).
    const mode = new MutationObserver(publish);
    if (customizeActive) mode.observe(document.documentElement, { attributeFilter: ["data-ui-customize"] });
    observer.observe(element);
    if (start) observer.observe(start);
    const controls = controlsRef.current;
    if (controls) observer.observe(controls);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      mode.disconnect();
      element.style.removeProperty(HEADER_CONTROLS_RESERVE_VAR);
      element.removeAttribute("data-title-second-row");
      float(0);
      const centerEl = element.querySelector<HTMLElement>("[data-chat-header-center]");
      if (centerEl) clearTitleInsets(centerEl);
    };
    // customizeActive: entering or leaving the mode changes the controls'
    // width (each wears a grip), which is what #9989 measures here; a title
    // hidden or restored, or another layout, may not resize anything.
  }, [side, hideName, customizeActive, titleVisible, breadcrumb]);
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
  panelInPane = false,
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
  /** The open page's pane draws the bot panel's button (Claude's layout, lot D3c). */
  panelInPane?: boolean;
}) {
  const bots = useStoreSelector((current) => current.bots);
  const onCallId = useOnCall();
  const callFolded = useCallBarFolded();
  const pushToTalk = useCallSettings().input === "push";
  const fitsHeader = useCallBarFitsHeader(pushToTalk);
  const onThisCall = !side && onCallId === bot.id;
  const hideName = onThisCall && !callFolded;
  // The bar stays the header center when the column can hold it. Otherwise
  // the dock draws it on its own row, and this header does not mount a
  // second LiveCall. Folded, the shortcuts stay here.
  const barInHeader = hideName && fitsHeader;
  const callHostHere = onThisCall && (callFolded || fitsHeader);
  // Read before the measuring effect below, which watches this mode (#9989).
  const uiCustomize = useUiCustomize();
  const headerRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  // Claude's layout (lot D3b): "bot / thread" and "…" at the top left, on a hairline
  const breadcrumb = useInterfaceLayout().top === "breadcrumb" && !side;
  const headerZone = useConversationHeaderZone();
  const titleVisible = conversationHeaderTitleVisible(headerZone);
  const [sharing, setSharing] = useState(false);
  useChatHeaderFit({ headerRef, controlsRef, hideName, customizeActive: uiCustomize.active, titleVisible, breadcrumb, side });
  const conversationHeader = useConversationHeader();
  // Dots (lot D5b, DotsThread.tsx): the dot at the head of its thread, its bar's own buttons
  const threadHead = useDotsThreadHead();
  const sidebarViewport = useSidebarViewport();
  // Re-render when the Screen panel opens or closes so Watch hides itself.
  useScreenPanelOpen();
  // Only mount the start slot when a page is pinned, so an empty wrapper
  // does not push the title (#5463).
  const pinnedPages = useWebPanels();
  const pinned = pinnedPages.length > 0 && !breadcrumb ? <ChatPinnedPages /> : undefined;
  const controlOrder = conversationHeaderControlOrder(headerZone);
  // #5985: on the automatic rail and the drawer the header keeps no Watch
  // button and no task picker. #10022: its "…" stays, and holds both.
  const narrowHeader = sidebarViewport !== "wide";
  const splitShown = useSplitPaneShown();

  const headerZoneProps = useUiZoneProps("conversationHeader");
  const wrapControl = (id: string, node: ReactNode, narrowOnly = false): ReactNode => {
    if (!node && (uiCustomize.active || id !== "liveCall")) return null;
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
        className={narrowOnly ? "md:hidden" : undefined}
      >
        {node}
      </UiMovable>
    );
  };

  // The layout's panel icon (lot D6, #8351): the grok layout's gear, as the
  // reference's header draws it; the same button, action and label.
  const panelGear = useInterfaceLayout().panelIcon === "gear";
  const desktop = useDesktopStrip() && !side;
  // The back/forward pair at the head (#9513): a hideable component of this
  // zone, fixed at the head (it hides, it does not move). Hidden, the header
  // draws no arrows and no empty slot; the keyboard shortcuts and gestures
  // (useLayoutChords' conversation-back/forward events) keep working.
  const historyArrows = desktop && panelGear && !conversationHeaderHidden(headerZone, "historyArrows")
    ? wrapControl("historyArrows", <ConversationHistory />)
    : null;
  const labelled = desktop && !hideName && !panelGear && !breadcrumb && !threadHead;
  const PanelIcon = desktop && pillPanelOpen ? PanelRightClose : panelGear ? PanelGear : desktop ? PanelRightOpen : PanelRight;
  const panelLabel = labelled ? t(pillPanelOpen ? "approval.applied.hideDetails" : "approval.applied.details")
    : t(pillPanelOpen ? "chat.closePanel" : "chat.openPanel");
  const botPanelButton = !remoteClient ? (
    <button
      type="button"
      data-chat-bot-panel
      aria-expanded={pillPanelOpen}
      onClick={onTogglePanel}
      aria-label={panelLabel}
      title={panelLabel}
      className={cn(labelled ? CIRCLE_LABEL_BUTTON : CIRCLE_BUTTON, pillPanelOpen && "bg-circle-hover")}
    >
      <PanelIcon {...CIRCLE_ICON} aria-hidden="true" />
      {labelled && <span className="@max-[26rem]/chathead:hidden">{panelLabel}</span>}
    </button>
  ) : null;

  // #9816: History opens the run log already narrowed to this bot.
  const openRunHistory = () => dispatch({ type: "showRoutines", section: "logs", botId: bot.id });
  const conversationMenu = (extra: Partial<ExportTranscriptMenuProps> = {}) => (
    <ExportTranscriptMenu
      title={bot.name}
      messages={messages}
      source={bot}
      botName={bot.name}
      onExportBot={showBotZipExport(state.config, bot) ? () => downloadBotZip(bot.id, { conversations: false, sharing: false }) : undefined}
      confidential={confidential}
      followUp={{
        minutes: bot.tasks?.find((task) => task.threadId === bot.threadId)?.followUpMinutes ?? 0,
        save: (followUpMinutes) => dispatch({ type: "updateTask", botId: bot.id, threadId: bot.threadId, patch: { followUpMinutes } }),
      }}
      {...(!remoteClient && showInspector && advanced ? { onToggleInspector: () => dispatch({ type: "toggleInspector" }), inspectorOpen: state.inspectorOpen } : {})}
      {...(dataItem ? { data: dataItem as never } : {})}
      {...(splitShown ? { onSplit: (edge: "right" | "bottom") => splitBesideMain(showThreads ? { kind: "bot", botId: bot.id, threadId: bot.threadId } : { kind: "bot", botId: bot.id }, edge) } : {})}
      {...(!showThreads ? { onClearChat: () => startNewTopic(dispatch, bot), clearChatKey: bot.id } : {})}
      history={{ onOpen: openRunHistory }}
      {...(threadHead ? { className: DOTS_BAR_BUTTON } : {})}
      {...extra}
    />
  );
  const grouped = desktop || hideName;
  const groupedMenu = grouped && controlOrder.includes("exportMenu");
  const picker = useThreadsMode() === "header" && controlOrder.includes("tasks");
  // The "…" that also holds what the header has no room for: a desktop call or
  // strip, and a narrow window (#10022). Claude's crumb draws its own, and
  // takes the Watch row there too.
  const foldingMenu = groupedMenu || (narrowHeader && !breadcrumb && controlOrder.includes("exportMenu"));
  const watchPlace = foldingMenu || (narrowHeader && breadcrumb) ? watchScreenPlace(messages, liveTools, place) : null;
  const watchRow = watchPlace ? { watch: { label: t("chat.watchScreen"), onOpen: () => openScreenPanel(watchPlace) } } : {};
  const access = chatShareState(bot);
  // On a phone the existing menu owns Share so the pin pill leaves room for the title.
  const phonePins = sidebarViewport === "phone" && !uiCustomize.active && controlOrder.includes("focusPins");
  const callShare = ((hideName && groupedMenu) || (phonePins && foldingMenu)) && chatShareOffered(bot, state.config);
  const dotsPins = threadHead && !uiCustomize.active && controlOrder.includes("focusPins") && controlOrder.includes("exportMenu");
  const exportMenu = foldingMenu || dotsPins ? conversationMenu({
    ...(callShare ? { share: { label: access.label, icon: <access.Icon size={16} />, onOpen: () => setSharing(true) } } : {}),
    ...watchRow,
    ...(picker ? { taskBot: bot, tasksFirst: controlOrder.indexOf("tasks") < controlOrder.indexOf("exportMenu") } : {}),
    ...(threadHead && (groupedMenu || dotsPins) ? { extraActions: (close: () => void) => <>
      {dotsPins && <FocusToggle closeMenu={close} />}
      {groupedMenu && <DotsBarActions bot={bot} controls={null} closeMenu={close} />}
    </> } : {}),
  }) : !breadcrumb && (!panelOpen || !showThreads) ? conversationMenu() : null;
  // The title's "…" is the same menu: hidden in the header's zone, it leaves
  // the title too (D-20261127-004), and the share pill keeps its own place.
  const crumbMenu = !desktop && breadcrumb && controlOrder.includes("exportMenu");

  const openLiveCall = (botId: string, threadId: string) => {
    const target = bots.find((candidate) => candidate.id === botId);
    if (target) openBotThread(dispatch, target, threadId, showThreads);
  };
  // Listening stays a narrow-window chip; a voice/Live call with another bot
  // floats next to the header pill on every width (#5982).
  const liveCall = (
    <HeaderCallChips key="liveCall" currentBotId={bot.id} onOpen={openLiveCall}
      wrap={(chips, narrowOnly) => wrapControl("liveCall", chips, narrowOnly)} />
  );

  const watchScreen = (desktop || !narrowHeader) && !side ? (
    <WatchScreenButton messages={messages} liveTools={liveTools} place={place} />
  ) : null;

  const tasks = narrowHeader || breadcrumb || (uiCustomize.active && !picker) ? null : <TaskPicker bot={bot} />;

  const controlById: Record<string, ReactNode> = grouped ? {
    botPanel: (!threadHead || hideName || !titleVisible) && !panelInPane ? botPanelButton : null,
    exportMenu,
    tasks: !groupedMenu && picker ? <TaskPicker bot={bot} /> : null,
  } : threadHead
    // Dots (lot D5b): the profile is its panel button; no task picker in its bar
    ? { botPanel: <DotsProfileButton panelOpen={pillPanelOpen} onTogglePanel={onTogglePanel} />, exportMenu }
    // the open page's pane holds it (Claude's layout, lot D3c)
    : { botPanel: panelInPane ? null : botPanelButton, exportMenu, tasks };
  // The rail and reader cover this header at runtime. Their controls share
  // the same order in Customize, with the pin switch as the dividing point.
  if (uiCustomize.active) {
    controlById.pinRail = <span className="whitespace-nowrap text-xs text-ink">{t("ui.customize.item.pinRail")}</span>;
    controlById.threadReturn = <span className="whitespace-nowrap text-xs text-ink">{t("ui.customize.item.threadReturn")}</span>;
  }
  if (!dotsPins) controlById.focusPins = <FocusToggle />;
  const orderedControls = controlOrder.map((id) => id === "liveCall" ? liveCall : wrapControl(id, controlById[id] ?? null));

  // The title wears its id outside the mode too (no box of its own there), so
  // a right click on it holds the title, not the whole header (M-20261129-029).
  // During this bot's call the name leaves. The bar takes the center when it
  // fits; otherwise the dock owns the one LiveCall. Folded, the name returns
  // and LiveCall stays mounted so Hang up and the shortcuts live.
  const centerNode = !onThisCall && (!titleVisible || (!chatHeader && !(desktop && threadHead)))
    ? null
    : (
        <UiMovable
          zoneId="conversationHeader"
          id="title"
          label={t("ui.customize.item.title")}
          // #9989: in Customize mode the pill must give way at narrow widths:
          // min-w-0 lets the title truncate inside the room the controls
          // leave, instead of drawing over them.
          className="min-w-0"
        >
          {callHostHere ? <LiveCall bot={bot} /> : null}
          {hideName ? null : breadcrumb ? <BreadcrumbTitle bot={bot} config={state.config} menu={crumbMenu ? (share) => conversationMenu({ share, ...watchRow, className: BREADCRUMB_MENU }) : undefined} panelOpen={pillPanelOpen} onTogglePanel={onTogglePanel} remoteClient={remoteClient} /> : threadHead ? <DotsThreadHead bot={bot} panelOpen={pillPanelOpen} onOpen={onTogglePanel} passive={desktop && !controlOrder.includes("botPanel")} /> : <ProjectConversationTitle bot={bot}>{chatHeader}</ProjectConversationTitle>}
        </UiMovable>
      );

  const controls = <>
    {onThisCall ? <CallReducedPill bot={bot} /> : null}
    {hideName ? <CallHeaderLock bot={bot} /> : null}
    {/* In an expanded call, Share opens from the menu on either platform. */}
    {grouped ? <>
      {callShare ? <ChatSharePill bot={bot} config={state.config} anchor={controlsRef} open={sharing} onOpenChange={setSharing} />
        : desktop && <ChatSharePill bot={bot} config={state.config} />}
      {!groupedMenu && watchScreen}
      {orderedControls}
      {!groupedMenu && threadHead && <DotsBarActions bot={bot} controls={null} />}
    </> : threadHead ? <DotsBarActions bot={bot} controls={orderedControls} /> : <>
    {/* #8702: the crumb's "…" keeps its share row, and the pill holds the
        header's right too (the reference has Share upper right as well as on
        the menu); during a call the bar still owns the header (M-20261211-006). */}
    {onThisCall ? null : callShare ? <ChatSharePill bot={bot} config={state.config} anchor={controlsRef} open={sharing} onOpenChange={setSharing} />
      : !(phonePins && crumbMenu) && <ChatSharePill bot={bot} config={state.config} />}
    {watchScreen}
    {orderedControls}
    </>}
  </>;

  return (
    <>
      {/* The older call mode covers the thread while the bot is on the line;
          a voice mode call docks at the top of the banner stack below */}
      {!side && <>
      <CallOverlay bot={bot} />
      {(macInset || browser) && <div className="content-topbar-strip" />}
      </>}
      {/* Header */}
      {side ? (typeof side.header === "function" ? side.header(side.panel ? botPill : null) : side.header) : <ChatHeaderBar
        {...(headerDragProps as HTMLAttributes<HTMLDivElement>)}
        {...(hideName ? { "data-call-bar-place": barInHeader ? "header" : "flow" } : {})}
        // The person's choice (Settings > Appearance > Conversation, #4536):
        // the centred pill (the default), or a plain title at the top left of
        // this bar, on the bar's own ground, which hides whatever scrolls
        // there. The transcript keeps its room under the bar either way.
        align={!hideName && (breadcrumb || conversationHeader === "title") ? "start" : "center"}
        className={breadcrumb ? "border-b border-hairline [&>[data-chat-edge-fade]]:hidden" : undefined}
        // Pinned published pages (#5463): chips on the left of the top bar,
        // separate from Library pin / favorite.
        start={desktop && panelGear ? <>{historyArrows}{pinned}</> : pinned}
        // @container/chathead lets the chips on the right fold to icon
        // bubbles when the column is narrow. Pulsatrix Light makes it
        // `relative`.
        center={centerNode}
        // #10229: the breadcrumb sits in the flow, so the right controls
        // already take their own space beside it and no reserve is subtracted
        // (that reserve belongs to the centred title, out of the flow); the
        // 70% cap keeps the wider start-aligned room otherwise.
        centerStyle={breadcrumb ? { ...headerNoDragStyle, maxWidth: "70%" } : headerNoDragStyle}
        centerClassName={barInHeader ? "pointer-events-none w-full max-w-[min(420px,calc(100%-8rem))]"
          : conversationHeader === "title" || breadcrumb ? undefined : cn(
            "@max-[30rem]/chathead:static @max-[30rem]/chathead:min-w-0",
            // Give the title the space left after the name, so it truncates first.
            "@max-[30rem]/chathead:[&_[data-bot-header-label]]:flex-1",
            // In flow the controls already take their own space beside the pill.
            "@max-[30rem]/chathead:[--header-controls-reserve:0px]",
          )}
        startClassName={pinnedPages.length > 0 ? (conversationHeader === "title" ? "w-0 min-w-0 max-w-[46%] flex-1 overflow-hidden" : "max-w-none overflow-hidden") : undefined}
        // The zone a right-click menu names (M-20261129-029). After the drag
        // props, so the header's drag contract reads exactly as it did.
        {...headerZoneProps}
        ref={headerRef}
      >
        <div
          ref={controlsRef}
          data-chathead-controls
          className="flex shrink-0 items-center gap-2 @max-[30rem]/chathead:ml-auto @max-[30rem]/chathead:justify-end @min-[30rem]/chathead:col-start-3 @min-[30rem]/chathead:justify-self-end"
          // The caption buttons sit over the header's right end; drop this
          // icon row 16px (visual only — the header keeps its height) so the
          // buttons clear the 26px overlay while the rest of the layout stays.
          style={controlsShiftStyle}
        >
          {controls}
        </div>
      </ChatHeaderBar>}
    </>
  );
}

/** The back/forward pair at the head of the header (#9513). It keeps its own
 * flex row so the gap between the two buttons holds whether the wrapControl
 * span is a plain span, a display: contents box or a Customize-mode pill. */
function ConversationHistory() {
  const [available, setAvailable] = useState({ back: false, forward: false });
  useLayoutEffect(() => {
    const update = (event: Event) => setAvailable((event as CustomEvent<typeof available>).detail);
    window.addEventListener("conversation-history", update);
    window.dispatchEvent(new Event("conversation-history-request"));
    return () => window.removeEventListener("conversation-history", update);
  }, []);
  return (
    <span className="flex shrink-0 items-center gap-1">
      <button type="button" data-history-back="" disabled={!available.back} title={t("browser.nav.back")} aria-label={t("browser.nav.back")} className={cn(CIRCLE_BUTTON, "disabled:opacity-40")}
        onClick={() => window.dispatchEvent(new Event("conversation-back"))}>
        <ArrowLeft {...CIRCLE_ICON} />
      </button>
      <button type="button" data-history-forward="" disabled={!available.forward} title={t("browser.nav.forward")} aria-label={t("browser.nav.forward")} className={cn(CIRCLE_BUTTON, "disabled:opacity-40")}
        onClick={() => window.dispatchEvent(new Event("conversation-forward"))}>
        <ArrowRight {...CIRCLE_ICON} />
      </button>
    </span>
  );
}
