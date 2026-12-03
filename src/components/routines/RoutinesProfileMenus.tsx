// The two menus of the Routines title row and toolbar inside My profile
// (#6181; the approved mock-up version 12, D-20261202-016): "+ New routine"
// (Scheduled task, Scheduled call, Webhook), the page's ONE primary action,
// and the List's round "⋯" with everything used less often: the filters
// (whose routines, owner, team, status with Paused, bot), Group by, Figures
// for, Clear filters, then Webhooks (its own view, D-20261202-019), the
// folders, Move to after reset and the keep-awake switch. An entry that cannot
// apply here is left out, never drawn disabled.
import type { ReactNode, RefObject } from "react";
import { ChevronRight, Clock3, FilterX, Plus, Video, Webhook, type LucideIcon } from "lucide-react";

import { LimitMoveItems, type LimitMoves } from "@/components/automations/LimitMoveMenu";
import { PAGE_MENU_IN_PAGE, PAGE_SELECT, PageMenu, PageMenuField, PageMenuItem, PageMenuSeparator, usePageActionButton } from "@/components/content-page";
import { MENU_ROW } from "@/components/menu-look";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { RUNS_PERIODS, type RunsPeriod } from "@/lib/routine-figures";
import type { RoutineListGroupBy } from "@/lib/routine-grouping";
import { RoutineFolderMenuItems, routineFolderMenuShown, type RoutineFolderMenuControl } from "./RoutineFolderMenu";
import { RoutineWakeMenuSwitch, useRoutineWake } from "./RoutineWake";

/** One kind of the New routine menu: its glyph, its name and one grey line. */
function NewKind({ icon: Icon, kind, label, help, ariaLabel, onClick }: { icon: LucideIcon; kind: string; label: string; help: string; ariaLabel: string; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" data-routine-new={kind} aria-label={ariaLabel} onClick={onClick} className={cn(MENU_ROW, "h-auto items-start py-1.5")}>
      <Icon size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-ink-secondary" />
      <span className="flex min-w-0 flex-col"><span className="text-[14px] leading-5 text-ink">{label}</span><span className="whitespace-normal text-[12px] leading-4 text-ink-secondary">{help}</span></span>
    </button>
  );
}

/** "+ New routine". A call and a webhook are left out on a remote client, a webhook without a bot to answer it. */
export function NewRoutineMenu({ menuRef, composing, onTask, onCall, onWebhook }: {
  menuRef: RefObject<HTMLDetailsElement | null>;
  /** The quick create popover hangs off this button: said on it, so the frame leaves Escape to the popover. */
  composing: boolean;
  onTask: () => void;
  onCall?: () => void;
  onWebhook?: () => void;
}) {
  const button = usePageActionButton();
  const pick = (action: () => void) => () => { menuRef.current?.removeAttribute("open"); action(); };
  return (
    <details ref={menuRef} data-routines-new="" className="relative">
      <summary role="button" data-automations-create aria-haspopup="dialog" aria-expanded={composing} aria-label={t("routineCalendar.createAutomation")} title={t("routineCalendar.createAutomation")} className={button}>
        <Plus size={15} aria-hidden="true" />{t("routinesOverview.new")}
      </summary>
      <div role="menu" aria-label={t("routineCalendar.newAutomation")} className={PAGE_MENU_IN_PAGE}>
        <NewKind icon={Clock3} kind="task" label={t("routineCalendar.scheduledTask")} help={t("routineCalendar.scheduledTaskHelp")} ariaLabel={t("routineCalendar.createTaskAria")} onClick={pick(onTask)} />
        {onCall && <NewKind icon={Video} kind="call" label={t("routineCalendar.scheduledCall")} help={t("routineCalendar.scheduledCallHelp")} ariaLabel={t("routineCalendar.createCallAria")} onClick={pick(onCall)} />}
        {onWebhook && <NewKind icon={Webhook} kind="webhook" label={t("routines.trigger.webhook")} help={t("routineCalendar.webhookHelp")} ariaLabel={t("routineCalendar.createWebhookAria")} onClick={pick(onWebhook)} />}
      </div>
    </details>
  );
}

