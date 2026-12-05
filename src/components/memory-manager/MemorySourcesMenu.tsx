// Memory in My profile (#6183): the "All notes ▾" chip of the toolbar. It replaces the sources rail
// (MemorySidebar.tsx, D-20261202-016): the same lists (All notes, Teams, Pinned, Recent, Review), the same tiers with
// their folders (a bot is a folder of My memory with its Topics and Logs) and the same Tidy up lists (Collections,
// Archived, Trash), each with its count, built from the one model the rail reads (useMemoryExplorer.tsx). The chip
// names the place shown; picking All notes clears it. Under them: "Open a note" (the quick switcher, Cmd+O) and what
// the place shown allows (a new note or folder there, its rename, its delete, and what it is linked to). An action a
// folder does not allow is not listed.
import { useRef, type ReactNode } from "react";
import { Bot, Check, ChevronDown, Folder, FolderPlus, Pencil, Plus, Search, Trash2, type LucideIcon } from "lucide-react";

import { CIRCLE_LABEL_BUTTON } from "@/lib/circle-button";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { PAGE_MENU_COUNT, PAGE_MENU_IN_PAGE, PageMenuItem, PageMenuSeparator, useDismissMenus } from "../content-page";
import { MENU_ROW } from "../menu-look";
import { RenameField, type MemoryRowActionKind, type MemorySidebarFolder, type MemorySidebarNav, type MemorySidebarTier } from "./MemorySidebar";
import { Swatch } from "./memory-ui";

const ACTION_ICON: Record<MemoryRowActionKind, LucideIcon> = { new: Plus, newFolder: FolderPlus, rename: Pencil, delete: Trash2 };
/** A group's grey label inside the menu (the rail's LISTS, TIERS, TIDY UP). */
const GROUP = "px-2 pb-1 pt-2 text-[12px] leading-4 text-ink-tertiary";

/** The tier or the folder shown, with what it allows: the rail's row, found by its `current` mark. */
function placeShown(tiers: MemorySidebarTier[]): MemorySidebarTier | MemorySidebarFolder | undefined {
  for (const tier of tiers) {
    if (tier.current) return tier;
    for (const folder of tier.folders) {
      if (folder.current) return folder;
      const child = folder.children?.find((entry) => entry.current);
      if (child) return child;
    }
  }
  return undefined;
}

function count(value: number | null | undefined, current: boolean): ReactNode {
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
      {value != null && <span className={cn(PAGE_MENU_COUNT, "ml-0")} data-memory-source-count="">{value}</span>}
      {current && <Check size={14} className="text-ink-secondary" aria-hidden="true" />}
    </span>
  );
}

function FolderRows({ folders, depth, pick }: { folders: MemorySidebarFolder[]; depth: number; pick: (open: () => void) => void }) {
  return (
    <>
      {folders.map((folder) => {
        const Icon = folder.icon === "bot" ? Bot : Folder;
        return (
          <div key={folder.key} className="contents">
            <button type="button" role="menuitem" {...folder.data} title={folder.title ?? folder.name} aria-current={folder.current ? "true" : undefined}
              onClick={() => pick(folder.onOpen)} className={MENU_ROW} style={{ paddingLeft: 8 + depth * 18 }} data-memory-folder-link={folder.unlinked ? "none" : folder.leading ? "bot" : undefined}>
              {folder.leading ?? <Icon size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />}
              <span className="min-w-0 truncate">{folder.name}</span>
              {count(folder.count, folder.current)}
            </button>
            {folder.children?.length ? <FolderRows folders={folder.children} depth={depth + 1} pick={pick} /> : null}
          </div>
        );
      })}
    </>
  );
}

