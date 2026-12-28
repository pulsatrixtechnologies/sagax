import { accountHoldGate, accountHoldKey } from "@/lib/account-hold-ui";
import { sendBlockStops } from "@/lib/send-state";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { useComposerCustomizeLayout } from "./ComposerCustomize";
import { allowsTool } from "../../../shared/tool-scope";
import { RESEARCH_TOOL_NAME } from "../../../shared/research";
import { useState, useCallback, useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import { track } from "@/lib/analytics";
import { clearChosenBrowserPage, questionKeepsItsWords, readChosenBrowserPage } from "@/lib/open-browser-page";
import { currentOpenPage } from "@/lib/open-page";
import { takePageCiteDraft } from "@/lib/page-cite-draft";
import { takeQuestionOtherText } from "@/lib/question-other-take";
import { type Action, type AppState, type Bot, type Group, type Message } from "@/state/store";
import { t } from "@/lib/i18n";
import { intakeWords } from "@/lib/intake-words";
import { consumeRetroCommand, retroSignal } from "@/lib/retro98";
import { reportAchievement } from "@/lib/achievements";
import {
  draftRevision,
  changeDraftAttachmentPending,
  failedComposerSends,
  useNetworkOnline,
  sendFailedUnanswered,
  restoredSendId,
  restoredRequestText,
  currentDraftText,
  type FailedComposerSend,
} from "@/lib/drafts";
import { releaseFailedSendRetry, reserveFailedSendRetry } from "@/lib/failed-send-keep";
import { buildFailedSendRetry, sendRefusalReason, type RetryRoute } from "@/lib/failed-send-retry";
import { viewerActorId } from "@/lib/viewer";
import { pathForFile } from "../ComposerAttachments";
import {
  clipboardHasImages,
  clipboardOtherFiles,
  composeMessage,
  dataContextFor,
  withPageContext,
  intakeFiles,
  isLongPaste,
  pastedTextFile,
  pastedTextNeedsFile,
  pasteAttachment,
  snapshotClipboardImages,
  type Attachment,
} from "@/lib/composer-attachments";
import { forgetAttachmentUploads, startAttachmentUpload } from "@/lib/attachment-uploads";
import { isStopIntent } from "../../../shared/stop-intent";
import { isFeedbackCommand } from "../../../shared/feedback";
import { useSendFeedback } from "@/lib/use-send-feedback";
import { dataWindowEnabled } from "@/lib/feature-flags";
import { pasteLinkEdit } from "@/lib/paste-link";
import { serializeThreadRefs, threadTokenFromPaste, threadTokenSpacing } from "@/lib/thread-refs";
import { goalSubcommandBlock } from "@/lib/composer-commands";
import { goalSubcommandFromComposer, goalTextFromComposer, type GoalSubcommand } from "@/lib/composer-goal";
import { pinnedQuestionAnswer } from "@/lib/pending-question";
import { parseLoopCommand, type LoopCommand } from "@/lib/composer-loop";
import { useRetroSkin } from "../RetroChromeHost";
import type { ComposerDraftSnapshot } from "./types";
import { useStoreSelector } from "@/state/store-selector";

export function useComposerSend({
  draftId,
  setText,
  attachments,
  setAttachments,
  editText,
  editAttachments,
  channelMode,
  setChannelMode,
  attachmentPending,
  imageTargetsSupport,
  textOnlyLine,
  locked,
  busy,
  canSteer,
  autoRoutesBusySend,
  sendBlock,
  sendState,
  bot,
  group,
  threadId,
  replyTo,
  onConsumeReply,
  onRestoreReply: _onRestoreReply,
  restoreDraft,
  addAttachments,
  dispatch,
  getState,
  config,
  threads,
  currentBotId,
  sendLabel,
  interruptTurn,
  runLoopCommand,
  runGoalSubcommand,
  runTypedAppCommand,
  goalStatus,
  inputRef,
  setCaret,
  setAttachmentNotice,
  refocusInput,
  pinned,
}: {
  draftId: string;
  setText: (v: string) => void;
  attachments: Attachment[];
  setAttachments: Dispatch<SetStateAction<Attachment[]>>;
  editText: (next: string) => void;
  editAttachments: (next: SetStateAction<Attachment[]>) => void;
  channelMode: "chat" | "goal";
  setChannelMode: (mode: "chat" | "goal") => void;
  attachmentPending: boolean;
  imageTargetsSupport: (message: string, mode: "chat" | "goal") => boolean;
  textOnlyLine: (message: string, mode: "chat" | "goal") => string | null;
  locked: boolean;
  busy: boolean;
  canSteer: boolean;
  autoRoutesBusySend: boolean;
  sendBlock: import("@/lib/send-state").SendBlock | null;
  sendState: { recheck: () => void; block: import("@/lib/send-state").SendBlock | null };
  bot?: Bot;
  group?: Group;
  threadId: string;
  replyTo?: Message | null;
  onConsumeReply?: () => void;
  onRestoreReply?: (message: Message, threadId: string) => void;
  restoreDraft: (sent: ComposerDraftSnapshot, options?: { serverDown?: boolean }) => void;
  addAttachments: (next: Attachment[]) => void;
  dispatch: Dispatch<Action>;
  getState: () => AppState;
  config: import("@/state/store").ConfigStatus | null | undefined;
  threads: import("../ThreadRefs").ThreadRefsValue["threads"];
  currentBotId?: string;
  sendLabel: string;
  interruptTurn: () => void;
  runLoopCommand: (command: LoopCommand) => void;
  runGoalSubcommand: (sub: GoalSubcommand) => boolean;
  /** `/clear` and the other commands the app manages, typed and sent: the app's own action (#4450). */
  runTypedAppCommand: (message: string) => boolean;
  goalStatus: import("../../../shared/group-goal-run").GroupGoalRunStatus | undefined;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  setCaret: Dispatch<SetStateAction<number>>;
  setAttachmentNotice: Dispatch<SetStateAction<string | null>>;
  refocusInput: () => void;
  /** #3214: the pinned card. Read at send time so the answer is the text
   * the field holds now, not the text from the last chrome render. */
  pinned: { current: Parameters<typeof pinnedQuestionAnswer>[0] };
}) {
  const [researchDraft, setResearchDraft] = useState<string>();
  const preset = useInterfaceLayout();
  const { layout } = useComposerCustomizeLayout();
  const canResearch = preset.composer.plus === "connections" && layout.order.includes("plus") && !layout.researchHidden
    && !!bot && !group && !bot.researchUnavailable && channelMode === "chat"
    && allowsTool(bot.toolScope, { kind: "mcp", server: "agents", name: RESEARCH_TOOL_NAME })
    && getState().instances.find(instance => instance.instanceId === bot.modelSelection.instanceId)?.capabilities?.agentsMcp === true;
  const research = canResearch ? {
    checked: researchDraft === draftId,
    toggle: () => setResearchDraft(current => current === draftId ? undefined : draftId),
  } : undefined;
  useEffect(() => { setResearchDraft(undefined); }, [draftId, canResearch]);

  const uploadImage = useCallback(async (file: File): Promise<Attachment | null> => {
    await startAttachmentUpload(draftId, file, true);
    return null;
  }, [draftId]);
  const uploadFile = useCallback(async (file: File, anyType?: boolean): Promise<"handled" | null> =>
    await startAttachmentUpload(draftId, file, false, anyType) ? "handled" : null, [draftId]);
  const liveDraft = () => {
    const text = currentDraftText(draftId);
    const typedGoalText = (group && !group.dm) || !group ? goalTextFromComposer(text) : null;
    const effectiveText = typedGoalText ?? text;
    const effectiveChannelMode = typedGoalText !== null ? "goal" : channelMode;
    return { text, effectiveText, effectiveChannelMode };
  };
  // A text-only model keeps the picture too: the composer says it cannot be
  // read, and Send holds the message, so it is never turned into a file.
  const keepsPicture = () => {
    const { effectiveText, effectiveChannelMode } = liveDraft();
    return imageTargetsSupport(effectiveText, effectiveChannelMode) || textOnlyLine(effectiveText, effectiveChannelMode) !== null;
  };
  const pickFiles = async (picked: FileList | readonly File[] | null) => {
    if (!picked?.length) return;
    changeDraftAttachmentPending(draftId, true);
    try {
      const { attachments: added, notice } = await intakeFiles(Array.from(picked), {
        words: intakeWords(),
        allowImages: keepsPicture(),
        getPath: pathForFile,
        uploadImage,
        uploadFile,
      });
      if (added.length) addAttachments(added);
      if (notice) setAttachmentNotice(notice);
    } finally {
      changeDraftAttachmentPending(draftId, false);
    }
    // the file dialog leaves focus on the paperclip button; typing should
    // continue in the draft without another click
    refocusInput();
  };
  // #5954: a wall of text past what one request can carry takes the same
  // durable upload a picked file takes, so the bot opens all of it and the
  // send stays small. The chip carries its progress, and on a failed upload
  // its reason with a Retry. When no upload can start at all (a type the
  // server would refuse, text past the file ceiling), the words stay in the
  // box as a paste chip: nothing is lost, and a refusal then explains itself.
  const attachPastedText = async (pasted: string) => {
    try {
      if (await uploadFile(pastedTextFile(pasted)) === "handled") return;
    } catch {
      /* the file ceiling: keep the words as a paste chip below */
    }
    editAttachments((prev) => [...prev, pasteAttachment(pasted)]);
  };
  const sendLabelFor = () => busy && canSteer ? t("composer.send.steer") : busy ? t("composer.send.queue") : t("composer.send.message");
  const sendTitleFor = () => busy && canSteer ? t("composer.send.steer") : busy ? t("composer.send.queueHint") : `${t("chat.send")} (${sendLabel})`;
  const retroSkin = useRetroSkin();
  const showSendRefusal = (reason: string, failure: unknown) => {
    setAttachmentNotice(sendRefusalReason(reason, failure));
    return true;
  };
  // #6578: the app's live connection to the server dropped (it had one).
  const streamDown = () => {
    const current = getState();
    return current.everConnected && !current.connected;
  };
  const retryFailedSend = (failed: FailedComposerSend, automatic = false) => {
    const route: RetryRoute | null = group ? { type: "sendGroup", groupId: group.id } : bot ? { type: "send", botId: bot.id } : null;
    if (!route) return;
    const person = viewerActorId(config);
    setAttachmentNotice(null);
    const retry = buildFailedSendRetry(route, draftId, failed, {
      imageTargetsSupport: (message, mode) =>
        automatic && !group?.peopleDm && !getState().instances.length ? undefined : imageTargetsSupport(message, mode),
      streamDown,
      isCurrentPerson: () => {
        const current = getState().config;
        return current !== null && viewerActorId(current) === person;
      },
      showRefusal: (reason) => setAttachmentNotice(reason),
      onDeferred: () => releaseFailedSendRetry(failed.id),
    });
    if (retry) dispatch(retry);
  };
  // A message queued with no network, or while the server did not answer
  // (#6578), goes out by itself once the network and the app's live
  // connection to the server are both back. The send id rides along, so a
  // send the server had already taken is not doubled.
  const online = useNetworkOnline();
  const serverConnected = useStoreSelector((current) => current.connected && current.hydrated === true);
  const person = config ? viewerActorId(config) : null;
  const retryFailedSendRef = useRef(retryFailedSend);
  retryFailedSendRef.current = retryFailedSend;
  useEffect(() => {
    if (!online || !serverConnected || !person) return;
    for (const queued of failedComposerSends(draftId)) {
      if (!queued.offline) continue;
      // The page flush may already be sending this one (#6615).
      if (!reserveFailedSendRetry(queued.id)) continue;
      retryFailedSendRef.current(queued, true);
    }
  }, [online, serverConnected, person, draftId]);
  const sendFeedback = useSendFeedback();
  // The shell skips rendering on a plain key, so send and paste read the
  // store instead of the text captured on the last render.
  const send = () => {
    const { text, effectiveText, effectiveChannelMode } = liveDraft();
    // The Hibou 98 easter egg: the secret command toggles the retro owl and
    // is never sent to anyone.
    if (consumeRetroCommand(text, attachments.length)) {
      // using the command unlocks Trombi for good (shared/achievements-catalog.ts)
      reportAchievement("trombi.summoned");
      setText("");
      refocusInput();
      return;
    }
    // /feedback never joins the running turn's queue (#2955): it goes to
    // this chat at once, where the report is drafted and shown (#3299).
    if (!group && bot && attachments.length === 0 && isFeedbackCommand(text)) {
      void sendFeedback({ botId: bot.id, threadId, text });
      setText("");
      refocusInput();
      return;
    }
    // /clear, /model…: the app's own action, which needs no turn (#4450)
    if (attachments.length === 0 && runTypedAppCommand(text)) return;
    if (locked || attachmentPending) return;
    // the bot cannot answer now: the draft stays, the line above says why
    // an advisory line (#2013) informs only: sending again is the retry
    if (sendBlockStops(sendBlock)) { sendState.recheck(); return; }
    // [M-20261207-077] A refused account cannot send until another model is chosen.
    if (bot) {
      const held = accountHoldGate(accountHoldKey(bot.id, threadId));
      if (held?.held) { held.open(); return; }
    }
    // `/goal stop` typed whole runs the subcommand, never a goal named "stop"
    const typedLoop = parseLoopCommand(text);
    if (typedLoop && attachments.length === 0) {
      runLoopCommand(typedLoop);
      return;
    }
    const typedGoalSub = group && !group.dm ? goalSubcommandFromComposer(text) : null;
    if (typedGoalSub) {
      const block = goalSubcommandBlock(typedGoalSub, goalStatus);
      if (block) dispatch({ type: "error", message: t(`composer.goal.block.${block}`) });
      else runGoalSubcommand(typedGoalSub);
      return;
    }
    // "stop", "arrête", "attends" alone while the turn runs: in a room, stop
    // it now like Escape. A bot's own conversation sends it: the server
    // stops the turn at once, keeps the words and answers with one
    // "Stopped" line (shared/stop-intent.ts), the same for every client.
    if (busy && group && attachments.length === 0 && isStopIntent(text)) {
      interruptTurn();
      setText("");
      refocusInput();
      return;
    }
    // Explicit card drafts take precedence over the generic pinned answer.
    if (attachments.length === 0 && takeQuestionOtherText(inputRef.current, threadId, pinned.current, text)) {
      setText("");
      refocusInput();
      return;
    }
    // #3214: a question pinned over the box takes what the person types as
    // its answer, the same way as the card's own "other" row: the card
    // settles at once, and comes back unanswered with the words restored
    // if the server refuses (unless it was answered elsewhere meanwhile).
    const pinnedQuestion = attachments.length === 0 ? pinnedQuestionAnswer(pinned.current, text) : null;
    if (pinnedQuestion) {
      // #3438: a question of an earlier topic is answered in its own thread
      const { requestId, answer } = pinnedQuestion;
      const askedIn = pinnedQuestion.threadId ?? threadId;
      const typed = text;
      dispatch({ type: "cardSettled", threadId: askedIn, requestId, patch: { answered: "answer", answeredText: answer } });
      dispatch({
        type: "decideRequest",
        threadId: askedIn,
        requestId,
        behavior: "answer",
        message: answer,
        onError: (_message, settledElsewhere) => {
          if (settledElsewhere) return;
          dispatch({ type: "cardSettled", threadId: askedIn, requestId, patch: { answered: undefined, answeredText: undefined } });
          setText(typed);
        },
      });
      setText("");
      refocusInput();
      return;
    }
    if (
      attachments.some((attachment) => attachment.kind === "image") &&
      !imageTargetsSupport(effectiveText, effectiveChannelMode)
    ) {
      // a text-only model already says why above the preview: no second banner
      if (textOnlyLine(effectiveText, effectiveChannelMode) === null) dispatch({ type: "error", message: t("composer.error.noImages") });
      return;
    }
    // named `body`, not `t` — that name belongs to the catalog lookup now
    // resolvable "#Title" runs leave as canonical links, so the thread id
    // stays machine-readable in the stored send and the model's context
    const composed = composeMessage(serializeThreadRefs(effectiveText, threads, currentBotId), attachments);
    if (!composed) return;
    const body = restoredRequestText(draftId) ?? composed;
    // While this conversation works, the bot routes the message.
    const busyMode = autoRoutesBusySend ? "auto" as const : undefined;
    // The viewed Data result (in this bot's Data window) travels as its own
    // field of the send, never in the words: only for this bot's own thread,
    // and never ahead of an opening command the server parses first.
    // A page open over this conversation (src/lib/open-page.ts): the message
    // is about it; the chip shows on the message and the bot gets the page.
    // A selected passage parked on the composer (#5464) rides as
    // dataContext.page.selection with that page.
    const openPage = currentOpenPage();
    const takenCite = !group ? takePageCiteDraft(threadId) : null;
    const pageForContext = openPage
      ? {
          ...openPage,
          ...(takenCite && takenCite.draft.pageId === openPage.pageId
            ? { selection: takenCite.draft.selection }
            : {}),
        }
      : takenCite
        ? {
            pageId: takenCite.draft.pageId,
            botId: bot?.id ?? "",
            title: takenCite.draft.title,
            ...(takenCite.draft.version !== undefined ? { version: takenCite.draft.version } : {}),
            selection: takenCite.draft.selection,
          }
        : null;
    const dataContext = withPageContext(
      dataContextFor(body, dataWindowEnabled(config) ? getState().dataView : null, !group && bot ? { botId: bot.id, threadId } : undefined),
      body,
      pageForContext,
      !group && bot ? { botId: bot.id } : undefined,
    );
    // The open browser page rides beside the words. A goal is not a written question, so it leaves the page off.
    const kept = questionKeepsItsWords(body, !group && effectiveChannelMode !== "goal" ? readChosenBrowserPage() : null);
    const sentDraft: ComposerDraftSnapshot = {
      draftId,
      revision: draftRevision(draftId),
      sendId: restoredSendId(draftId) ?? crypto.randomUUID(),
      text,
      requestText: body,
      attachments: [...attachments],
      reply: replyTo ?? null,
      replyToId: replyTo?.id,
      threadId,
      channelMode: group ? effectiveChannelMode : undefined,
    };
    const onSent = () => {
      forgetAttachmentUploads(sentDraft.attachments.map((attachment) => attachment.id));
      if (kept.browserPage) clearChosenBrowserPage();
    };
    // A refused send puts the words back and says why, in the box they came
    // back to (#5954: the only trace was a line at the top of the transcript,
    // gone in six seconds, while the person was looking at the composer).
    const onError = (reason: string, failure?: unknown) => {
      takenCite?.restore();
      // #6578: no server answered: the words wait for it in the outbox,
      // whose line says so (no second line), and go out on its return.
      const serverDown = sendFailedUnanswered(failure, streamDown());
      restoreDraft(sentDraft, { serverDown });
      return serverDown || showSendRefusal(reason, failure);
    };
    setAttachmentNotice(null);
    if (group) {
      dispatch({
        type: "sendGroup",
        groupId: group.id,
        text: body,
        sendId: sentDraft.sendId,
        replyToId: replyTo?.id,
        threadId,
        mode: effectiveChannelMode,
        typed: true,
        onSent,
        onError,
      });
      track("message_sent", { room: true, mode: effectiveChannelMode, queued: busy });
    } else if (bot) {
      // 2026-11-05 (#2032): no role on chat sends; Flow routines carry actAs
      dispatch({
        type: "send",
        botId: bot.id,
        text: kept.text,
        sendId: sentDraft.sendId,
        replyToId: replyTo?.id,
        threadId,
        ...(effectiveChannelMode === "goal" ? { mode: "goal" as const } : {}),
        ...(busyMode ? { busyMode } : {}),
        dataContext: research?.checked && effectiveChannelMode === "chat" ? { ...dataContext, research: true } : dataContext,
        ...(kept.browserPage ? { browserPage: kept.browserPage } : {}),
        fromMessageBox: true,
        typed: true,
        onSent,
        onError,
      });
      track("message_sent", { driver: bot.modelSelection?.instanceId, queued: busy && !canSteer });
    } else {
      takenCite?.restore();
    }
    setResearchDraft(undefined);
    retroSignal("send");
    setText("");
    setAttachments([]);
    onConsumeReply?.();
    // The send control unmounts once the draft is empty (the voice button
    // takes its place). A click had moved focus there, and a disabled or
    // removed control drops it on the page, so the next message needed
    // another click. Enter never left the field; the click sometimes did.
    // The caret comes back without the keyboard ring (#4526).
    refocusInput();
    if (group) setChannelMode("chat");
  };

  /**
   * Handles clipboard paste events in the composer textarea: converts pasted clipboard
   * images into uploaded attachments (if supported by the responder) and converts oversized
   * text into draft attachment chips, or into a file upload when the text is too big to
   * ride inside one request (#5954).
   *
   * @param e - Clipboard event from the composer textarea.
   */
  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const { text } = liveDraft();
    // an image from the clipboard becomes an uploaded attachment —
    // but only for engines that can open one; a grok bot politely
    // refuses instead of receiving a path it cannot read
    if (clipboardHasImages(e.clipboardData)) {
      e.preventDefault();
      if (!keepsPicture()) {
        dispatch({
          type: "error",
          message: t("composer.error.noImages"),
        });
        return;
      }
      // Start the reads before this handler returns. A clipboard blob can
      // be consumed once, and the next paste would otherwise see empty bytes.
      const pendingImages = snapshotClipboardImages(e.clipboardData);
      changeDraftAttachmentPending(draftId, true);
      void (async () => {
        try {
          const imageFiles = await pendingImages;
          if (imageFiles.length === 0) {
            dispatch({ type: "error", message: t("composer.error.clipboardImage") });
            return;
          }
          const results = await Promise.allSettled(imageFiles.map(uploadImage));
          for (const result of results) {
            if (result.status === "rejected") {
              dispatch({
                type: "error",
                message: result.reason instanceof Error ? result.reason.message : t("composer.upload.failed"),
              });
            }
          }
        } finally {
          changeDraftAttachmentPending(draftId, false);
        }
      })();
      return;
    }
    // a zip or a document copied in the Finder or Explorer attaches like a
    // picked file (same intake, same limits and notices)
    const otherFiles = clipboardOtherFiles(e.clipboardData);
    if (otherFiles.length > 0) {
      e.preventDefault();
      void pickFiles(otherFiles);
      return;
    }
    const pasted = e.clipboardData.getData("text/plain");
    // a pasted thread reference — canonical link, its markdown shape, or a
    // raw UUID — becomes the token the composer holds when it names a
    // thread the person can see; anything else stays ordinary text
    const reference = threadTokenFromPaste(pasted, threads, currentBotId);
    if (reference) {
      e.preventDefault();
      const start = e.currentTarget.selectionStart ?? text.length;
      const end = e.currentTarget.selectionEnd ?? start;
      // "#Title" only links at a word boundary, so keep the token clear of
      // the words it may land between
      const { lead, trail } = threadTokenSpacing(text, start, end);
      const token = lead + reference.token + trail;
      editText(text.slice(0, start) + token + text.slice(end));
      const at = start + token.length;
      setCaret(at);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.setSelectionRange(at, at);
      });
      return;
    }
    const { selectionStart: start, selectionEnd: end, value } = e.currentTarget;
    const link = pasteLinkEdit(value, start, end, pasted);
    if (link) {
      e.preventDefault();
      const caret = link.from + link.insert.length;
      // Let the browser record one native edit so Undo restores the selection.
      if (link.from !== start || link.to !== end) e.currentTarget.setSelectionRange(link.from, link.to);
      if (!document.execCommand?.("insertText", false, link.insert)) {
        editText(value.slice(0, link.from) + link.insert + value.slice(link.to));
        requestAnimationFrame(() => inputRef.current?.setSelectionRange(caret, caret));
      }
      setCaret(caret);
      return;
    }
    // a wall of text becomes a chip instead of burying the input
    if (!isLongPaste(pasted)) return;
    e.preventDefault();
    // Preserve native paste replacement semantics: if text was
    // selected, the attachment replaces that selection.
    if (start !== end) {
      editText(`${text.slice(0, start)}${text.slice(end)}`);
      setCaret(start);
    }
    if (pastedTextNeedsFile(pasted)) {
      void attachPastedText(pasted);
      return;
    }
    editAttachments((prev) => [...prev, pasteAttachment(pasted)]);
  };

  return {
    research, uploadImage, uploadFile, pickFiles,
    sendLabelFor, sendTitleFor, retroSkin, retryFailedSend, send, handlePaste,
  };
}
