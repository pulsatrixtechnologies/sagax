import type { RefObject } from "react";
import { createPortal } from "react-dom";
import { Archive, FolderOpen, FolderPlus, Layers, Lock, Plus, Trash2 } from "lucide-react";
import type { MenuMotion } from "../MenuMotion";
import { navigateThreadMenu } from "../BotProjects";
import { MENU_FIT_ROW, MENU_ROW, MENU_ROW_DANGER, MENU_SURFACE, MenuDivider } from "../menu-look";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import type { NewThreadChoice } from "@/lib/confidential-thread";

/** The thread list's own menu: new thread, new folder, the list's filters,
 * archive all and delete all. One menu for a bot and for a person. */
export function ThreadListMenu({
  menuRef, position, motion, ownerName, onClose, onNew, onNewKind, onNewInFolder, onNewFolder,
  backgroundCount, backgroundShown, onToggleBackground, bulk, hideSettled, onToggleSettled, settledView, onToggleSettledView,
}: {
  menuRef: RefObject<HTMLDivElement | null>;
  position: { left: number; top: number };
  motion: MenuMotion;
  ownerName: string;
  onClose: () => void;
  onNew: () => void;
  onNewKind?: { choices: NewThreadChoice[]; create: (confidential: boolean) => void };
  onNewInFolder?: () => void;
  onNewFolder: () => void;
  /** Background threads available to list instead. Absent: no such item. */
  backgroundCount?: number;
  backgroundShown: boolean;
  onToggleBackground: () => void;
  bulk?: { archive: number; delete: number; onArchiveAll: () => void; onDeleteAll: () => void };
  /** The list is hiding archived threads and threads a bot closed (#7159). */
  hideSettled: boolean;
  onToggleSettled: () => void;
  /** Browse finished threads in this list. Does not write the remembered choice. */
  settledView: boolean;
  onToggleSettledView: () => void;
}) {
  return createPortal(<div ref={menuRef} data-sidebar-thread-list-actions role="menu" aria-label={t("task.namedList", { name: ownerName })}
    style={position} className={cn(MENU_SURFACE, MENU_FIT_ROW, "fixed z-50", motion.className)} {...motion.exitProps}
    onMouseDown={(event) => event.stopPropagation()}
    onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); } else navigateThreadMenu(event); }}>
    {onNewKind ? onNewKind.choices.map((choice) => <button key={choice.label} type="button" role="menuitem" data-new-thread-kind={choice.confidential ? "confidential" : "ordinary"} onClick={() => { onClose(); onNewKind.create(choice.confidential); }} className={MENU_ROW}>{choice.lock ? <Lock size={12} /> : <Plus size={12} />}{t(choice.label)}</button>)
      : <button type="button" role="menuitem" onClick={() => { onClose(); onNew(); }} className={MENU_ROW}><Plus size={12} />{t("task.newShort")}</button>}
    {onNewInFolder && <button type="button" role="menuitem" onClick={() => { onClose(); onNewInFolder(); }} className={MENU_ROW}><FolderOpen size={12} />{t("task.folder.new")}</button>}
    <button type="button" role="menuitem" onClick={() => { onClose(); onNewFolder(); }} className={MENU_ROW}><FolderPlus size={12} />{t("folder.new")}</button>
    <button type="button" role="menuitemcheckbox" aria-checked={hideSettled} data-menu-item="hide-settled-threads" onClick={() => { onClose(); onToggleSettled(); }} className={MENU_ROW}>
      <Archive size={12} /><span className="min-w-0 flex-1 truncate">{hideSettled ? t("task.settled.show") : t("task.settled.hide")}</span></button>
    <button type="button" role="menuitemcheckbox" aria-checked={settledView} data-menu-item="settled-view" title={t("task.settled.show")} onClick={() => { onClose(); onToggleSettledView(); }} className={MENU_ROW}>
      <Archive size={12} /><span className="min-w-0 flex-1 truncate">{settledView ? t("task.settled.hide") : t("task.archived")}</span></button>
    {backgroundCount !== undefined && <button type="button" role="menuitemcheckbox" aria-checked={backgroundShown} data-menu-item="show-background-threads" disabled={backgroundCount === 0}
      onClick={() => { onClose(); onToggleBackground(); }}
      className={MENU_ROW}>
      <Layers size={12} /><span className="min-w-0 flex-1 truncate">{backgroundShown ? t("task.background.hide") : t("task.background.show")}</span>
      <span className="shrink-0 tabular-nums text-ink-secondary">{backgroundCount}</span></button>}
    {bulk && !backgroundShown && <>
      <MenuDivider />
      <button type="button" role="menuitem" data-menu-item="archive-all-threads" disabled={bulk.archive === 0} onClick={() => { onClose(); bulk.onArchiveAll(); }} className={MENU_ROW}><Archive size={12} />{t("task.archiveAll")}</button>
      <button type="button" role="menuitem" data-menu-item="delete-all-threads" disabled={bulk.delete === 0} onClick={() => { onClose(); bulk.onDeleteAll(); }} className={MENU_ROW_DANGER}><Trash2 size={12} />{t("task.deleteAll")}</button>
    </>}
  </div>, document.body);
}
