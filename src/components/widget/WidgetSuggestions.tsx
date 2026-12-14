import { useContext, useRef, useState, type CSSProperties } from "react";
import { CornerDownRight } from "lucide-react";
import { FollowUpComposer } from "@/lib/follow-up-composer";
import { t } from "@/lib/i18n";
import type { Message } from "@/state/store";
import { widgetString, type WidgetNode } from "../../../shared/widget";
import { WidgetButton } from "./WidgetControls";

export function WidgetSuggestions(props: { root: WidgetNode } | { reply: Message }) {
  return "reply" in props ? <ReplySuggestions reply={props.reply} /> : <SuggestionWidget root={props.root} />;
}

function ReplySuggestions({ reply }: { reply: Message }) {
  const composer = useContext(FollowUpComposer);
  if (!composer || composer.replyId !== reply.id || !reply.followUpSuggestions?.length) return null;
  return <SuggestionChips choices={reply.followUpSuggestions} send={composer.send} />;
}

function SuggestionChips({ choices, send }: { choices: readonly string[]; send: (text: string) => void }) {
  const [selected, setSelected] = useState<string>();
  // A choice is sent once, even on a double click that lands before the next render.
  const sent = useRef(false);
  const choose = (choice: string) => {
    if (sent.current) return;
    sent.current = true;
    setSelected(choice);
    send(choice);
  };
  return (
    <div role="group" aria-label={t("widget.aria.suggestions")} className="follow-up-choices mt-2 flex min-w-0 flex-wrap gap-1.5 max-sm:flex-nowrap max-sm:overflow-x-auto">
      {choices.slice(0, 3).map((choice, index) => (
        <button
          key={choice}
          type="button"
          aria-pressed={selected === choice}
          className="follow-up-choice inline-flex h-8 max-w-full items-center gap-1.5 rounded-full border-[0.5px] border-hairline bg-transparent px-3 text-[13px] text-ink hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent max-sm:h-9 max-sm:shrink-0 max-sm:text-sm"
          style={{ "--follow-up-index": index } as CSSProperties}
          disabled={selected !== undefined && selected !== choice}
          onClick={() => choose(choice)}
        >
          <CornerDownRight size={14} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
          <span dir="auto" className="truncate">{choice}</span>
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
