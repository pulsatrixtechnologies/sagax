import { useEffect, useRef, useState } from "react";
import { ChevronRight, Layers, Loader2 } from "lucide-react";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { cn } from "@/lib/cn";
import { activeLocale, t } from "@/lib/i18n";
import { useConfirm } from "../ConfirmProvider";
import { BotProjectDialog, FolderActions, FolderIcon, FolderIconPopover, FolderRenameField } from "../BotProjects";
import { UngroupedThreads } from "../UngroupedThreads";
import { listedRows, nextThreadListMode, type ThreadListChoice, type ThreadListMode } from "../../../shared/background-threads";
import { useFolderMemory } from "../sidebar-folder-memory";
import { orderedThreadList, SidebarThreadRow, stampClock, threadRecency, useRelativeNow, useSnoozeExpiry, visibleSidebarThreads } from "../SidebarThreadRow";
import { hideSettledThreads, useHideSettledThreads } from "@/lib/hide-settled-threads";
import { draggedFolder, draggedThread, FOLDER_DRAG_TYPE, THREAD_DRAG_TYPE, moveFolder, placeFolder } from "@/lib/folder-order";
import { useMenuInWindow } from "../menu-look";
import { useHeldMenuMotion } from "../MenuMotion";
import { VirtualRow } from "../VirtualRow";
import { readableError } from "@/lib/plain-error";
import { ProjectFolderPlaceLine } from "../projects/SidebarProjects";
import { ThreadListMenu } from "./ThreadListMenu";
import type { AppState, BotProject, FolderOwnerKind } from "@/state/store";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import type { NewThreadChoice } from "@/lib/confidential-thread";

/** Scroll the row of a thread the person asked to open into view, once the
 * switch has landed and that thread is the one on screen. `block: nearest`
 * keeps an already-visible row still. */
export function useRevealedThreadRow(reveal: AppState["revealThread"], currentThreadId: string | null) {
  useEffect(() => {
    if (!reveal || reveal.threadId !== currentThreadId) return;
    const row = document.querySelector<HTMLElement>(`[data-sidebar-thread-row="${CSS.escape(reveal.threadId)}"]`);
    row?.scrollIntoView({ block: "nearest" });
  }, [reveal, currentThreadId]);
}
/** Rows of a thread list are virtualized at this estimate (#2755). */
export const SIDEBAR_THREAD_ROW_ESTIMATE = 30;

/** One row of a thread tree: what SidebarThreadRow reads, plus the folder
 * the thread is filed under. */
export type ThreadTreeTask = Parameters<typeof SidebarThreadRow>[0]["task"] & { projectId?: string; routineRunId?: string };
type ThreadTreeActions = Omit<Parameters<typeof SidebarThreadRow>[0], "task" | "ownerId" | "current" | "compact" | "folders" | "activityLabel" | "now" | "locale">;

/** The thread tree under one sidebar row: project folders (collapsed until
 * opened, or until the selected thread is in that folder), then ungrouped
 * rows. No section titles. Visibility folds old threads away. Pins stay,
 * then the newest update. Waiting and working stay visible as status, not
 * as a sort key.
 * One tree for every owner of threads: a bot (BotThreadList) and a
 * conversation with a person (PersonThreadList); the owner decides only
 * where its actions go. */
