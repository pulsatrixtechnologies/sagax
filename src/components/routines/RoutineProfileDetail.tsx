import { useRef, useState } from "react";
import { ChevronRight, ClipboardCheck, Copy, Eraser, FolderInput, Pause, Pencil, Play, Trash2, UsersRound } from "lucide-react";

import { useConfirm } from "@/components/ConfirmProvider";
import { PageBody, PageHeader, PageMenu, PageMenuItem, PageMenuSeparator, PageSegment, PAGE_PRIMARY_BUTTON, useDismissMenus } from "@/components/content-page";
import { FormatWithAiButton, InstructionText } from "../RoutineCalendarPage.tsx-parts/editorWidgets";
import { RoutineAlwaysChoices } from "./RoutineAlwaysChoices";
import { ProfileCard, ProfileCardLink } from "@/components/profile-card";
import { t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import type { Routine, RoutineRun } from "@/lib/routines";
import { routineState } from "@/lib/routine-display";
import { scheduleLabel } from "@/lib/schedule-label";
import { useStore, type Bot } from "@/state/store";
import { clearRoutineRuns, patchRoutineDetails, routineHistory, RoutineRunsSection, RoutineStatusRows, RoutineTriggerRow, type RoutinePatch } from "./RoutineDetail";
import { canRunRoutineNow, RunNowButton } from "./RunNowButton";
import { useRoutineReadiness } from "./RoutineReadiness";
import { RoutineRunsByDay } from "./RoutineRunsByDay";
import { RoutineRunPlaceSlot, routineHidesComputerNames } from "./RoutineRunPlace";

type Tab = "details" | "runs";

export function RoutineProfileDetail({ routine, runs, bot, groupName, onOpenRun, onEdit, onDuplicate, onOpenGroup, onViewLogs, moveTo }: {
  routine: Routine;
  runs: RoutineRun[];
  bot?: Bot;
  groupName?: string;
  onOpenRun: (run: RoutineRun) => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onOpenGroup?: () => void;
  onViewLogs: () => void;
  moveTo: Array<{ key: string; label: string; onSelect: () => void }>;
}) {
  const { state, dispatch } = useStore();
  const confirm = useConfirm();
  const readiness = useRoutineReadiness(routine.id);
  const menu = useRef<HTMLDetailsElement>(null);
  useDismissMenus([menu]);
  const [tab, setTab] = useState<Tab>("details");
  const [moving, setMoving] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const editable = routine.canEdit !== false && !routine.redacted;
  const canRun = editable && canRunRoutineNow(state.config, routine, bot);
  const history = routineHistory(routine, runs);
  const subtitle = [scheduleLabel(routine.schedule), groupName ?? bot?.name ?? routine.bot?.name, routine.folder, routineState(routine, runs).label].filter(Boolean).join(" · ");
  const closeMenu = () => { menu.current?.removeAttribute("open"); setMoving(false); };
  const select = (action: () => void) => { closeMenu(); action(); };

  const patch = async (change: RoutinePatch & { enabled?: boolean }) => {
    setWorking(true);
    setError("");
    try {
      await patchRoutineDetails(routine.id, change, dispatch);
    } finally {
      setWorking(false);
    }
  };
  const report = (cause: unknown) => setError(readableError(cause));
  const toggle = () => void patch({ enabled: !routine.enabled }).catch(report);
  const remove = async () => {
    if (!await confirm({ title: t("routineCalendar.deleteConfirm", { title: routine.name }), confirmLabel: t("common.delete"), tone: "danger" })) return;
    dispatch({ type: "deleteRoutine", routineId: routine.id });
    dispatch({ type: "profileBack" });
  };

  return <>
    <PageHeader name="routine-detail" icon={Play} title={routine.name} subtitle={subtitle}
      actions={canRun && <RunNowButton routine={routine} bot={bot} className={PAGE_PRIMARY_BUTTON} onStarted={onOpenRun} onError={report} />}
      primary={<>
        <PageSegment<Tab> label={t("routines.drawer.label")} value={tab} onChange={setTab} options={[
          { value: "details", label: t("botPanel.tab.details"), data: { "data-routine-tab": "details" } },
          { value: "runs", label: t("routineDetail.runs"), count: history.length, data: { "data-routine-tab": "runs" } },
        ]} />
        {editable && <PageMenu name="routine-detail" menuRef={menu} label={t("routineFolders.rowMenu", { name: routine.name })}>
          <PageMenuItem icon={Pencil} onClick={() => select(onEdit)}>{t("routines.edit")}</PageMenuItem>
          {!working && <PageMenuItem icon={routine.enabled ? Pause : Play} onClick={() => select(toggle)}>{t(routine.enabled ? "routines.disable" : "routines.enable")}</PageMenuItem>}
          <PageMenuItem icon={Copy} onClick={() => select(onDuplicate)}>{t("routineDetail.duplicate")}</PageMenuItem>
          {moveTo.length > 0 && <PageMenuItem icon={FolderInput} aria-expanded={moving} trailing={<ChevronRight size={14} className="ml-auto" />} onClick={() => setMoving(!moving)}>{t("folder.move")}</PageMenuItem>}
          {moving && moveTo.map((target) => <PageMenuItem key={target.key} icon={FolderInput} onClick={() => select(target.onSelect)}>{target.label}</PageMenuItem>)}
          {onOpenGroup && <PageMenuItem icon={UsersRound} onClick={() => select(onOpenGroup)}>{t("routineCalendar.openGroup")}</PageMenuItem>}
          {canRun && !readiness.checking && <PageMenuItem icon={ClipboardCheck} onClick={() => select(() => { setTab("details"); void readiness.check(); })}>{t("routineReadiness.action")}</PageMenuItem>}
          {history.length > 0 && <PageMenuItem icon={Eraser} onClick={() => select(() => void clearRoutineRuns(routine, confirm, dispatch).catch(report))}>{t("routineDetail.clearRuns")}</PageMenuItem>}
          <PageMenuSeparator />
          <PageMenuItem icon={Trash2} danger onClick={() => select(() => void remove())}>{t("common.delete")}</PageMenuItem>
        </PageMenu>}
      </>}
    />
    <PageBody data-routine-profile-detail="">
      {!editable && <p className="text-sm text-ink-secondary">{t("routines.scope.readOnly")}</p>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {tab === "details" ? <>
        <RoutineStatusRows routine={routine} runs={runs} editable={editable} working={working} canRun={canRun} readiness={readiness} onToggle={toggle} onPatch={(change) => patch(change).catch(report)}
          profile leading={<RoutineTriggerRow routine={routine} bot={bot} editable={editable} onPatch={patch} profile />} />
        {routine.runOn && routine.target !== "room-goal" && <ProfileCard groupId="routine-runs-on" title={t("routines.drawer.runsOn")}>
          <div className="px-4 py-3" data-routine-profile-runs-on="">
            <RoutineRunPlaceSlot
              runOn={routine.runOn}
              botComputer={bot?.computer ?? null}
              hideNames={routineHidesComputerNames(routine.runAs?.principalId, state.config?.viewer?.principalId)}
              canSeeComputers={!routine.owner?.id || routine.owner.id.toLowerCase() === state.config?.viewer?.principalId?.toLowerCase()}
              fallback={routine.runOn === "cloud" ? t("routines.runsOn.boat") : t("routines.runsOn.local")}
            />
          </div>
        </ProfileCard>}
        <ProfileCard groupId="routine-instructions" title={t("routineEditor.instruction")}
          accessory={editable && bot ? <FormatWithAiButton bot={bot} routine={routine} /> : undefined}>
          <div className="px-4 py-3"><InstructionText short text={routine.redacted ? t("routineEditor.redacted") : routine.prompt} /></div>
        </ProfileCard>
        {editable && <div className="empty:hidden"><RoutineAlwaysChoices routineId={routine.id} refreshKey={routine.updatedAt} /></div>}
        <RoutineRunsSection routine={routine} runs={runs} onOpenRun={onOpenRun} profileAccessory={<ProfileCardLink onClick={onViewLogs}>{t("routines.drawer.allRuns")}</ProfileCardLink>} />
      </> : <ProfileCard groupId="routine-runs" title={t("routineDetail.runs")} accessory={<ProfileCardLink onClick={onViewLogs}>{t("routines.drawer.allRuns")}</ProfileCardLink>}>
        <div className="px-4 py-3"><RoutineRunsByDay routine={routine} runs={runs} onOpenRun={onOpenRun} /></div>
      </ProfileCard>}
    </PageBody>
  </>;
}
