import { createPortal } from "react-dom";
import { useFullPage } from "@/lib/focus-pins";
import { shellFocusCover } from "@/lib/shell-facts";
import { useApprovalLayer } from "@/lib/approval-visibility";
import { useLayoutEffect, type Dispatch, type RefObject } from "react";
import { BotAvatar } from "../Avatar";
import { Composer, interruptTurnAction } from "../Composer";
import { ComposerWaitingOverlay, useComposerWaitingOverlay } from "../Composer.tsx-parts/ComposerWaitingOverlay";
import { PageBotStatus, pageBotStatusLine } from "../PageComposerParts";
import { PageSurface } from "../PageViewer";
import { pageOpenWindowAction } from "../PageOpenWindowItem";
import { closePagePanel, renameOpenPage } from "@/lib/open-page";
import { withPageContext } from "@/lib/composer-attachments";
import { keepReadPlace } from "@/lib/kept-read-place";
import type { PageContextRef } from "../../../shared/data-context";
import type { PageChatSurface } from "@/lib/page-chat-layout";
import { useInterfaceLayout } from "@/lib/interface-layout";
import type { PagePanelToggle } from "../PageTabParts";
import { isViewersPrimaryBot } from "@/lib/primary-bot";
import { viewerActorId } from "@/lib/viewer";
import { agentStateForBot, stateForBot } from "@/lib/mascot";
import { cn } from "@/lib/cn";
import type { Action, Bot, ConfigStatus, Message } from "@/state/store";
import { NewConversationInstead } from "./NewConversationInstead";
import { useEmptyBoxUp } from "./useEmptyBoxUp";

/** The in-place ask about a selected passage (#4099), as the person's
 * ordinary message in the bot's conversation: the page and the passage go in
 * its dataContext, and a sendId as the composer's own, so the message, its
 * page chip and the passage show in the chat at once (a busy bot queues it). */
export function pageAskSend(botId: string, text: string, page: PageContextRef): Action {
  const dataContext = withPageContext(undefined, text, { ...page, botId }, { botId });
  const sendId = crypto.randomUUID();
  keepReadPlace(sendId);
  return { type: "send", botId, text, sendId, ...(dataContext ? { dataContext } : {}) };
}

/** The in-place ask is offered only over this bot's own conversation, where
 * the person can write: a page they only read has no composer. */
export function pageAskOffered(canWrite: boolean | null | undefined, openBotId: string | undefined, botId: string): boolean {
  return canWrite !== false && (!openBotId || openBotId === botId);
}