export function ThreadTree({ ownerId, ownerName, owner, folderOwner, openThreadId, tasks: ownTasks, projects, selected, density, query, hidden, actions, rowState, activeActivityLabel, onNew, onNewKind, onNewInFolder, onReorder, canMarkRead, markRead, bulk, background, apartRows, listChoice, children }: {
  ownerId: string;
  ownerName: string;
  owner: FolderOwnerKind;
  /** What the folder dialog edits (a bot, or the group). */
  folderOwner: Parameters<typeof BotProjectDialog>[0]["bot"];
  openThreadId: string;
  tasks: ThreadTreeTask[];
  projects: BotProject[];
  selected: boolean;
  density: SidebarDensity;
  query: string;
  hidden: boolean;
  actions: ThreadTreeActions;
  /** Live state a row shows beside the stored thread (a bot thread's turn). */
  rowState?: (task: ThreadTreeTask) => Partial<ThreadTreeTask>;
  activeActivityLabel?: string;
  onNew: (projectId?: string) => void;
  /** Bot threads: the New thread menu's two kinds, ordinary and confidential
   * (src/lib/confidential-thread.ts newThreadChoices), in place of the
   * single New thread item. Absent: the single item. */
  onNewKind?: { choices: NewThreadChoice[]; create: (confidential: boolean) => void };
  /** A new thread in a working folder the person picks (a bot's owner or an
   * admin, Advanced mode): opens NewTaskFolderDialog. Absent: no such item. */
  onNewInFolder?: () => void;
  onReorder: (projectIds: string[], onSaved: () => void, onError: (message: string) => void) => void;
  canMarkRead: (projectId: string) => boolean;
  markRead: (projectId: string) => Promise<void>;
  /** Archive all threads / Delete all threads in the list's menu: how many
   * each would take, and the action (useBulkThreadActions). Absent: neither. */
  bulk?: { archive: number; delete: number; onArchiveAll: () => void; onDeleteAll: () => void };
  /** A bot's background threads (shared/background-threads.ts): never in the
   * list, shown instead of it by the list menu's "Show background". */
  background?: ThreadTreeTask[];
  /** Rows that count toward six of their own in the folded list (the
   * threads bots opened, with Show Bot threads on, #5289). */
  apartRows?: (task: ThreadTreeTask) => boolean;
  /** Present for a bot: the default list draws a swept thread open, and the
   * archived view classifies the same rows before that projection. */
  listChoice?: ThreadListChoice;
  children?: React.ReactNode;
}) {
  const confirm = useConfirm();
  const [listMode, setListMode] = useState<ThreadListMode>("default");
  const backgroundShown = listMode === "background" && Boolean(background?.length);
  const settledView = listMode === "archived";
  // Archived wins over Show background. It reads the original rows, not the
  // default list's copy that clears a sweep archive.
  const tasks = settledView ? ownTasks : backgroundShown ? background! : listChoice ? listedRows(ownTasks, listChoice) : ownTasks;
  const revealThread = useStoreSelector((current) => current.revealThread);
  const dispatch = useStoreDispatch();
  const now = useRelativeNow();
  const [folderMenu, setFolderMenu] = useState<{ projectId: string; left: number; top: number } | null>(null);
  const [markingRead, setMarkingRead] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [readStatus, setReadStatus] = useState("");
  const [reordering, setReordering] = useState(false);
  const [reorderError, setReorderError] = useState<string | null>(null);
  const [reorderStatus, setReorderStatus] = useState("");
  const [folderDrop, setFolderDrop] = useState<{ id: string; place: "before" | "after" } | null>(null);
  const draggingFolder = useRef<string | null>(null);
  const [threadDrop, setThreadDrop] = useState<string | "out" | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const [renamingProject, setRenamingProject] = useState<string | null>(null);
  const [iconProject, setIconProject] = useState<string | null>(null);
  const iconButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const createAnchorRef = useRef<HTMLDivElement>(null);
  const [listMenu, setListMenu] = useState<{ left: number; top: number } | null>(null);
  const listMenuRef = useRef<HTMLDivElement>(null);
  const listMenuMotion = useHeldMenuMotion(listMenu);
  const currentTask = tasks.find((task) => task.threadId === openThreadId);
  const { isOpen, toggleFolder } = useFolderMemory(`${owner}:${ownerId}`, selected ? openThreadId : null, currentTask ? currentTask.projectId : null, revealThread);
  useSnoozeExpiry(tasks);
  // Pin, then newest update. Search keeps the same order among matches.
  // Background threads are listed whole, archived ones included: the
  // server archives them once they are done. Hiding settled threads folds
  // archived and closed rows, including on show all (#7159).
  const hideSettled = useHideSettledThreads();
  const visibleTasks = orderedThreadList(visibleSidebarThreads(tasks, openThreadId, query, projects, showAll || backgroundShown, backgroundShown ? undefined : apartRows, hideSettled && !backgroundShown && !settledView, settledView));
  // A folder rises with the thread of its that sits highest in that order.
  // An empty index sorts last. Saved order breaks ties, and still governs
  // move up and down.
  const visibleProjectIndex = (projectId: string) => visibleTasks.findIndex((task) => task.projectId === projectId);
  const folderRank = (projectId: string) => {
    const index = visibleProjectIndex(projectId);
    return index < 0 ? Number.POSITIVE_INFINITY : index;
  };
  const orderedProjects = query ? projects : [...projects].sort((a, b) => folderRank(a.id) - folderRank(b.id) || projects.indexOf(a) - projects.indexOf(b));
  useRevealedThreadRow(revealThread, selected ? openThreadId : null);
  const locale = activeLocale();
  const renderThread = (task: ThreadTreeTask) => {
    return <VirtualRow key={task.threadId} rowKey={`thread:${density}:${task.threadId}`} initiallyShown eager={task.threadId === openThreadId} estimate={SIDEBAR_THREAD_ROW_ESTIMATE}>
      <SidebarThreadRow task={{ ...task, ...rowState?.(task) }} ownerId={ownerId} current={selected && task.threadId === openThreadId} compact={density === "compact" || density === "tight"} folders={projects} activityLabel={task.threadId === openThreadId ? activeActivityLabel : undefined}
        now={stampClock(threadRecency(task), now)} locale={locale} {...actions} />
    </VirtualRow>;
  };
  const projectIds = projects.map((project) => project.id);
  const projectForIcon = projects.find((project) => project.id === iconProject);
  const saveOrder = (ids: string[], onSaved?: () => void) => {
    if (reordering || ids.every((id, index) => id === projectIds[index])) return;
    setReordering(true); setReorderError(null); setReorderStatus(t("folder.reordering"));
    onReorder(ids,
      () => { setReordering(false); setReorderStatus(t("folder.reordered")); onSaved?.(); },
      (message) => { setReordering(false); setReorderStatus(""); setReorderError(message); });
  };
  const resetFolderDrag = () => { draggingFolder.current = null; setFolderDrop(null); };
  const readFolder = async (projectId: string, onSaved: () => void) => {
    if (markingRead) return;
    setMarkingRead(true); setReadError(null); setReadStatus(t("folder.markingRead"));
    try {
      await markRead(projectId);
      setReadStatus(t("folder.markedRead"));
      onSaved();
    } catch (error) {
      setReadError(readableError(error));
      setReadStatus("");
    } finally { setMarkingRead(false); }
  };
  const taskIds = tasks.map((task) => task.threadId);
  const acceptThreadDrop = (event: React.DragEvent, target: string | "out") => {
    if (!event.dataTransfer?.types.includes(THREAD_DRAG_TYPE) || !actions.onMove) return false;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    setThreadDrop(target);
    return true;
  };
  const dropThreadOn = (event: React.DragEvent, folderId: string | null) => {
    if (!event.dataTransfer?.types.includes(THREAD_DRAG_TYPE) || !actions.onMove) return false;
    event.preventDefault();
    event.stopPropagation();
    const threadId = draggedThread(event.dataTransfer.getData(THREAD_DRAG_TYPE), ownerId, taskIds);
    setThreadDrop(null);
    if (!threadId) return true;
    const task = tasks.find((entry) => entry.threadId === threadId);
    if (!task) return true;
    const current = projects.some((project) => project.id === task.projectId) ? task.projectId ?? null : null;
    if (current === folderId) return true;
    actions.onMove(task, folderId);
    return true;
  };
  useEffect(() => {
    const clear = () => setThreadDrop(null);
    window.addEventListener("dragend", clear);
    return () => window.removeEventListener("dragend", clear);
  }, []);
  useEffect(() => {
    if (!listMenu) return;
    listMenuRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const outside = (event: MouseEvent) => {
      if (event.target instanceof Node && !listMenuRef.current?.contains(event.target)) setListMenu(null);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setListMenu(null); };
    window.addEventListener("mousedown", outside);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", outside);
      window.removeEventListener("keydown", onKey);
    };
  }, [listMenu]);
  const listMenuPosition = listMenuMotion.value && { left: listMenuMotion.value.left, top: listMenuMotion.value.top };
  useMenuInWindow(listMenuRef, listMenuPosition);
  return (
    <div hidden={hidden} role="group" aria-label={t("task.namedList", { name: ownerName })}
      onContextMenu={(event) => {
        if (event.defaultPrevented) return;
        event.preventDefault();
        setListMenu({ left: event.clientX, top: event.clientY });
      }}
      onDragOver={(event) => {
        if (acceptThreadDrop(event, "out")) return;
        if (event.dataTransfer.types.includes(FOLDER_DRAG_TYPE)) event.stopPropagation();
      }}
      onDrop={(event) => {
        if (dropThreadOn(event, null)) return;
        if (event.dataTransfer.types.includes(FOLDER_DRAG_TYPE)) { event.preventDefault(); event.stopPropagation(); resetFolderDrag(); }
      }}
      data-sidebar-thread-drop={threadDrop === "out" ? "out" : undefined}
      className={cn("relative mb-2 space-y-0.5", threadDrop === "out" && "rounded-md ring-1 ring-inset ring-accent/40")}>
      {!hidden && <>
      {orderedProjects.map((project) => {
        const index = projects.indexOf(project);
        const projectTasks = tasks.filter((task) => task.projectId === project.id);
        const visible = visibleTasks.filter((task) => task.projectId === project.id);
        if (query && visible.length === 0 && !project.name.toLowerCase().includes(query.toLowerCase())) return null;
        const open = Boolean(query) || isOpen(project.id);
        const waiting = projectTasks.some((task) => task.activity === "waiting-on-you");
        const working = projectTasks.some((task) => task.busy);
        return <div key={project.id} data-sidebar-project={project.id}>
          <div data-sidebar-folder-row={project.id} data-sidebar-thread-drop={threadDrop === project.id ? "in" : undefined} draggable={!reordering}
            onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setFolderMenu({ projectId: project.id, left: event.clientX, top: event.clientY }); }}
            onDragStart={(event) => {
              event.stopPropagation();
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData(FOLDER_DRAG_TYPE, JSON.stringify({ botId: ownerId, projectId: project.id }));
              draggingFolder.current = project.id;
            }}
            onDragEnd={(event) => { event.stopPropagation(); resetFolderDrag(); }}
            onDragOver={(event) => {
              if (acceptThreadDrop(event, project.id)) return;
              if (!event.dataTransfer.types.includes(FOLDER_DRAG_TYPE)) return;
              event.stopPropagation();
              if (!draggingFolder.current || reordering) { event.dataTransfer.dropEffect = "none"; return; }
              event.preventDefault(); event.dataTransfer.dropEffect = "move";
              const rect = event.currentTarget.getBoundingClientRect();
              setFolderDrop({ id: project.id, place: event.clientY < rect.top + rect.height / 2 ? "before" : "after" });
            }}
            onDragLeave={(event) => {
              if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
                setFolderDrop(null);
                setThreadDrop((current) => current === project.id ? null : current);
              }
            }}
            onDrop={(event) => {
              if (dropThreadOn(event, project.id)) return;
              if (!event.dataTransfer.types.includes(FOLDER_DRAG_TYPE)) return;
              event.preventDefault(); event.stopPropagation();
              const from = draggedFolder(event.dataTransfer.getData(FOLDER_DRAG_TYPE), ownerId, projectIds);
              const rect = event.currentTarget.getBoundingClientRect();
              if (from) saveOrder(placeFolder(projectIds, from, project.id, event.clientY < rect.top + rect.height / 2 ? "before" : "after"));
              resetFolderDrag();
            }}
            className={cn("group/folder flex items-center gap-0.5 rounded-md pl-0.5 text-sidebar-ink-secondary transition-colors duration-fast ease-out-quint hover:bg-sidebar-hover",
              threadDrop === project.id && "bg-sidebar-hover ring-1 ring-inset ring-accent/50",
              folderDrop?.id === project.id && draggingFolder.current !== project.id && (folderDrop.place === "before" ? "shadow-[0_-2px_var(--color-accent)]" : "shadow-[0_2px_var(--color-accent)]"))}>
            <button type="button" aria-expanded={open} onClick={() => toggleFolder(project.id)} className="flex size-6 shrink-0 items-center justify-center rounded outline-none hover:text-sidebar-ink focus-visible:ring-1 focus-visible:ring-accent/60" aria-label={t(open ? "task.collapseNamed" : "task.expandNamed", { name: project.name })}>
              <ChevronRight aria-hidden="true" size={11} className={cn("shrink-0 transition-transform", open && "rotate-90")} />
            </button>
            <button type="button" ref={(node) => { if (node) iconButtonRefs.current.set(project.id, node); else iconButtonRefs.current.delete(project.id); }} aria-label={t("folder.iconNamed", { name: project.name })} title={t("folder.iconNamed", { name: project.name })} aria-expanded={iconProject === project.id} aria-haspopup="dialog" onClick={() => setIconProject((current) => current === project.id ? null : project.id)} className="flex size-6 shrink-0 items-center justify-center rounded hover:bg-sidebar-hover"><FolderIcon emoji={project.emoji} size={14} /></button>
            {renamingProject === project.id ? (
              <FolderRenameField
                name={project.name}
                onCancel={() => setRenamingProject(null)}
                onSave={(next) => {
                  dispatch({ type: "updateProject", botId: folderOwner.id, owner, projectId: project.id, patch: { name: next }, onSaved: () => setRenamingProject(null), onError: () => setRenamingProject(null) });
                }}
              />
            ) : (
              <button type="button" data-sidebar-folder-label={project.id} draggable={!reordering} aria-expanded={open} onClick={() => toggleFolder(project.id)} className="flex min-h-8 min-w-0 flex-1 cursor-grab select-none items-center gap-1.5 py-1 text-left text-[13px] font-semibold active:cursor-grabbing" title={project.name}>
                <span className="truncate">{project.name}</span>
                <span className="shrink-0 text-[10px] font-normal opacity-50">{projectTasks.length}</span>
                {!open && (waiting ? <span className="text-[10px] text-warning">{t("task.waiting")}</span> : working ? <Loader2 size={10} className="shrink-0 animate-spin text-success" /> : projectTasks.some((task) => task.unread) ? <span className="size-1.5 shrink-0 rounded-full bg-unread" aria-label={t("task.unreadMany")} /> : null)}
              </button>
            )}
            {/* New thread here is in the folder's "..." menu: one place, not a
                second hover button beside it. */}
            <FolderActions project={project} canMoveUp={index > 0} canMoveDown={index < projects.length - 1} canMarkRead={canMarkRead(project.id)} saving={reordering || markingRead}
              menu={folderMenu?.projectId === project.id ? folderMenu : null} onMenuChange={(menu) => setFolderMenu(menu ? { ...menu, projectId: project.id } : null)}
              onEdit={() => setRenamingProject(project.id)} onMove={(direction, onSaved) => saveOrder(moveFolder(projectIds, project.id, direction), onSaved)}
              onMarkRead={(onSaved) => { void readFolder(project.id, onSaved); }}
              onNewThread={() => onNew(project.id)}
              onDelete={() => {
                void (async () => {
                  if (!(await confirm({ title: t("folder.deleteBody"), confirmLabel: t("common.delete"), tone: "danger" }))) return;
                  dispatch({ type: "deleteProject", botId: folderOwner.id, owner, projectId: project.id });
                })();
              }} />
          </div>
          <ProjectFolderPlaceLine folder={project} bot={owner === "bot" ? folderOwner : undefined} className="-mt-1 pl-[52px] pr-2" />
          {open && <div role="group" aria-label={t("task.namedList", { name: project.name })}
            onDragOver={(event) => { acceptThreadDrop(event, project.id); }}
            onDrop={(event) => { dropThreadOn(event, project.id); }}>
            {visible.map(renderThread)}
          </div>}
        </div>;
      })}
      {reorderError && <p role="alert" className="px-2.5 py-1 text-[12px] text-danger">{reorderError}</p>}
      <span role="status" className="sr-only">{reorderStatus}</span>
      {readError && <p role="alert" className="px-2.5 py-1 text-[12px] text-danger">{readError}</p>}
      <span role="status" className="sr-only">{readStatus}</span>
      {settledView && <div data-settled-view="" className="flex items-center gap-1.5 pl-6 pr-3 pt-1 pb-0.5 text-[11px] text-sidebar-ink-secondary"><span className="min-w-0 flex-1 truncate">{t("task.archived")}</span><button type="button" onClick={() => setListMode("default")} className="shrink-0 hover:text-sidebar-ink">{t("task.settled.hide")}</button></div>}
      {backgroundShown && <div data-background-threads="" className="flex items-center gap-1.5 pl-6 pr-3 pt-1 pb-0.5 text-[11px] text-sidebar-ink-secondary">
        <Layers size={11} aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{t("task.background.heading", { count: background!.length })}</span>
        <button type="button" onClick={() => setListMode("default")} className="shrink-0 hover:text-sidebar-ink">{t("task.background.hide")}</button>
      </div>}
      <UngroupedThreads tasks={tasks} visible={visibleTasks} projectIds={projectIds} activeId={openThreadId} apart={apartRows} hideSettled={hideSettled}
        expanded={Boolean(query.trim()) || backgroundShown || settledView} showAll={showAll} setShowAll={setShowAll} render={renderThread} />
      {children}
      {listMenuMotion.shown && listMenuPosition && <ThreadListMenu menuRef={listMenuRef} position={listMenuPosition} motion={listMenuMotion} ownerName={ownerName}
        onClose={() => setListMenu(null)} onNew={onNew} onNewKind={onNewKind} onNewInFolder={onNewInFolder} onNewFolder={() => setCreatingProject(true)}
        backgroundCount={background ? background.length : undefined} backgroundShown={backgroundShown} onToggleBackground={() => setListMode((mode) => nextThreadListMode(mode, "background"))} bulk={bulk}
        hideSettled={hideSettled} onToggleSettled={() => hideSettledThreads.set(hideSettled ? "off" : "on")}
        settledView={settledView} onToggleSettledView={() => setListMode((mode) => nextThreadListMode(mode, "archived"))} />}
      <div ref={createAnchorRef} className="pointer-events-none absolute left-2 top-2 size-0" aria-hidden="true" />
      {creatingProject && <BotProjectDialog bot={folderOwner} owner={owner} anchorRef={createAnchorRef} onClose={() => setCreatingProject(false)} />}
      {projectForIcon && (
        <FolderIconPopover
          bot={folderOwner}
          owner={owner}
          project={projectForIcon}
          anchorRef={{ get current() { return iconButtonRefs.current.get(projectForIcon.id) ?? null; } }}
          onClose={() => setIconProject(null)}
        />
      )}
      </>}
    </div>
  );
}
