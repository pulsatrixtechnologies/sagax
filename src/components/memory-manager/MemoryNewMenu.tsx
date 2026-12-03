// Memory in My profile (#6183): "+ New note", the title row's one primary action (M-20261201-013). Its menu holds
// what the page's several buttons offered: a new note, a new note in the place shown, a note from a template, a new
// folder and a new collection. An entry the place or the server does not allow is not listed; with nothing but
// "New note" to offer, the button writes the note at once.
import { useRef, useState } from "react";
import { BookOpen, ChevronDown, ChevronRight, FilePlus2, FileStack, FolderPlus, Plus } from "lucide-react";

import { t } from "@/lib/i18n";
import { PAGE_MENU_IN_PAGE, PAGE_PRIMARY_BUTTON, PageMenuItem, PageMenuSeparator, useDismissMenus } from "../content-page";
import type { ListTemplate } from "./MemoryNotesList";

export function MemoryNewMenu({ onNew, here, templates, onTemplate, onNewFolder, onNewCollection }: {
  onNew: () => void;
  /** The tier or folder shown, when a note can be written there. */
  here?: { name: string; onNew: () => void };
  templates: ListTemplate[];
  onTemplate?: (template: ListTemplate) => void;
  onNewFolder?: () => void;
  onNewCollection?: () => void;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useDismissMenus([ref]);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const fromTemplate = onTemplate && templates.length > 0;
  const label = <><Plus size={15} aria-hidden="true" />{t("memoryManager.newNote")}</>;
  if (!here && !fromTemplate && !onNewFolder && !onNewCollection) {
    return <button type="button" className={PAGE_PRIMARY_BUTTON} onClick={onNew} data-memory-create="">{label}</button>;
  }
  const pick = (run: () => void) => { ref.current?.removeAttribute("open"); setTemplatesOpen(false); run(); };
  const Fold = templatesOpen ? ChevronDown : ChevronRight;
  return (
    <details ref={ref} className="relative" data-memory-new="">
      <summary className={PAGE_PRIMARY_BUTTON} data-memory-create="">{label}</summary>
      <div role="menu" aria-label={t("memoryManager.newNote")} className={PAGE_MENU_IN_PAGE}>
        <PageMenuItem icon={FilePlus2} onClick={() => pick(onNew)} data-memory-new-note="">{t("memoryManager.newNote")}</PageMenuItem>
        {here && <PageMenuItem icon={FilePlus2} onClick={() => pick(here.onNew)} data-memory-new-here=""><span className="min-w-0 truncate">{t("memoryManager.newIn", { folder: here.name })}</span></PageMenuItem>}
        {fromTemplate && (
          <>
            <PageMenuItem icon={FileStack} aria-expanded={templatesOpen} onClick={() => setTemplatesOpen((open) => !open)} trailing={<Fold size={14} className="ml-auto shrink-0 text-ink-secondary" aria-hidden="true" />} data-memory-from-template="">
              {t("memoryManager.fromTemplate")}
            </PageMenuItem>
            {templatesOpen && (
              <div role="group" aria-label={t("memoryManager.fromTemplate")} className="contents" data-memory-templates="">
                {templates.map((template) => (
                  <PageMenuItem key={template.key} icon={FileStack} onClick={() => pick(() => onTemplate(template))} style={{ paddingLeft: 26 }}>
                    <span className="min-w-0 truncate">{template.title}</span>
                  </PageMenuItem>
                ))}
              </div>
            )}
          </>
        )}
        {(onNewFolder || onNewCollection) && <PageMenuSeparator />}
        {onNewFolder && <PageMenuItem icon={FolderPlus} onClick={() => pick(onNewFolder)} data-memory-new-folder="">{t("memoryManager.newFolder")}</PageMenuItem>}
        {onNewCollection && <PageMenuItem icon={BookOpen} onClick={() => pick(onNewCollection)} data-memory-new-collection="">{t("memoryManager.collections.new")}</PageMenuItem>}
      </div>
    </details>
  );
}
