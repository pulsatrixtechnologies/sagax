// Annotation mode of an open page: a click on an element of the page leaves
// a numbered note here; the person writes what should change, then sends
// the notes to the bot as one message, or keeps one as a comment.
import { useId, useState } from "react";
import { Check, ChevronDown, Highlighter, MessageSquare, Send, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { REVEAL_SHELL_CLASS, useReveal } from "../MenuMotion";
import { PageModePanel, PANEL_CARD, PANEL_FIELD, PANEL_GROWING, PANEL_ICON_BUTTON, PanelEmpty, PanelIntro, PanelNotice, PanelQuote, type PanelShell } from "./PageModePanel";
import { MAX_ANNOTATIONS, type Annotation } from "./page-mode-data";

export function PageAnnotationsPanel({ shell, annotations, setAnnotations, sent, busy, message, onSend, onComment }: {
  shell: PanelShell;
  annotations: Annotation[];
  /** Exactly what Send writes in the conversation, readable before it goes. */
  message: string;
  setAnnotations(update: (list: Annotation[]) => Annotation[]): void;
  sent: boolean;
  busy: boolean;
  onSend(): void;
  onComment(item: Annotation): Promise<boolean>;
}) {
  // the notes kept as a comment since the panel opened, with the text that
  // was kept: the button says so only while the note still holds that text
  const [kept, setKept] = useState<{ n: number; note: string }[]>([]);
  const keep = async (item: Annotation) => {
    if (await onComment(item)) setKept((list) => [...list.filter((entry) => entry.n !== item.n), { n: item.n, note: item.note }]);
  };
  const isKept = (item: Annotation) => kept.some((entry) => entry.n === item.n && entry.note === item.note);
  const none = annotations.length === 0;
  return (
    <PageModePanel {...shell} panel="annotate" icon={Highlighter} count={annotations.length}
      footer={
        <div className="flex justify-end">
          <button type="button" data-page-annotation-send disabled={none} className="ui-button ui-button-primary" onClick={onSend}>
            <Send size={13} aria-hidden="true" />{t("pages.annotate.send")}
          </button>
        </div>
      }>
      {sent && <PanelNotice tone="success">{t("pages.annotate.sent")}</PanelNotice>}
      {none
        ? <PanelEmpty icon={Highlighter} title={t("pages.annotate.empty")} live>{t("pages.annotate.hint")}</PanelEmpty>
        : <PanelIntro live>{t("pages.annotate.hint")}</PanelIntro>}
      {!none && (
        <ol aria-label={t("pages.annotate.count", { count: String(annotations.length) })} className="flex flex-col gap-2">
          {annotations.map((item) => (
            <li key={item.n} data-page-annotation={item.n} className={cn(PANEL_CARD, "flex flex-col gap-2 p-3")}>
              <div className="flex items-center gap-2">
                <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-accent px-1 text-[11px] font-semibold tabular-nums text-accent-ink">{item.n}</span>
                <PanelQuote plain tag={item.anchor.tag} text={item.anchor.text} path={item.anchor.path} />
                <button type="button" className={cn(PANEL_ICON_BUTTON, "-my-1 -mr-1.5")} aria-label={t("pages.annotate.remove")} title={t("pages.annotate.remove")}
                  onClick={() => setAnnotations((list) => list.filter((entry) => entry.n !== item.n))}><X size={14} aria-hidden="true" /></button>
              </div>
              <textarea aria-label={t("pages.annotate.note", { n: String(item.n) })} placeholder={t("pages.annotate.placeholder")} value={item.note} rows={2} maxLength={2000}
                onChange={(event) => { const note = event.target.value; setAnnotations((list) => list.map((entry) => (entry.n === item.n ? { ...entry, note } : entry))); }}
                className={cn(PANEL_FIELD, PANEL_GROWING)} />
              <div>
                <button type="button" data-page-annotation-keep disabled={busy} className="ui-button ui-button-sm" onClick={() => void keep(item)}>
                  {isKept(item) ? <Check size={13} aria-hidden="true" className="text-success" /> : <MessageSquare size={13} aria-hidden="true" />}
                  {t("pages.annotate.asComment")}
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
      {annotations.length >= MAX_ANNOTATIONS && <PanelNotice tone="warning">{t("pages.annotate.full", { max: String(MAX_ANNOTATIONS) })}</PanelNotice>}
      {!none && <MessagePreview message={message} />}
    </PageModePanel>
  );
}

/** What Send will write in the conversation, word for word, folded until
 * the person asks to read it. */
function MessagePreview({ message }: { message: string }) {
  const [open, setOpen] = useState(false);
  const reveal = useReveal(open);
  const id = useId();
  return (
    <div data-page-annotation-preview={open ? "open" : "closed"}>
      <button type="button" aria-expanded={open} aria-controls={reveal.shown ? id : undefined} onClick={() => setOpen(!open)}
        className="inline-flex min-h-7 items-center gap-1 rounded-md px-0.5 text-[12px] font-medium leading-4 text-ink-secondary transition-colors duration-micro ease-standard hover:text-ink motion-reduce:transition-none">
        {t("pages.annotate.messagePreview")}
        <ChevronDown size={13} aria-hidden="true" className={cn("transition-transform duration-micro ease-standard motion-reduce:transition-none", open && "rotate-180")} />
      </button>
      {reveal.shown && (
        <div id={id} className={REVEAL_SHELL_CLASS} {...reveal.shellProps} {...reveal.exitProps}>
          <div className="overflow-hidden">
            <pre data-page-annotation-message className={cn(PANEL_CARD, "mt-1.5 max-h-48 overflow-auto whitespace-pre-wrap break-words px-3 py-2.5 font-sans text-[12px] leading-[18px] text-ink-secondary")}>{message}</pre>
          </div>
        </div>
      )}
    </div>
  );
}
