import { useEffect, useRef, useState, type Dispatch, type RefObject } from "react";
import type { Action, Bot, Group } from "@/state/store";
import { splitTranscriptCitations } from "@/lib/citations";
import { appendDraftAttachments, prependComposerDraft } from "@/lib/drafts";
import {
  composerCanSteerQueuedMessages,
  doubleEnterSteerWindowExpiresAt,
  roomSteersQueued,
  queueNeedsInterrupt,
} from "../ComposerQueuedMessages";
import { registerComposerAttach } from "./composer-attach";
import { COMPOSER_ATTACH_EVENT, NO_QUEUED } from "./constants";
import { useStoreSelector } from "@/state/store-selector";

/** The one Stop of a conversation's running turn (#2042): Escape in the
 * empty field, a typed "stop" in a room, and the small Stop of the activity
 * line above the chat bar (D-20261204-015) all send this action. */
export function interruptTurnAction(target: { bot?: Pick<Bot, "id">; group?: Pick<Group, "id"> }, threadId: string): Action | null {
  if (target.group) return { type: "interruptGroup", groupId: target.group.id, threadId };
  if (target.bot) return { type: "interrupt", botId: target.bot.id, threadId };
  return null;
}

export function useComposerQueue({
  threadId,
  draftId,
  draftIdRef,
  inputRef,
  fileInput,
  bot,
  group,
  busy,
  locked,
  canSteer,
  steerImages,
  groupBusyBotId,
  approval,
  dispatch,
}: {
  threadId: string;
  draftId: string;
  draftIdRef: RefObject<string>;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  fileInput: RefObject<HTMLInputElement | null>;
  bot?: Bot;
  group?: Group;
  busy: boolean;
  locked: boolean;
  canSteer: boolean;
  steerImages?: boolean;
  groupBusyBotId?: string | null;
  approval: unknown;
  dispatch: Dispatch<Action>;
}) {
  // Busy sends are owned by the harness immediately for both channels and
  // 1:1 chats. Keeping a channel follow-up in this component used to lose its
  // auto-send intent whenever navigation unmounted the composer.
  const queuedMessages = useStoreSelector((current) => current.pendingQueued[threadId]) ?? NO_QUEUED;
  const steerInterrupts = queueNeedsInterrupt(queuedMessages, canSteer, steerImages, Boolean(group));
  const pendingCount = queuedMessages.length;
  const canSteerQueued = composerCanSteerQueuedMessages(
    busy,
    locked,
    pendingCount,
    Boolean(approval),
  );
  const roomSteers = Boolean(group) && roomSteersQueued(canSteer, groupBusyBotId);
  const [steering, setSteering] = useState(false);
  const interruptTurn = () => {
    const action = interruptTurnAction({ bot, group }, threadId);
    if (action) dispatch(action);
  };
  const queueHeadId = queuedMessages[0]?.queueId;
  const steerQueued = () => {
    if (!queueHeadId) return;
    setSteering(true);
    const settle = () => setSteering(false);
    if (group) {
      // A room steers when it can; otherwise the message stays queued. Never
      // Stop and send: that cancelled delegated work when no bot was marked busy.
      if (roomSteers) {
        dispatch({ type: "steerGroupQueued", groupId: group.id, threadId, queueId: queueHeadId, onError: settle, onSettled: settle });
      } else {
        settle();
      }
    } else if (bot && !steerInterrupts) {
      // A steer-capable engine folds the queued words into the running turn
      // through the server; it never interrupts the turn to do it.
      dispatch({ type: "steerQueued", botId: bot.id, threadId, queueId: queueHeadId, onError: settle, onSettled: settle });
    } else if (bot) {
    // Unlike the general Stop control, Steer belongs to this exact queue.
    // Scoping prevents a 1:1 queue from interrupting the same bot in a room
    // (or a routine) whose work is unrelated to the words shown here.
      dispatch({ type: "interrupt", botId: bot.id, threadId, onError: settle });
    }
  };
  useEffect(() => setSteering(false), [threadId, queueHeadId]);
  // Edit pulls a queued message back into the composer. The server removes it
  // from the queue first; only a confirmed removal hands the words back, so a
  // message that already drained into a turn can never also be resent.
  const editQueued = (queueId: string) => {
    const queued = queuedMessages.find((item) => item.queueId === queueId);
    if (!queued) return;
    const targetDraftId = draftId;
    const onCancelled = () => {
      const cited = splitTranscriptCitations(queued.text);
      if (cited.display) prependComposerDraft(targetDraftId, cited.display);
      appendDraftAttachments(targetDraftId, cited.citations);
      if (targetDraftId !== draftIdRef.current) return;
      requestAnimationFrame(() => {
        const input = inputRef.current;
        if (!input) return;
        input.focus();
        input.setSelectionRange(cited.display.length, cited.display.length);
      });
    };
    if (group) dispatch({ type: "cancelGroupQueued", groupId: group.id, threadId, queueId, onCancelled });
    else if (bot) dispatch({ type: "cancelQueued", botId: bot.id, threadId, queueId, onCancelled });
  };
  // Double-Enter gesture: when a send lands as a queued chip on a busy
  // steer-capable thread (live steer lost its race, an attachment, an
  // older CLI), a second Enter within a short window pulls that queue into
  // the running turn. Plain sends never consult the window, so they keep
  // their normal latency.
  const steerAgainUntilRef = useRef(0);
  const prevPendingCountRef = useRef(pendingCount);
  useEffect(() => {
    const expiresAt = doubleEnterSteerWindowExpiresAt(
      prevPendingCountRef.current,
      pendingCount,
      busy,
      group ? roomSteers : canSteer,
    );
    if (expiresAt !== null) steerAgainUntilRef.current = expiresAt;
    prevPendingCountRef.current = pendingCount;
  }, [pendingCount, busy, canSteer, group, roomSteers]);
  // Most engines acknowledge interruption quickly, but a lost response must
  // not leave a control claiming to steer forever. Queue drain or turn end
  // clears it immediately; twenty seconds is the final recovery floor.
  useEffect(() => {
    if (!busy || pendingCount === 0) {
      setSteering(false);
      return;
    }
    if (!steering) return;
    const timeout = window.setTimeout(() => setSteering(false), 20_000);
    return () => window.clearTimeout(timeout);
  }, [busy, pendingCount, steering]);
  // the desktop mascot's clip (its balloon's composer row): the app comes forward and this composer picks files
  const attachBotId = bot?.id;
  useEffect(() => {
    if (!attachBotId) return;
    const onAttach = (event: Event) => {
      if ((event as CustomEvent<{ botId?: string }>).detail?.botId === attachBotId) fileInput.current?.click();
    };
    window.addEventListener(COMPOSER_ATTACH_EVENT, onAttach);
    const unregister = registerComposerAttach(attachBotId, threadId, () => fileInput.current?.click());
    return () => {
      window.removeEventListener(COMPOSER_ATTACH_EVENT, onAttach);
      unregister();
    };
  }, [attachBotId, fileInput, threadId]);

  return {
    queuedMessages, pendingCount, canSteerQueued, steering, setSteering,
    interruptTurn, queueHeadId, steerQueued, editQueued, steerAgainUntilRef,
    roomSteers, steerInterrupts,
  };
}
