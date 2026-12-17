import { useEffect, useId, useMemo, useState, type MutableRefObject, type RefObject } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { commitDraftText, currentDraftText, subscribeDraftText } from "@/lib/drafts";
import { followUpBoxChoices, latestFollowUpReply, stepFollowUp } from "@/lib/follow-up-composer";
import { t } from "@/lib/i18n";
import { personalizeEntry } from "@/lib/personalize-preferences";
import type { Message } from "@/state/store";

/** What the keydown handler reaches for: Tab fills the shown suggestion
 * (D-20261216-036) and Escape hides it for this reply. */
export interface ComposerSuggestionController {
  fill(): boolean;
  dismiss(): boolean;
}

/** M-20261216-012, lot L2b: the newest finished reply's first suggestion in
 * grey in the empty message box, with the 1/N counter and the arrows (mockup
 * E3 A, D-20261216-035). Tab or a click puts it in the box for editing,
 * cursor at the end, never sends; Enter sends as usual. A typed letter
 * hides it, emptying the box brings it back, Escape hides it for that reply
 * in memory only: nothing is kept, no store. */
export function ComposerSuggestion({ draftId, messages, unavailable, inputRef, controllerRef }: {
  draftId: string;
  messages: readonly Message[];
  unavailable: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  controllerRef: MutableRefObject<ComposerSuggestionController | null>;
}) {
  const [index, setIndex] = useState(0);
  const [escapedFor, setEscapedFor] = useState<string | null>(null);
  const [added, setAdded] = useState("");
  const hintId = useId();
  const [text, setText] = useState(() => currentDraftText(draftId));
  const switchedOn = personalizeEntry("composerSuggestions").choice.use() === "on";
  useEffect(() => subscribeDraftText(draftId, () => setText(currentDraftText(draftId))), [draftId]);
  const choices = useMemo(() => followUpBoxChoices(messages, unavailable), [messages, unavailable]);
  const replyId = latestFollowUpReply(messages, unavailable)?.id ?? null;
  // a newer reply replaces the suggestions and brings back a hidden one
  useEffect(() => { setIndex(0); setEscapedFor(null); }, [replyId]);
  const visible = switchedOn && choices.length > 0 && !text.trim() && escapedFor !== replyId;
  const at = Math.min(index, choices.length - 1);
  const current = choices[at];

  const fill = () => {
    if (!visible || current === undefined) return false;
    // the same write the field makes when typed: the draft pipeline sees it
    commitDraftText(draftId, current);
    const input = inputRef.current;
    if (input) {
      input.focus();
      input.setSelectionRange(current.length, current.length);
    }
    setAdded(current);
    return true;
  };

  useEffect(() => {
    controllerRef.current = visible && current !== undefined
      ? { fill, dismiss: () => { setEscapedFor(replyId ?? ""); return true; } }
      : null;
  });

  return (
    <>
      <span role="status" aria-live="polite" className="sr-only">{added ? t("composer.suggestion.added", { text: added }) : ""}</span>
      {!visible || current === undefined ? null : (
        <div data-composer-suggestion="" className="absolute inset-0 flex items-center gap-1.5 bg-composer px-1">
          <button
            type="button"
            data-suggestion-text=""
            title={current}
            aria-describedby={hintId}
            onClick={fill}
            className="min-w-0 flex-1 truncate text-start text-[13px] text-ink-tertiary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
          >
            {current}
          </button>
          <span data-suggestion-count="" className="shrink-0 text-[11px] tabular-nums text-ink-tertiary">{at + 1}/{choices.length}</span>
          <button type="button" data-suggestion-previous="" aria-label={t("composer.suggestion.previous")}
            className="shrink-0 text-ink-tertiary hover:text-ink"
            onClick={() => setIndex((value) => stepFollowUp(value, choices.length, -1))}>
            <ChevronLeft size={13} aria-hidden="true" />
          </button>
          <button type="button" data-suggestion-next="" aria-label={t("composer.suggestion.next")}
            className="shrink-0 text-ink-tertiary hover:text-ink"
            onClick={() => setIndex((value) => stepFollowUp(value, choices.length, 1))}>
            <ChevronRight size={13} aria-hidden="true" />
          </button>
          <kbd className="shrink-0 rounded border-[0.5px] border-hairline px-1 text-[10px] text-ink-tertiary">Tab</kbd>
          <span id={hintId} hidden>{t("composer.suggestion.hint", { text: current })}</span>
        </div>
      )}
    </>
  );
}