export function MemorySourcesMenu({ label, shortcut, lists, tidy, tiers, switcher, onOpenSwitcher, renaming, setRenaming, loading, footer }: {
  /** The place shown: "All notes", a list, a tier or a folder. */
  label: string;
  /** "⌘O" on a Mac, "Ctrl+O" elsewhere. */
  shortcut: string;
  lists: MemorySidebarNav[];
  tidy: MemorySidebarNav[];
  tiers: MemorySidebarTier[];
  /** The quick switcher, drawn under the chip while open. */
  switcher?: ReactNode;
  onOpenSwitcher: () => void;
  renaming: string | null;
  setRenaming: (key: string | null) => void;
  loading: ReactNode;
  footer: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useDismissMenus([ref]);
  const close = () => ref.current?.removeAttribute("open");
  const listRef = useRef<HTMLDivElement>(null);
  // Opened on a folder far down the list: the place shown is brought into sight
  const showCurrent = () => {
    const list = listRef.current;
    const current = ref.current?.open ? list?.querySelector<HTMLElement>("[aria-current]") : null;
    if (!list || !current) return;
    const top = current.offsetTop;
    if (top < list.scrollTop || top + current.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = Math.max(0, top - list.clientHeight / 2);
  };
  const pick = (open: () => void) => { close(); open(); };
  const shown = placeShown(tiers);
  const folder = shown && "icon" in shown ? shown : undefined;
  const removal = folder?.menu?.items.filter((item) => !item.disabledReason) ?? [];
  const nav = (item: MemorySidebarNav) => (
    <PageMenuItem key={item.id} icon={item.icon} current={item.current} trailing={count(item.count, item.current)} onClick={() => pick(item.onOpen)} data-memory-nav={item.id}>
      {item.label}
      {item.dot && <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" data-memory-nav-dot="" />}
    </PageMenuItem>
  );
  return (
    <div className="relative min-w-0 max-w-full" data-memory-sources-chip="">
      <details ref={ref} className="group relative min-w-0" onToggle={showCurrent} data-memory-sources-menu="">
        <summary aria-label={`${t("memoryManager.sidebarLabel")}: ${label}`} title={t("memoryManager.sidebarLabel")}
          className={cn(CIRCLE_LABEL_BUTTON, "max-w-full cursor-pointer list-none gap-1 text-[14px] font-normal leading-5 group-open:bg-circle-hover [&::-webkit-details-marker]:hidden")}>
          <span className="min-w-0 truncate" data-memory-scope-label="">{label}</span>
          <ChevronDown size={14} className="shrink-0 text-ink-secondary" aria-hidden="true" />
        </summary>
        <div role="menu" aria-label={t("memoryManager.sidebarLabel")} className={cn(PAGE_MENU_IN_PAGE, "left-0 right-auto")}>
          {/* the sources scroll; what the place shown allows stays in sight under them */}
          <div ref={listRef} className="relative flex max-h-[min(44vh,400px)] min-w-0 flex-col gap-0.5 overflow-y-auto" data-memory-sources-list="">
          {lists.map(nav)}
          {loading}
          {tiers.map((tier) => (
            <div key={tier.key} className="contents" data-memory-tier-section={tier.key}>
              <button type="button" role="menuitem" {...tier.data} title={tier.title ?? tier.name} aria-current={tier.current ? "true" : undefined} onClick={() => pick(tier.onOpen)} className={cn(MENU_ROW, "mt-1")}>
                <Swatch color={tier.color} />
                <span className="min-w-0 truncate font-medium">{tier.name}</span>
                {count(tier.count, tier.current)}
              </button>
              <FolderRows folders={tier.folders} depth={1} pick={pick} />
            </div>
          ))}
          {tidy.length > 0 && <p className={GROUP}>{t("memoryManager.tidyUp")}</p>}
          {tidy.map(nav)}
          {footer}
          </div>
          <PageMenuSeparator />
          <PageMenuItem icon={Search} onClick={() => pick(onOpenSwitcher)} trailing={<kbd className="ml-auto shrink-0 pl-2 font-sans text-[12px] text-ink-tertiary" aria-hidden="true">{shortcut}</kbd>} aria-keyshortcuts={shortcut === "⌘O" ? "Meta+O" : "Control+O"} data-memory-switcher-open="">
            {t("memoryManager.openNote")}
          </PageMenuItem>
          {shown && (shown.actions.length > 0 || folder?.menu) && (
            <div className="contents" data-memory-place-actions="">
              <p className={cn(GROUP, "truncate")}>{shown.name}</p>
              {folder?.menu?.lines.map((line, index) => <p key={index} className="px-2 pb-1 text-[12px] leading-4 text-ink-secondary" data-memory-folder-menu-line="">{line}</p>)}
              {shown.actions.map((action) => (
                action.kind === "rename" && folder?.onRename && renaming === folder.key
                  ? <div key={action.kind} className="flex px-1 py-0.5"><RenameField name={folder.name} onSubmit={(next) => { setRenaming(null); close(); folder.onRename?.(next); }} onCancel={() => setRenaming(null)} /></div>
                  : <PageMenuItem key={action.kind} icon={ACTION_ICON[action.kind]} onClick={() => (action.kind === "rename" ? action.onClick() : pick(action.onClick))} data-memory-row-action={action.kind}>{action.label}</PageMenuItem>
              ))}
              {removal.map((item) => (
                <PageMenuItem key={item.id} icon={Trash2} danger onClick={() => pick(item.onSelect)} data-memory-folder-menu-item={item.id}>{item.label}</PageMenuItem>
              ))}
            </div>
          )}
        </div>
      </details>
      {switcher && <div className="absolute -left-2 right-0 top-full">{switcher}</div>}
    </div>
  );
}
