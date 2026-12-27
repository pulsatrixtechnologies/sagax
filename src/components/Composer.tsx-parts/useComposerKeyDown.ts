import type { KeyboardEvent } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { composerHasEffectiveContent } from "@/lib/composer-effective-content";
import { currentDraftAttachments } from "@/lib/drafts";
import { revealCaret } from "@/lib/reveal-caret";
import { continueListOnEnter } from "@/lib/composer-list-continue";
import { imeComposing, sendsMessage, type SendKey } from "@/lib/send-key";
import { isMacPlatform } from "@/lib/keyboard-shortcuts";
import { escapeCancelsReply } from "@/lib/replies";
import { doubleEnterSteersQueue } from "../ComposerQueuedMessages";
import type { ComposerMenuItem } from "@/lib/composer-commands";
import type { MentionChoice } from "./types";

export function useComposerKeyDown({
  commandPickerOpen,
  mentionPickerOpen,
  commandCandidates,
  candidates,
  highlight,
  setHighlight,
  pickCommand,
  pickMention,
  slash,
  mention,
  setDismissedSlashAt,
  setDismissedAt,
  onClearReply,
  replyTo,
  recording,
  busy,
  locked,
  onEditLast,
  interruptTurn,
  sendKey,
  canSteer,
  steerAgainUntilRef,
  pendingCount,
  steerQueued,
  send,
  dictation,
  micHold,
  audioMessage,
  pressMic,
  toggleMic,
  draftId,
  editText,
  setCaret,
  parsesGoal,
  acceptsPinnedAnswer,
  sendSuggestion,
  dismissSuggestion,
}: {
  commandPickerOpen: boolean;
  mentionPickerOpen: boolean;
  commandCandidates: ComposerMenuItem[];
  candidates: MentionChoice[];
  highlight: number;
  setHighlight: Dispatch<SetStateAction<number>>;
  pickCommand: (item: ComposerMenuItem | undefined) => void;
  pickMention: (peer: MentionChoice) => void;
  slash: { start: number } | null;
  mention: { start: number } | null;
  setDismissedSlashAt: Dispatch<SetStateAction<number | null>>;
  setDismissedAt: Dispatch<SetStateAction<number | null>>;
  onClearReply?: () => void;
  replyTo?: { id: string } | null;
  recording: boolean;
  busy: boolean;
  locked: boolean;
  onEditLast?: () => void;
  interruptTurn: () => void;
  sendKey: SendKey;
  canSteer: boolean;
  steerAgainUntilRef: MutableRefObject<number>;
  pendingCount: number;
  steerQueued: () => void;
  send: () => void;
  dictation: { stop: () => void };
  micHold: MutableRefObject<{ at: number; started: boolean } | null>;
  audioMessage?: boolean;
  pressMic: () => void;
  toggleMic: () => void;
  editText: (next: string) => void;
  setCaret: (caret: number) => void;
  draftId: string;
  /** False in a direct message, where `/goal` is ordinary text. */
  parsesGoal: boolean;
  acceptsPinnedAnswer: boolean;
  /** Sends the first follow-up choice shown under the latest reply, as a
   * click on it does; false when none is shown (D-20261214-002). With the
   * message-box suggestion on (M-20261216-012) this fills the box instead
   * of sending (D-20261216-036). */
  sendSuggestion?: () => boolean;
  /** Hides the shown message-box suggestion for this reply; false when the
   * box shows none, so Escape keeps its other jobs (M-20261216-012). */
  dismissSuggestion?: () => boolean;
}) {
  return (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // The shell does not re-render on a plain key, so the draft is whatever
    // the field holds right now, plus chips that live beside it.
    const liveText = e.currentTarget.value;
    // an input method's keys pick its own candidates: its confirming
    // Enter must not pick a mention or command, nor its arrows move them
    if (imeComposing(e.nativeEvent)) return;
    // ⌘D / Ctrl+D dictates (Grok Bot's shortcut), and stops it
    if (!audioMessage && (isMacPlatform() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "d") {
      e.preventDefault();
      // a key held down repeats: the first press only decides
      if (e.repeat) return;
      pressMic();
      if (!micHold.current?.started) {
        micHold.current = null;
        toggleMic();
      }
      return;
    }
    if (commandPickerOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const delta = e.key === "ArrowDown" ? 1 : -1;
        setHighlight((current) =>
          (current + delta + commandCandidates.length) % commandCandidates.length,
        );
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pickCommand(commandCandidates[highlight]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setDismissedSlashAt(slash?.start ?? null);
        return;
      }
    }
    if (mentionPickerOpen && (candidates.length || e.key === "Escape")) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const delta = e.key === "ArrowDown" ? 1 : -1;
        setHighlight((h) => (h + delta + candidates.length) % candidates.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        pickMention(candidates[highlight] ?? candidates[0]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setDismissedAt(mention?.start ?? null);
        return;
      }
    }
    // Escape drops the reply target, the strip's x from the keyboard
    if (onClearReply && escapeCancelsReply(e.nativeEvent, { replying: Boolean(replyTo), recording })) {
      e.preventDefault();
      onClearReply();
      return;
    }
    // Escape in the box with a shown message-box suggestion (M-20261216-012,
    // D-20261216-036): hide it for this reply. A box that shows none keeps
    // Escape's other jobs below.
    if (e.key === "Escape" && dismissSuggestion?.()) {
      e.preventDefault();
      return;
    }
    const liveHas = composerHasEffectiveContent(
      liveText, currentDraftAttachments(draftId).length, parsesGoal && !acceptsPinnedAnswer,
    );
    // Escape in an empty composer stops the running turn (same path as the
    // activity line's Stop and a message that only says "stop")
    if (e.key === "Escape" && busy && !locked && !recording && !liveHas) {
      e.preventDefault();
      interruptTurn();
      return;
    }
    // an empty composer + ArrowUp = edit your last message (like a chat app)
    if (e.key === "ArrowUp" && !liveHas && onEditLast) {
      e.preventDefault();
      onEditLast();
      return;
    }
    // an empty composer + Tab = send the first follow-up choice shown under
    // the latest reply, exactly as a click on it does (D-20261214-002,
    // #7927). With words or a file in the box, with no choice shown, or with
    // a modifier held, Tab moves focus as it always did.
    if (e.key === "Tab" && !e.repeat && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !liveHas && !liveText.trim() && sendSuggestion?.()) {
      e.preventDefault();
      return;
    }
    // the chosen send key sends; any other Enter is a new line
    if (sendsMessage(e.nativeEvent, sendKey)) {
      e.preventDefault();
      // The second Enter of the gesture: the chip above is waiting,
      // the composer is empty, and the window is open — steer the
      // queue into the running turn instead of waiting it out.
      if (
        canSteer &&
        doubleEnterSteersQueue(steerAgainUntilRef.current, Date.now(), pendingCount, liveHas)
      ) {
        steerAgainUntilRef.current = 0;
        steerQueued();
        return;
      }
      send();
      return;
    }
    // #5409: Enter that inserts a newline continues a numbered or bullet list
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      const field = e.currentTarget;
      const caret = field.selectionStart ?? liveText.length;
      const end = field.selectionEnd ?? caret;
      if (caret === end) {
        const continued = continueListOnEnter(liveText, caret);
        if (continued) {
          e.preventDefault();
          editText(continued.value);
          setCaret(continued.caret);
          requestAnimationFrame(() => {
            field.setSelectionRange(continued.caret, continued.caret);
            revealCaret(field);
          });
          return;
        }
      }
    }
    // handled here: an open page's Escape-to-close leaves it alone
    if (e.key === "Escape" && recording) { e.preventDefault(); dictation.stop(); }
  };
}
