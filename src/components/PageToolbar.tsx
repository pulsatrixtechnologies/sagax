import { cn } from "@/lib/cn";
import type { PageMode } from "./page-toolbar-mode";

const PAGE_WORD_BUTTON = "inline-flex h-9 items-center gap-1.5 rounded-full border border-hairline/50 bg-raised px-3.5 text-[13px] font-medium text-ink shadow-sm hover:bg-raised-hover disabled:opacity-40";

const PAGE_STATUS_PILL = "inline-flex h-9 max-w-[min(14rem,30cqw)] items-center truncate rounded-full border border-hairline/50 bg-raised px-3.5 text-[13px] font-medium text-ink shadow-sm";

export function PageModeStatus({ mode, label, done, doneLabel, onDone }: {
  mode: PageMode;
  label: string;
  done: string;
  doneLabel: string;
  onDone(): void;
}) {
  return (
    <div data-page-mode={mode} className="flex items-center gap-2">
      <span data-page-mode-name role="status" title={label} className={cn(PAGE_STATUS_PILL, "window-no-drag")}><span className="truncate">{label}</span></span>
      <button type="button" data-page-mode-done aria-label={doneLabel} title={doneLabel} onClick={onDone}
        className={cn(PAGE_WORD_BUTTON, "window-no-drag")}>
        {done}
      </button>
    </div>
  );
}
