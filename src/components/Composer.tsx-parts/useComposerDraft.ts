import { useCallback, useEffect, useState, useSyncExternalStore, type Dispatch, type RefObject, type SetStateAction } from "react";
import { api, startNewTopic, type Action, type Bot, type Group, type Message } from "@/state/store";
import {
  appendDraftAttachments,
  commitDraftText,
  currentDraftAttachments,
  currentDraftText,
  markDraftEdited,
  recoverFailedComposerSend,
  replaceComposerDraft,
  useComposerDraft as useDraftStore,
  useComposerChannelMode,
  useDraftAttachmentPending,
  useFailedComposerSends,
} from "@/lib/drafts";
import { currentComposerChrome, refreshComposerChrome, subscribeComposerChrome } from "./composer-chrome";
import { cancelAttachmentUpload } from "@/lib/attachment-uploads";
import {
  appendPastedText,
  releaseAttachmentImagePreview,
  type Attachment,
  type PasteAttachment,
} from "@/lib/composer-attachments";
import { activeAttachmentCeilings, fitLayoutAttachments } from "@/lib/layout-attachments";
import { prewarmConversation } from "@/lib/prewarm";
import { goalTextFromComposer } from "@/lib/composer-commands";
import type { ComposerDraftSnapshot } from "./types";

/** #7965: a /clear (New chat) taken in a bot's composer that makes a new
 * conversation, by bot: the draft it emptied and the bot's conversations
 * before it. The server makes the new conversation after the command, and
 * what the person types meanwhile lands in that draft: the bot's next
 * conversation on screen takes it, once, only if it is one made since. */
const newChatHolds = new Map<string, { draftId: string; before: ReadonlySet<string> }>();

/** /clear was taken in this draft: what is typed next follows the conversation it makes. */
export function holdDraftForNewChat(botId: string, draftId: string, before: Iterable<string>): void {
  newChatHolds.set(botId, { draftId, before: new Set(before) });
}

/** A /clear that may make no conversation (yet): nothing is held for it. */
export function dropNewChatHold(botId: string): void {
  newChatHolds.delete(botId);
}

/** New chat from a bot's composer (/clear, #7965; a model change in a
 * layout that opens one, #8701). Emptied once, by the caller: words typed
 * while the new conversation is made follow it there, only once one is
 * really made: a new thread the server confirmed, or a new topic (a reused
 * empty one is none). */
export function startNewChatFrom(
  dispatch: (action: Action) => void,
  target: Pick<Bot, "id" | "threadId" | "mainThreadId" | "tasks">,
  draftId: string,
  showThreads: boolean,
): void {
  dropNewChatHold(target.id);
  const before = [target.threadId, target.mainThreadId ?? "", ...(target.tasks ?? []).map((task) => task.threadId)];
  const hold = () => holdDraftForNewChat(target.id, draftId, before);
  if (showThreads) dispatch({ type: "newTask", botId: target.id, onCreated: hold });
  else if (startNewTopic(dispatch, target)) hold();
}

