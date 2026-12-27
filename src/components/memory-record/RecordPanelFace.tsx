// A memory record in the bot page's right panel. The sentence stays a line
// until it is opened: the source, the date, Correct, See the email and Erase
// live in that opened sentence. The changes list is a window, not the panel.
import { useRef, type Ref } from "react";
import { Check, ChevronRight, History, MoreHorizontal, Trash2, Undo2, X } from "lucide-react";

import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import { CIRCLE_BUTTON } from "@/lib/circle-button";
import { shellTopbar } from "@/lib/shell-facts";
import { DockedPanelResizeHandle, type DockedPanelSize } from "@/components/DockedPanelResize";
import { PAGE_MENU_IN_PAGE, PAGE_PRIMARY_SMALL_BUTTON, PageMenuItem } from "@/components/content-page";
import { ViewerDialog } from "@/components/ViewerDialog";
import { RecordAvatar } from "@/components/record-window/RecordBlocks";
import { MEMORY_QUIET_BUTTON } from "@/components/memory-manager/MemoryProfileRow";

export interface RecordFactFace {
  /** The row identity: the mark, or the wording when the line has no mark. */
  key: string;
  text: string;
  sourceLine: string;
  quote: string | null;
  corrected?: boolean;
}

export interface RecordChangeFace {
  id: string;
  when: string;
  what: string;
  canUndo: boolean;
}

export interface RecordFaceModel {
  title: string;
  subtitle: string;
  square?: boolean;
  facts: RecordFactFace[];
  openKey: string | null;
  editing: boolean;
  draft: string;
  showQuote: boolean;
  toast: string | null;
  menu: boolean;
  changes: boolean;
  changeRows: RecordChangeFace[];
  busy: boolean;
  missing?: boolean;
}

export interface RecordFaceActions {
  onClose: () => void;
  onOpen: (key: string) => void;
  onCorrect: () => void;
  onDraft: (text: string) => void;
  onSave: () => void;
  onKeep: () => void;
  onErase: () => void;
  onSeeEmail: () => void;
  onMenu: () => void;
  onChanges: () => void;
  onEraseFile: () => void;
  onUndoToast: () => void;
  onUndoChange: (id: string) => void;
  onDone: () => void;
}

const PANEL = "app-docked-panel relative flex h-full min-w-0 shrink-0 flex-col border-l-[0.5px] border-pane-edge bg-[var(--bot-panel-bg)] outline-none max-lg:absolute max-lg:inset-0 max-lg:z-40 max-lg:w-auto!";

