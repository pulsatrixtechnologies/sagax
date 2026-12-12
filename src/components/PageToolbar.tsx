import { Check, Highlighter, History, Maximize2, MessageSquare, Palette, Pencil, Play, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import { PAGE_ROUND_BUTTON } from "./PageHeader";
import type { PageMode } from "./page-toolbar-mode";

export type PageAction = {
  id: string;
  Icon: LucideIcon;
  label: string;
  title?: string;
  checked?: boolean;
  run(): void;
};

const icons = {
  comments: MessageSquare, annotate: Highlighter, versions: History, edit: Pencil,
  design: Palette, fullscreen: Maximize2, present: Play,
};

export function PageButton({ action, ...data }: { action: PageAction } & Record<`data-${string}`, string>) {
  const { Icon, label, checked, run } = action;
  return (
    <button type="button" {...data} aria-label={label} title={action.title ?? label} aria-pressed={checked}
      className={cn(PAGE_ROUND_BUTTON, "window-no-drag", checked && "border-accent bg-accent/15 text-accent hover:bg-accent/20")}
      onClick={() => run()}>
      <Icon size={17} aria-hidden="true" />
    </button>
  );
}

export function PageModeStatus({ mode, label, done, doneLabel, onDone }: {
  mode: PageMode;
  label: string;
  done: string;
  doneLabel: string;
  onDone(): void;
}) {
  return (
    <div data-page-mode={mode} className="flex items-center gap-2">
      <PageButton data-page-mode-name="" action={{ id: mode, Icon: icons[mode], label, checked: true, run: onDone }} />
      <PageButton data-page-mode-done="" action={{ id: "done", Icon: Check, label: doneLabel, title: done, run: onDone }} />
    </div>
  );
}
