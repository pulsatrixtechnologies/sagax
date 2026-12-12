import { Fragment, useEffect, useId, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { useCopyFeedback } from "@/lib/copy-text";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { highlightCodeLines, type CodeToken } from "./chat-code-highlight";

const ACTION = "inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-ink-secondary hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";

export function ToolDetailBlock({ label, value, copyValue = value, tool, placeholder, json = false }: {
  label: string;
  value?: string;
  /** what Copy hands over when it differs from what is shown */
  copyValue?: string;
  tool?: string;
  placeholder?: string;
  json?: boolean;
}) {
  const id = useId();
  const content = useRef<HTMLPreElement>(null);
  const [long, setLong] = useState(false);
  const [full, setFull] = useState(false);
  const [highlight, setHighlight] = useState<{ value: string; lines: CodeToken[][] }>();
  useEffect(() => {
    if (!json || !value) return;
    let active = true;
    void highlightCodeLines(value, "json").then((lines) => {
      if (active && lines) setHighlight({ value, lines });
    }).catch(() => { /* Plain text remains readable if highlighting is unavailable. */ });
    return () => { active = false; };
  }, [json, value]);
  const { state, copy } = useCopyFeedback(copyValue ?? "");
  const copyLabel = state === "copied" ? t("step.detail.copied") : state === "failed" ? t("step.detail.copyFailed") : t("chat.copy");
  useEffect(() => {
    const element = content.current;
    if (!element || full) return;
    const measure = () => setLong(element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [full, value]);

  const lines = json && highlight?.value === value ? highlight?.lines : undefined;
  // one button, drawn only when the block has content; a short value has
  // nothing left to unfold, so it shows no button (a click on it folded the
  // only one and let a test pick it as the Copy button instead)
  const unfoldButton = (
    <button type="button" className={cn(ACTION, "m-1.5 text-xs")} aria-expanded={full} aria-controls={id} onClick={() => setFull(!full)}>
      {t(full ? "fold.showLess" : "rich.table.showAll")}
    </button>
  );
  return (
    <div role="group" aria-label={label} className="min-w-0 overflow-hidden rounded-lg border border-hairline/60 bg-app">
      <div className="flex min-w-0 items-center gap-2 border-b border-hairline/60 py-1 ps-2.5 pe-1.5 text-[11.5px] text-ink-secondary">
        <span className="shrink-0">{label}</span>
        {tool && <span className="min-w-0 truncate font-mono text-ink-tertiary" title={tool}>{tool}</span>}
        <button type="button" className={cn(ACTION, "ms-auto disabled:opacity-50")} disabled={!copyValue} onClick={() => void copy()} aria-label={t("step.detail.copyLabel", { action: copyLabel, label })}>
          {state === "copied" ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
          <span aria-live="polite">{copyLabel}</span>
        </button>
      </div>
      {value ? (
        <pre
          dir="ltr"
          id={id}
          ref={content}
          className={cn(
            "m-0 whitespace-pre-wrap break-words px-2.5 py-2 font-mono text-xs leading-[18px] text-ink",
            !full && "max-h-32 overflow-clip",
            !full && long && "mask-[linear-gradient(to_bottom,currentColor_75%,transparent)]",
          )}
        >{lines ? lines.map((line, row) => (
          <Fragment key={row}>{row > 0 && "\n"}{line.map((token, column) => (
            <span key={column} style={token.style}>{token.content}</span>
          ))}</Fragment>
        )) : value}</pre>
      ) : <p className="m-0 px-2.5 py-2 text-xs text-ink-secondary">{placeholder}</p>}
      {value && (long || full) && unfoldButton}
    </div>
  );
}
