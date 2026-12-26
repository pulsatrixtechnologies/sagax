import { useCallback, useContext, useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { CornerDownRight } from "lucide-react";
import { FollowUpComposer, showFollowUps, visibleFollowUp } from "@/lib/follow-up-composer";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { personalizeEntry } from "@/lib/personalize-preferences";
import type { Message } from "@/state/store";
import { widgetString, type WidgetNode } from "../../../shared/widget";
import { usePiecePosition } from "../ui-customize/UiCustomizeMode";
import { WidgetButton } from "./WidgetControls";

export function WidgetSuggestions(props: { root: WidgetNode } | { reply: Message }) {
  return "reply" in props ? <ReplySuggestions reply={props.reply} /> : <SuggestionWidget root={props.root} />;
}

function ReplySuggestions({ reply }: { reply: Message }) {
  const composer = useContext(FollowUpComposer);
  // M-20261216-012: with the message-box suggestion on, the chips leave the
  // conversation; the empty message box shows them instead (lot L2b).
  const inBox = personalizeEntry("composerSuggestions").choice.use() === "on";
  const place = usePiecePosition("followUpSuggestions");
  if (inBox || place === "hidden" || !composer || composer.replyId !== reply.id || !reply.followUpSuggestions?.length) return null;
  return <SuggestionChips choices={reply.followUpSuggestions} conversation={composer.conversation} send={composer.send} end={place === "end"} />;
}

function SuggestionChips({ choices, conversation, send, end }: { choices: readonly string[]; conversation: string; send: (text: string) => void; end: boolean }) {
  const [selected, setSelected] = useState<string>();
  const hint = useId();
  // A choice is sent once, even on a double click that lands before the next render.
  const sent = useRef(false);
  const choose = useCallback((choice: string) => {
    if (sent.current) return;
    sent.current = true;
    setSelected(choice);
    send(choice);
  }, [send]);
  // Tab in the empty message box chooses the first one, as a click on it does (D-20261214-002).
  const firstChip = useRef<HTMLButtonElement>(null);
  const first = choices[0];
  useEffect(() => first === undefined ? undefined : showFollowUps(
    conversation, () => choose(first), (field) => visibleFollowUp(firstChip.current, field),
  ), [conversation, first, choose]);
  // A click sends the whole text, so the whole text is read first: a long
  // choice wraps on as many lines as it needs, never cut and never scrolled
  // sideways. One line draws the pill it always was.
  return (
    <div role="group" aria-label={t("widget.aria.suggestions")} aria-describedby={hint} className={cn("follow-up-choices mt-2 flex min-w-0 flex-wrap items-start gap-1.5 max-sm:flex-col", end && "justify-end max-sm:items-end")}>
      <span id={hint} hidden>{t("widget.aria.suggestionsHint")}</span>
      {choices.slice(0, 3).map((choice, index) => (
        <button
          key={choice}
          ref={index === 0 ? firstChip : undefined}
          type="button"
          aria-pressed={selected === choice}
          className="follow-up-choice inline-flex min-h-8 max-w-full items-center rounded-[16px] border-[0.5px] border-hairline bg-transparent px-3 py-1.5 text-start text-[13px] leading-[18px] text-ink hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent max-sm:min-h-9 max-sm:rounded-[18px] max-sm:text-sm max-sm:leading-5 touch:min-h-11 touch:rounded-[22px]"
          style={{ "--follow-up-index": index } as CSSProperties}
          disabled={selected !== undefined && selected !== choice}
          onClick={() => choose(choice)}
        >
          <span className="flex min-w-0 items-start gap-1.5">
            <CornerDownRight size={14} className="my-0.5 shrink-0 text-ink-tertiary max-sm:my-[3px]" aria-hidden="true" />
            <span dir="auto" className="min-w-0 [overflow-wrap:anywhere]">{choice}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

function SuggestionWidget({ root }: { root: WidgetNode }) {
  const children = root.children ?? [];
  const button = (node: WidgetNode) => (
    <WidgetButton
      key={node.id}
      actionRef={node.id}
      label={widgetString(node, "label")}
      iconStart={widgetString(node, "iconStart")}
      look="outline"
      suggestion={{ description: widgetString(node, "description") }}
    />
  );
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-2">{children.slice(0, 3).map(button)}</div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-3">
        {children.slice(3).map(button)}
      </div>
    </div>
  );
}