export function useComposerDraftState({
  draftId,
  bot,
  group,
  onRestoreReply,
  inputRef,
  setCaret,
  setDismissedAt,
  imageTargetsSupport,
}: {
  draftId: string;
  bot?: Bot;
  group?: Group;
  onRestoreReply?: (message: Message, threadId: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  setCaret: Dispatch<SetStateAction<number>>;
  setDismissedAt: Dispatch<SetStateAction<number | null>>;
  imageTargetsSupport: (message: string, mode: "chat" | "goal") => boolean;
}) {
  // Per-thread draft: switching bots unmounts this component, so both the
  // text and its attachment chips have to outlive it (see lib/drafts).
  // Text state stays mounted so a restore or a cleared send still renders the
  // shell. A keystroke writes the store only: the shell subscribes to the
  // chrome key, which is quiet while the letters do not move a menu.
  const [, setText, attachments, setAttachments] = useDraftStore(
    draftId,
    !group && bot ? `bot:${bot.id}` : undefined,
  );
  const chrome = useSyncExternalStore(
    (listener) => subscribeComposerChrome(draftId, listener),
    () => currentComposerChrome(draftId),
    () => "",
  );
  void chrome;
  const text = currentDraftText(draftId);
  const pendingUploads = useDraftAttachmentPending(draftId);
  const attachmentPending = pendingUploads || attachments.some((attachment) =>
    (attachment.kind === "file" || attachment.kind === "image") && Boolean(attachment.uploading || attachment.uploadError));
  const failedSends = useFailedComposerSends(draftId);
  // Goal mode is opt-in and one-shot so the next ordinary channel message
  // cannot accidentally start another multi-turn team run.
  const [channelMode, setChannelMode] = useComposerChannelMode(draftId);
  // Pre-warm (src/lib/prewarm.ts): the engine starts when the person opens
  // this conversation or types in it, so the first message is not cold.
  const warmBotId = !group && bot ? bot.id : undefined;
  const warmThreadId = !group && bot ? bot.threadId : undefined;
  useEffect(() => {
    prewarmConversation(api, warmBotId, warmThreadId);
  }, [warmBotId, warmThreadId]);
  // #7965: the conversation made by a /clear taken in another one of this
  // bot's: the words typed there since the command come here, never over a
  // draft this conversation already has. Any other conversation of the bot
  // opening first ends the hold, and the words stay where they were typed.
  useEffect(() => {
    const held = warmBotId ? newChatHolds.get(warmBotId) : undefined;
    if (!warmBotId || !warmThreadId || held === undefined || held.draftId === draftId) return;
    newChatHolds.delete(warmBotId);
    const typed = currentDraftText(held.draftId);
    if (held.before.has(warmThreadId) || !typed || currentDraftText(draftId)) return;
    replaceComposerDraft(draftId, typed);
    replaceComposerDraft(held.draftId, "");
  }, [warmBotId, warmThreadId, draftId]);
  const editText = useCallback(
    (next: string) => {
      markDraftEdited(draftId);
      commitDraftText(draftId, next);
      refreshComposerChrome(draftId);
      if (next.trim()) prewarmConversation(api, warmBotId, warmThreadId, Date.now(), true);
    },
    [draftId, warmBotId, warmThreadId],
  );
  const editAttachments = useCallback(
    (next: SetStateAction<Attachment[]>) => {
      markDraftEdited(draftId);
      setAttachments(next);
    },
    [draftId, setAttachments],
  );
  const restoreDraft = useCallback(
    (sent: ComposerDraftSnapshot, options?: { serverDown?: boolean }) => {
      // Shared recovery reaches a newly mounted view after navigation and
      // falls back to a separate retry item when a newer draft already exists.
      if (recoverFailedComposerSend(sent, options) === "restored") {
        if (sent.reply) onRestoreReply?.(sent.reply, sent.threadId);
      }
    },
    [onRestoreReply],
  );
  // #8699: what the layout's ceilings leave room for; the rest is named in the notice
  const addAttachments = useCallback(
    (next: Attachment[]) => {
      const fit = fitLayoutAttachments(activeAttachmentCeilings(), currentDraftAttachments(draftId), next);
      appendDraftAttachments(draftId, fit.kept);
      if (fit.notice) setAttachmentNotice(fit.notice);
    },
    [draftId],
  );
  const removeAttachment = useCallback(
    (id: string) => {
      cancelAttachmentUpload(id);
      const removed = attachments.find((attachment) => attachment.id === id);
      if (removed?.kind === "image") releaseAttachmentImagePreview(removed);
      editAttachments((prev) => prev.filter((attachment) => attachment.id !== id));
    },
    [attachments, editAttachments],
  );
  const displayPasteInChatBox = useCallback(
    /** Moves one pasted attachment into the editable draft and restores focus. */
    function displayPasteInChatBox(attachment: PasteAttachment) {
      const nextText = appendPastedText(currentDraftText(draftId), attachment.text);
      editText(nextText);
      editAttachments((prev) => prev.filter((a) => a.id !== attachment.id));
      setCaret(nextText.length);
      setDismissedAt(null);
      requestAnimationFrame(() => {
        const input = inputRef.current;
        if (!input) return;
        input.focus();
        input.setSelectionRange(nextText.length, nextText.length);
      });
    },
    [draftId, editText, editAttachments, setCaret, setDismissedAt, inputRef],
  );
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const typedGoalText = (group && !group.dm) || !group ? goalTextFromComposer(text) : null;
  const effectiveText = typedGoalText ?? text;
  const effectiveChannelMode = typedGoalText !== null ? "goal" : channelMode;
  const engineSupportsImages = imageTargetsSupport(effectiveText, effectiveChannelMode);

  return {
    draftId,
    text, setText, attachments, setAttachments,
    pendingUploads, attachmentPending, failedSends, channelMode, setChannelMode,
    warmBotId, warmThreadId, editText, editAttachments, restoreDraft,
    addAttachments, removeAttachment, displayPasteInChatBox,
    attachmentNotice, setAttachmentNotice,
    typedGoalText, effectiveText, effectiveChannelMode, engineSupportsImages,
  };
}