/** Open page surface (stage cover or beside) with its optional docked composer. */
export function ChatViewPagePanel({
  bot,
  profile,
  state,
  dispatch,
  openPage,
  pageChatSurface,
  setPageChatSurface,
  pageChatWide,
  pageCover,
  composerDockRef,
  messages,
  latestPageVersion,
  canWrite,
  replyTo,
  clearReply,
  consumeReply,
  restoreReply,
  lastUserMessage,
  lastUserMessageHasAttachments,
  setEditingId,
  panel,
}: {
  bot: Bot;
  profile: Bot;
  state: { config: ConfigStatus | null | undefined };
  dispatch: Dispatch<Action>;
  openPage: {
    pageId: string;
    version?: number;
    title?: string;
    botId?: string;
    threadId?: string;
    openedAt?: number;
    onReturn?: () => void;
    artifact?: boolean;
  };
  pageChatSurface: PageChatSurface;
  setPageChatSurface: (surface: PageChatSurface) => void;
  pageChatWide: boolean;
  pageCover: boolean;
  composerDockRef: RefObject<HTMLDivElement | null>;
  messages: Message[];
  latestPageVersion: number | undefined;
  canWrite: boolean | null | undefined;
  replyTo: unknown;
  clearReply: () => void;
  consumeReply: () => unknown;
  restoreReply: (value: unknown) => void;
  lastUserMessage: Message | undefined;
  lastUserMessageHasAttachments: boolean;
  setEditingId: (id: string | null) => void;
  /** The bot panel, drawn at the pane's top right where the layout's page head is a tab (lot D3c). */
  panel?: PagePanelToggle;
}) {
  const full = useFullPage();
  useLayoutEffect(() => {
    const root = document.getElementById("root");
    if (!full || !root) return;
    const previous = root.inert;
    root.inert = true;
    return () => { root.inert = previous; };
  }, [full]);
  const pageOpens = useInterfaceLayout().page.opens;
  const waitingOverlay = useComposerWaitingOverlay();
  const emptyBoxUp = useEmptyBoxUp(bot, lastUserMessage, lastUserMessageHasAttachments, setEditingId);
  const approvalSlot = useApprovalLayer(pageCover ? 40 : 0);
  const onClose = () => {
    setPageChatSurface(pageOpens);
    if (openPage.onReturn) openPage.onReturn();
    else closePagePanel(openPage.pageId);
  };
  const footer = pageCover ? (
    <div
      ref={composerDockRef}
      data-composer-dock=""
      data-page-stage-chat="docked"
      className="pointer-events-none relative"
    >
      <ComposerWaitingOverlay targetRef={waitingOverlay.targetRef}>
        <div ref={approvalSlot} className="contents" />
      </ComposerWaitingOverlay>
      <div data-composer-waiting-gap="" className="relative flow-root">
        <PageBotStatus
          status={pageBotStatusLine(messages, bot.busy === true, openPage.openedAt ?? 0)}
          name={bot.name}
          avatar={<BotAvatar bot={bot} primary={isViewersPrimaryBot(bot, viewerActorId(state.config))} state={stateForBot({ ...bot, messages })} agentState={agentStateForBot({ ...bot, messages })} size={22} />}
          // D-20261204-015: the docked chat bar's Stop, on the line above it
          onStop={canWrite === false ? undefined : () => {
            const action = interruptTurnAction({ bot: profile }, profile.threadId);
            if (action) dispatch(action);
          }}
        />
      </div>
      {canWrite === false ? (
        <NewConversationInstead onNew={() => dispatch({ type: "newTask", botId: bot.id })} />
      ) : (
        <Composer
          key={bot.threadId}
          bot={profile}
          aboutPage={openPage.title}
          waitingOverlay={waitingOverlay.target}
          focusOnOpen={!openPage.onReturn}
          replyTo={replyTo as never}
          onClearReply={clearReply}
          onConsumeReply={consumeReply as never}
          onRestoreReply={restoreReply as never}
          onEditLast={emptyBoxUp}
        />
      )}
    </div>
  ) : undefined;
  const surface = (
    <div
      ref={shellFocusCover}
      data-approval-layer={pageCover ? "" : undefined}
      data-page-panel={openPage.pageId}
      data-page-surface-mode={pageChatSurface}
      className={cn(
        "flex min-h-0 min-w-0 flex-col bg-app",
        // Stage (default): cover the mounted chat (exact scroll on close).
        // Optional beside: fill the main frame; chat stays in the side column.
        full ? "fixed inset-0 z-[41]" : pageCover ? "absolute inset-0 z-[6]" : "relative z-auto order-1 flex-1",
      )}
    >
      {/* every page, one that refreshes itself included, in the one reader (D-20261211-001) */}
      <PageSurface
        key={openPage.pageId}
        pageId={openPage.pageId}
        {...(openPage.version !== undefined ? { version: openPage.version } : {})}
        initialTitle={openPage.title}
        {...(latestPageVersion !== undefined ? { latestVersion: latestPageVersion } : {})}
        onClose={onClose}
        backToThread={full}
        focusClose={full || Boolean(openPage.onReturn)}
        onChange={(next) => renameOpenPage(next.id, next.title)}
        className="h-full min-h-0 [container-type:size]"
        scrollEndInset={waitingOverlay.height}
        extraAction={pageOpenWindowAction(openPage)}
        // The optional side transcript (the reference's canvas chat pane) is
        // the conversation toggle in Options; the page still covers the chat
        // by default, and on a narrow host it can only cover it, so the
        // toggle is not drawn there (PageSurface hides it while disabled).
        chat={full ? undefined : {
          open: pageChatSurface !== "stage",
          disabled: !pageChatWide,
          onToggle: () => setPageChatSurface(pageChatSurface === "stage" ? "beside" : "stage"),
        }}
        // #4099: select text on the page and ask its bot about it, in place.
        // Only over this bot's own conversation, where the person can write;
        // the words go as their ordinary message there, with the page and the
        // passage, and the bot's new version is drawn in place.
        {...(pageAskOffered(canWrite, openPage.botId, bot.id) ? {
          ask: {
            avatar: <BotAvatar bot={bot} primary={isViewersPrimaryBot(bot, viewerActorId(state.config))} state={stateForBot({ ...bot, messages })} agentState={agentStateForBot({ ...bot, messages })} size={28} />,
            botName: bot.name,
            working: bot.busy === true,
            threadId: bot.threadId,
            onSend: (text: string, page: PageContextRef) => dispatch(pageAskSend(bot.id, text, page)),
          },
        } : {})}
        // The docked composer sits at the page's foot, on its ground with a
        // bot chat's bottom fade. Both frames keep the last row clear of it.
        footer={footer}
        panel={panel}
      />
    </div>
  );
  return full ? createPortal(surface, document.body) : surface;
}
