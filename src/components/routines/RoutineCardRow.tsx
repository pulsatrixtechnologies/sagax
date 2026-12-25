// A routine's row inside My profile's frame (#6181; the approved mock-up
// version 12, D-20261202-016): the shared card row (CardRow): an icon tile,
// the name that opens the routine, one grey line (schedule, bot, folder), then
// its last 7 runs as marks (hidden under 560px of column), what it is doing
// (running, waiting, failing) and its next run or its state, and the row's
// round "⋯" (RowMenu) holding every action of the routine. Everything a row of
// the Routines table does stays: rename in place (F2 or the menu), the right
// click and Shift+F10 menu, the drag onto a folder and Alt+Up / Alt+Down.
// RoutineRow picks this row or the table's own for the look the page wears,
// so the plain table and the grouped one share one call.
import { useInterfaceLayout } from "@/lib/interface-layout";
import { routineState } from "@/lib/routine-display";
import { RoutineSwitch, useRoutineSwitches } from "./RoutineListControls";
import { CalendarClock, Pause } from "lucide-react";
import { memo, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";

import { RowMenu, useProfileLook } from "@/components/content-page";
import { CardRow, PROFILE_CARD_ROWS } from "@/components/profile-card";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { RoutineNameInput } from "./RoutineRowMenu";
import { RoutineOwnerBadge } from "./RoutineScopeBar";
import { inRowControl, NextRun, routineRowGestures, RoutineTableRowView, sameRowProps, TrendCell, type RowProps } from "./RoutineTable";

/** What the routine is doing now, read from its last 7 runs: running, waiting on the person, or how many failed. */
function RowActivity({ row }: { row: RowProps["row"] }) {
  const kinds = row.trend.marks.map((mark) => mark.kind);
  if (kinds.includes("running")) return <span data-routine-activity="running" className="whitespace-nowrap text-accent">{t("routines.status.running")}</span>;
  if (kinds.includes("waiting")) return <span data-routine-activity="waiting" className="whitespace-nowrap text-warning">{t("routines.status.waiting")}</span>;
  const failed = (row.trend.counts.failed ?? 0) + (row.trend.counts.blocked ?? 0);
  const last = kinds.at(-1);
  // A paused routine says Paused: its old failures are in its marks.
  if (!row.paused && failed > 0 && (last === "failed" || last === "blocked")) return <span data-routine-activity="failing" className="whitespace-nowrap text-danger">{t("routines.group.failing", { count: failed })}</span>;
  return null;
}

const RoutineCardRow = memo(function RoutineCardRow({ columns = "both", row, now, viewerPrincipalId, onOpen, onOpenRun, onRowMenu, menuItems, onDragStart, onStep, dropSection, renaming, onRenameStart, onRenameSave, onRenameCancel }: RowProps) {
  const { routine } = row;
  const readOnly = routine.canEdit === false;
  const compact = useInterfaceLayout().routineList === "compact";
  const toggle = useRoutineSwitches() && !readOnly;
  const menu = menuItems && !readOnly ? <RowMenu kind="routine-row" menu={{ name: routine.name, items: (close) => menuItems(routine, close) }} /> : undefined;
  const otherOwner = routine.owner?.id && routine.owner.id.toLowerCase() !== viewerPrincipalId?.toLowerCase() ? routine.owner : null;
  const { openMenu, onPress, onNameKey } = routineRowGestures({ routine, onRowMenu, onDragStart, onStep, onRenameStart });
  // The group's label already says its bot or its folder.
  const line = [row.when, compact && routineState(routine).label, columns === "folder" ? null : row.botName, columns === "bot" ? null : routine.folder].filter(Boolean).join(" · ");
  return <div role="row" data-routine-row data-routine-id={routine.id} data-routine-enabled={routine.enabled ? "" : undefined} data-routine-folder-section={dropSection ? (routine.folder ?? "") : undefined}
    onPointerDown={onDragStart && !readOnly ? onPress : undefined}
    onContextMenu={onRowMenu && !readOnly ? (event) => { if (inRowControl(event.target)) return; event.preventDefault(); openMenu(event.currentTarget, { x: event.clientX, y: event.clientY }); } : undefined}
    onKeyDown={!readOnly ? (event: ReactKeyboardEvent<HTMLDivElement>) => {
      // the keys of the focused name only (the shared row's name button)
      const name = event.target as HTMLElement;
      if (name.matches?.("[data-card-row-open]")) onNameKey(event, name);
    } : undefined}
    className={cn("relative", compact && "[&_[data-bot-profile-state]]:text-[13px] [&_[data-card-row-meta]:has(>[data-routine-trend-cell]:only-child)]:max-[560px]:hidden", onDragStart && !readOnly && "cursor-grab select-none", dropSection?.active && "bg-hover/60 ring-1 ring-inset ring-accent/50")}>
    {renaming && onRenameSave
      ? <div role="cell" className="flex min-h-[56px] items-center px-4 py-3"><RoutineNameInput initial={routine.name} onSave={(name) => onRenameSave(routine, name)} onCancel={() => onRenameCancel?.()} className="h-8 text-[14px]" /></div>
      : <div role="cell"><CardRow rowId={routine.id} icon={!compact && row.paused ? <Pause /> : <CalendarClock />} label={routine.name} onOpen={() => onOpen(routine)}
          state={otherOwner ? <>{line} · <RoutineOwnerBadge owner={otherOwner} size={14} className="align-middle" /></> : line}
          meta={<>
            <span data-routine-trend-cell="" className="flex @max-[560px]/profile:hidden"><TrendCell trend={row.trend} now={now} onOpenRun={onOpenRun} /></span>
            <RowActivity row={row} />
            {/* a routine a trigger starts has no next time: its line already says what starts it */}
            {(compact ? routine.enabled && !routine.suspended && routine.nextRunAt != null : !routine.enabled || routine.suspended || routine.nextRunAt != null) && <NextRun routine={routine} />}
          </>}
          action={toggle ? <span className="flex items-center gap-2"><RoutineSwitch routine={routine} />{menu}</span> : menu} /></div>}
  </div>;
}, sameRowProps);

/** The routine's row for the look the page wears: the table's row, or the card row inside My profile. */
export function RoutineRow(props: RowProps) {
  return useProfileLook() ? <RoutineCardRow {...props} /> : <RoutineTableRowView {...props} />;
}

/** The rows of one group: inside My profile they sit in the mock-up's card (a hairline around and between them);
 * the table draws them as it always did. Nothing when the group is folded or empty. */
export function RoutineRowsCard({ children }: { children: ReactNode[] }) {
  const framed = useProfileLook();
  if (!framed) return <>{children}</>;
  return children.length > 0 ? <div data-routine-rows-card="" className={PROFILE_CARD_ROWS}>{children}</div> : null;
}
