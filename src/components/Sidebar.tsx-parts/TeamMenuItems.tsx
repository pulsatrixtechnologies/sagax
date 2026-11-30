import { ArrowDown, ArrowUp, Pencil, Share2, SlidersHorizontal, Trash2, Users } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { MENU_ROW } from "../menu-look";

export function TeamMenuItems({ onAddBots, onMoveUp, onMoveDown, onRename, onShare, onDelete, onSetForAll }: {
  onAddBots: () => void;
  /** Reorder the team where dragging cannot: on a phone, or from this menu (upstream #7560). Left out at the top or the
   * end of the section list, where there is nowhere to move, and while the layout does not take drags. */
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onRename: () => void;
  onShare: () => void;
  onDelete: () => void;
  /** Owner/admin only: one approval level or model for every bot in the team. */
  onSetForAll?: () => void;
}) {
  const item = MENU_ROW;
  return (
    <>
      <button type="button" role="menuitem" autoFocus className={item} onClick={onAddBots}><Users size={14} />{t("team.addBots")}</button>
      {onMoveUp && <button type="button" role="menuitem" data-team-move-up className={item} onClick={onMoveUp}><ArrowUp size={14} aria-hidden="true" />{t("sidebar.section.moveUp")}</button>}
      {onMoveDown && <button type="button" role="menuitem" data-team-move-down className={item} onClick={onMoveDown}><ArrowDown size={14} aria-hidden="true" />{t("sidebar.section.moveDown")}</button>}
      {onSetForAll && <button type="button" role="menuitem" className={item} onClick={onSetForAll}><SlidersHorizontal size={14} />{t("teamSettings.menu")}</button>}
      <button type="button" role="menuitem" className={item} onClick={onRename}><Pencil size={14} />{t("team.rename")}</button>
      <button type="button" role="menuitem" className={item} onClick={onShare}><Share2 size={14} />{t("team.share")}</button>
      <button type="button" role="menuitem" className={cn(item, "text-danger")} onClick={onDelete}><Trash2 size={14} />{t("team.delete")}</button>
    </>
  );
}