/** The bot filter as a field of the "⋯" menu. */
export function BotFilterField({ value, choices, onChange }: { value: string; choices: ReadonlyArray<{ id: string; name: string }>; onChange: (botId: string) => void }) {
  return (
    <PageMenuField label={t("routineCalendar.filterBot")}>
      <select data-routine-filter="bot" aria-label={t("routineCalendar.filterByBot")} value={value} onChange={(event) => onChange(event.target.value)} className={PAGE_SELECT}>
        <option value="all">{t("usage.allBots")}</option>
        {choices.map((bot) => <option key={bot.id} value={bot.id}>{bot.name}</option>)}
      </select>
    </PageMenuField>
  );
}

export const LIST_GROUPINGS: readonly RoutineListGroupBy[] = ["next", "bot", "folder", "none"];

/** The List's "⋯". */
export function RoutinesListMenu({ menuRef, scope, botFilter, botChoices, onBot, groupBy, onGroupBy, period, onPeriod, activeFilters, onClear, onWebhooks, folders, limits }: {
  menuRef: RefObject<HTMLDetailsElement | null>;
  /** Whose routines, Owner, Team and Status (RoutineScopeBar), when the person has a scope to choose. */
  scope: ReactNode;
  botFilter: string;
  botChoices: ReadonlyArray<{ id: string; name: string }>;
  onBot: (botId: string) => void;
  groupBy: RoutineListGroupBy;
  onGroupBy: (groupBy: RoutineListGroupBy) => void;
  period: RunsPeriod;
  onPeriod: (period: RunsPeriod) => void;
  activeFilters: number;
  onClear: () => void;
  /** Absent on a remote client, which has no webhooks. */
  onWebhooks?: () => void;
  folders: RoutineFolderMenuControl;
  limits: Pick<LimitMoves, "moves" | "busy" | "move">;
}) {
  const close = () => menuRef.current?.removeAttribute("open");
  const wake = useRoutineWake();
  // A folder step (which bot, which folder, the name) takes the menu alone until it is done.
  if (folders.step) return <PageMenu name="automations" menuRef={menuRef} label={t("routinesProfile.more")}><RoutineFolderMenuItems control={folders} close={close} /></PageMenu>;
  const foldersShown = routineFolderMenuShown(folders);
  return (
    <PageMenu name="automations" menuRef={menuRef} label={t("routinesProfile.more")} badge={activeFilters || undefined}>
      {scope}
      <BotFilterField value={botFilter} choices={botChoices} onChange={onBot} />
      <PageMenuField label={t("routines.group.label")}>
        <select data-routines-group-by="" value={groupBy} onChange={(event) => onGroupBy(event.target.value as RoutineListGroupBy)} className={PAGE_SELECT}>
          {LIST_GROUPINGS.map((value) => <option key={value} value={value}>{t(`routines.group.${value}`)}</option>)}
        </select>
      </PageMenuField>
      <PageMenuField label={t("routinesProfile.figuresFor")}>
        <select data-routines-period="" value={period} onChange={(event) => onPeriod(event.target.value as RunsPeriod)} className={PAGE_SELECT}>
          {RUNS_PERIODS.map((value) => <option key={value} value={value}>{t(`routinesOverview.period.${value}`)}</option>)}
        </select>
      </PageMenuField>
      {activeFilters > 0 && <PageMenuItem icon={FilterX} data-routine-filter-reset="" onClick={onClear}>{t("routines.scope.reset")}</PageMenuItem>}
      {(onWebhooks || foldersShown || limits.moves.length > 0 || wake) && <PageMenuSeparator />}
      {onWebhooks && <PageMenuItem icon={Webhook} data-routines-webhooks="" trailing={<ChevronRight size={14} className="ml-auto text-ink-secondary" aria-hidden="true" />} onClick={() => { close(); onWebhooks(); }}>{t("routines.webhooks")}</PageMenuItem>}
      {foldersShown && <RoutineFolderMenuItems control={folders} close={close} />}
      <LimitMoveItems {...limits} named />
      {wake && <RoutineWakeMenuSwitch wake={wake} />}
    </PageMenu>
  );
}