export function RecordPanelFace({
  model, actions, panel, motion, asideRef,
}: {
  model: RecordFaceModel;
  actions: RecordFaceActions;
  panel: DockedPanelSize;
  motion?: { "data-open-motion"?: string };
  asideRef?: Ref<HTMLElement>;
}) {
  const menuRef = useRef<HTMLButtonElement>(null);
  const open = model.facts.find((fact) => fact.key === model.openKey) ?? null;
  return (
    <aside
      ref={asideRef}
      role="dialog"
      aria-labelledby="memory-record-title"
      data-memory-record-panel=""
      style={{ width: panel.width }}
      {...motion}
      className={PANEL}
      onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) actions.onClose(); }}
    >
      <DockedPanelResizeHandle label={t("computer.resizeAria")} panel={panel} />
      <div ref={shellTopbar} className="content-topbar relative z-20 flex h-12 shrink-0 items-center justify-end gap-2 px-3">
        <div className="relative">
          <button ref={menuRef} type="button" className={cn(CIRCLE_BUTTON, model.menu && "bg-circle-hover")} aria-label={t("memoryManager.record.menu")} aria-expanded={model.menu} aria-haspopup="menu" onClick={actions.onMenu} data-record-menu="">
            <MoreHorizontal size={18} strokeWidth={1.75} />
          </button>
          {model.menu && (
            <div role="menu" className={PAGE_MENU_IN_PAGE} data-record-menu-open="">
              <PageMenuItem icon={History} onClick={actions.onChanges}>{t("memoryManager.record.changed")}</PageMenuItem>
              <PageMenuItem icon={Trash2} danger onClick={actions.onEraseFile}>{t("memoryManager.record.eraseFile")}</PageMenuItem>
            </div>
          )}
        </div>
        <button type="button" className={CIRCLE_BUTTON} aria-label={t("common.close")} onClick={actions.onClose} data-record-close="">
          <X size={18} strokeWidth={1.75} />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-1 pb-16">
        <div className="flex items-start gap-3 px-3 pb-3">
          <RecordAvatar name={model.title} size="lg" square={model.square} />
          <div className="min-w-0 pt-1">
            <h2 id="memory-record-title" className="truncate text-[18px] font-medium">{model.title}</h2>
            {model.subtitle && <p className="truncate text-[13px] text-ink-secondary">{model.subtitle}</p>}
          </div>
        </div>
        {model.missing ? (
          <p className="px-4 text-[14px] text-ink-secondary">{t("memoryManager.records.error")}</p>
        ) : (
          <>
            <h3 className="px-4 pb-2 text-[13px] font-medium text-ink-secondary">{t("memoryManager.record.knows")}</h3>
            <ul className="flex flex-col gap-1 px-2">
              {model.facts.map((fact) => (
                <li key={fact.key}>
                  {open?.key === fact.key ? (
                    <OpenedSentence fact={fact} model={model} actions={actions} />
                  ) : (
                    <button type="button" data-record-sentence={fact.key} onClick={() => actions.onOpen(fact.key)} className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[14px] hover:bg-hover", open && "opacity-50")}>
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{fact.text}</span>
                      {fact.corrected && <span className="shrink-0 text-[12px] text-ink-secondary">{t("memoryManager.record.corrected")}</span>}
                      <ChevronRight size={15} className="shrink-0 text-ink-secondary" aria-hidden="true" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      {model.toast && (
        <div role="status" data-record-toast="" className="absolute inset-x-3 bottom-3 z-30 flex items-center gap-2 rounded-lg border border-pane-edge bg-raised px-3 py-2 text-[14px] shadow-sm">
          <Check size={14} aria-hidden="true" />
          <span className="min-w-0 flex-1">{model.toast}</span>
          <button type="button" className={MEMORY_QUIET_BUTTON} onClick={actions.onUndoToast} data-record-undo="">{t("memoryManager.record.undo")}</button>
        </div>
      )}
      {model.changes && (
        <ViewerDialog
          size="compact"
          title={t("memoryManager.record.changed")}
          onClose={actions.onDone}
          returnFocus={menuRef.current}
          bodyClassName="overflow-y-auto px-4 py-2"
          actions={<button type="button" className={PAGE_PRIMARY_SMALL_BUTTON} onClick={actions.onDone} data-record-changes-done="">{t("memoryManager.record.done")}</button>}
        >
          <p className="text-[13px] text-ink-secondary [overflow-wrap:anywhere]">{model.title}</p>
          <ul className="flex flex-col" data-record-changes="">
            {model.changeRows.map((row) => (
              <li key={row.id} className="flex items-center gap-3 border-b border-pane-edge px-1 py-3 last:border-0">
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-medium [overflow-wrap:anywhere]">{row.what}</span>
                  <span className="block text-[12px] text-ink-secondary">{row.when}</span>
                </span>
                <button type="button" className={MEMORY_QUIET_BUTTON} disabled={!row.canUndo || model.busy} onClick={() => actions.onUndoChange(row.id)} data-record-change-undo={row.id}>
                  <Undo2 size={14} aria-hidden="true" />{t("memoryManager.record.undo")}
                </button>
              </li>
            ))}
          </ul>
        </ViewerDialog>
      )}
    </aside>
  );
}

function OpenedSentence({ fact, model, actions }: { fact: RecordFactFace; model: RecordFaceModel; actions: RecordFaceActions }) {
  if (model.editing) {
    return (
      <div className="flex flex-col gap-2 rounded-lg bg-hover px-3 py-3" data-record-edit="">
        <textarea value={model.draft} onChange={(event) => actions.onDraft(event.target.value)} rows={3} aria-label={t("memoryManager.record.correct")} className="w-full resize-none rounded-md border border-pane-edge bg-raised px-2 py-1.5 text-[14px] outline-none focus-visible:ring-2 focus-visible:ring-accent/60" data-record-draft="" />
        <p className="text-[13px] text-ink-secondary">{t("memoryManager.record.allBots")}</p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={PAGE_PRIMARY_SMALL_BUTTON} disabled={model.busy || !model.draft.trim()} onClick={actions.onSave} data-record-save="">{t("memoryManager.record.save")}</button>
          <button type="button" className={MEMORY_QUIET_BUTTON} disabled={model.busy} onClick={actions.onKeep}>{t("memoryManager.record.keep")}</button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-hover px-3 py-3" data-record-open="">
      <p className="text-[14px] [overflow-wrap:anywhere]">{fact.text}</p>
      <p className="text-[13px] text-ink-secondary">{fact.sourceLine}</p>
      {model.showQuote && fact.quote && <p className="text-[13px] [overflow-wrap:anywhere]" data-record-quote="">{fact.quote}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={PAGE_PRIMARY_SMALL_BUTTON} disabled={model.busy} onClick={actions.onCorrect} data-record-correct="">{t("memoryManager.record.correct")}</button>
        {fact.quote && <button type="button" className={MEMORY_QUIET_BUTTON} onClick={actions.onSeeEmail}>{t("memoryManager.record.seeEmail")}</button>}
        <button type="button" className={cn(MEMORY_QUIET_BUTTON, "text-danger")} disabled={model.busy} onClick={actions.onErase} data-record-erase="">{t("memoryManager.record.erase")}</button>
      </div>
    </div>
  );
}
