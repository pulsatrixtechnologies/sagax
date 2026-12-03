// Memory in My profile (#6183): the title row and the toolbar every tab shares (the approved mock-up, version 12).
// The title with the count of notes in its grey line and ONE primary action, "+ New note" (MemoryNewMenu.tsx); then
// Notes, Map, Tags and Quality, the "All notes ▾" chip that replaces the sources rail (MemorySourcesMenu.tsx), the
// search of the Notes list, and the round "⋯": the list's view, filters and order when Notes shows, then Proposals
// to review, Import, Refresh and Trash, which every tab keeps. The Undo notice and an error sit under the toolbar.
import { useRef, type ReactNode } from "react";
import { Brain, CircleCheck, FilterX, FolderInput, RefreshCw, Trash2 } from "lucide-react";

import { t } from "@/lib/i18n";
import { PAGE_MENU_COUNT, PageHeader, PageMenu, PageMenuItem, PageMenuSeparator, PageSegment, useDismissMenus } from "../content-page";
import { MemoryNewMenu } from "./MemoryNewMenu";
import { MemorySourcesMenu } from "./MemorySourcesMenu";
import { MemoryNotices } from "./memory-ui";
import type { MemoryManagerState } from "./useMemoryManagerState";

export function MemoryProfileHeader({ memory, search, filters, badge, onClearFilters, extra, onNewCollection }: {
  memory: MemoryManagerState;
  /** The Notes list's search. */
  search?: ReactNode;
  /** The Notes list's view, filters and order, at the top of "⋯". */
  filters?: ReactNode;
  /** How many filters narrow the list: the small count on "⋯". */
  badge?: number;
  /** "Clear the filters", while one is set. */
  onClearFilters?: () => void;
  /** A last entry of "⋯" for the place shown (Empty the trash). */
  extra?: (close: () => void) => ReactNode;
  onNewCollection?: () => void;
}) {
  const {
    mac, view, setView, place, counts, targets, canNewHere, listTitle, templates, fromTemplate, defaultTarget, startCreate, goPlace, setMapFocus,
    scoped, scopeLabel, lists, tidy, explorerTiers, switcher, setSwitcherOpen, renaming, setRenaming, explorerLoading, explorerFooter,
    importDestinations, setImportOpen, refresh, pxSource, trashRows, error, notice, setNotice,
  } = memory;
  const menuRef = useRef<HTMLDetailsElement>(null);
  useDismissMenus([menuRef]);
  const close = () => menuRef.current?.removeAttribute("open");
  const count = counts.all === 1 ? t("memoryManager.noteCountOne") : t("memoryManager.noteCount", { count: counts.all });
  const here = canNewHere && (place.kind === "tier" || place.kind === "folder")
    ? { name: listTitle, onNew: () => { const { target, folder } = defaultTarget(); startCreate(target, folder); } }
    : undefined;
  // a folder is a Perspicax tier's: the tier shown when it has folders, else the first that does
  const folderTarget = [defaultTarget().target, ...targets].find((target) => target?.freeFolder);
  const menu = (
    <PageMenu name="memory" menuRef={menuRef} label={t("memoryManager.more")} badge={badge || undefined}>
      {/* the filters scroll; the page's actions stay in sight under them */}
      {filters && <div className="flex max-h-[min(40vh,360px)] min-w-0 flex-col gap-0.5 overflow-y-auto" data-memory-menu-filters="">{filters}</div>}
      {onClearFilters && <PageMenuItem icon={FilterX} onClick={onClearFilters} data-memory-filter-clear="">{t("memoryManager.filter.clear")}</PageMenuItem>}
      {filters && <PageMenuSeparator />}
      <PageMenuItem icon={CircleCheck} onClick={() => { close(); goPlace({ kind: "review" }, true); }} trailing={counts.review > 0 ? <span className={PAGE_MENU_COUNT}>{counts.review}</span> : undefined} data-memory-menu-proposals="">
        {t("memoryManager.proposals")}
      </PageMenuItem>
      {importDestinations.length > 0 && <PageMenuItem icon={FolderInput} onClick={() => { close(); setImportOpen(true); }} data-memory-import-open="">{t("memoryManager.import.title")}</PageMenuItem>}
      <PageMenuItem icon={RefreshCw} onClick={() => { close(); refresh(); }} data-memory-refresh="">{t("memoryManager.refresh")}</PageMenuItem>
      {(pxSource || trashRows.length > 0) && <PageMenuItem icon={Trash2} onClick={() => { close(); goPlace({ kind: "trash" }, true); }} data-memory-menu-trash="">{t("memoryManager.nav.trash")}</PageMenuItem>}
      {extra?.(close)}
    </PageMenu>
  );
  return (
    <PageHeader
      name="memory"
      icon={Brain}
      title={t("memoryManager.title")}
      subtitle={<span data-memory-count="">{t("memoryManager.profile.subtitle", { count })}</span>}
      actions={targets.length > 0 ? (
        <MemoryNewMenu
          onNew={() => startCreate()}
          here={here}
          templates={templates}
          onTemplate={canNewHere ? (template) => void fromTemplate(template) : undefined}
          onNewFolder={folderTarget ? () => startCreate(folderTarget, undefined, { newFolder: true }) : undefined}
          onNewCollection={onNewCollection}
        />
      ) : undefined}
      primary={<>
        <div className="flex min-w-0 max-w-full" data-memory-views="">
          <PageSegment label={t("memoryManager.viewLabel")} value={view} onChange={(next) => { setView(next); if (next !== "map") setMapFocus(null); }} options={[
            { value: "notes" as const, label: t("memoryManager.viewNotes") },
            { value: "map" as const, label: t("memoryManager.viewMap") },
            { value: "tags" as const, label: t("memoryManager.viewTags") },
            { value: "quality" as const, label: t("memoryManager.viewQuality") },
          ]} />
        </div>
        <MemorySourcesMenu
          label={scoped ? scopeLabel : t("memoryManager.nav.all")}
          shortcut={mac ? "⌘O" : "Ctrl+O"}
          lists={lists}
          tidy={tidy.filter((item) => item.id !== "import")}
          tiers={explorerTiers}
          switcher={switcher}
          onOpenSwitcher={() => setSwitcherOpen(true)}
          renaming={renaming}
          setRenaming={setRenaming}
          loading={explorerLoading}
          footer={explorerFooter}
        />
        {search
          // the search and the "⋯" stay side by side: on a narrow page they go to the next line together
          ? <div className="ml-auto flex min-w-[174px] flex-1 items-center justify-end gap-2 [&>[data-page-menu]]:ml-0" data-memory-toolbar-end="">{search}{menu}</div>
          : menu}
      </>}
      below={<MemoryNotices error={error} notice={notice} onDismiss={() => setNotice(null)} />}
    />
  );
}
