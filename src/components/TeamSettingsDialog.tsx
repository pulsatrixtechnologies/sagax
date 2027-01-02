// "Set for all bots in this team…" from a team's sidebar menu: one approval
// level, or one model and effort, for every bot in the team. Choose, read
// what each bot will get (and which ones are skipped, and why), apply, then
// read the result. Each bot is saved through its own settings panel's request
// (lib/team-bulk-settings.ts explains why there is no bulk route).
// I2: a model or a computer is also saved as the team's own, so new bots in
// the team start on it; bots with their own setting keep it unless included.
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

import { imeComposing } from "@/lib/ime-composing";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { placeLabelKey } from "@/lib/place";
import { viewerActorId } from "@/lib/viewer";
import {
  applyTeamPlan,
  planNeedsLocalAutoConsent,
  planTeamChange,
  TEAM_APPROVAL_MODES,
  TEAM_COMPUTERS,
  teamBots,
  teamEffortChoices,
  teamModelChoices,
  teamResultCounts,
  type TeamApprovalMode,
  type TeamChange,
  type TeamComputer,
  type TeamPlanRow,
  type TeamResultRow,
} from "@/lib/team-bulk-settings";
import { api, desktopApprovalBridge, persistBotUpdate } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { EFFORT_LEVELS, type EffortLevel } from "../../shared/wire";
import { approvalModeOptions } from "./ApprovalModeSelector";
import { LocalComputerAutoWarning } from "./LocalComputerAutoWarning";
import { ModelPicker, effortLabel } from "./ModelPicker";

type Tab = "approval" | "model" | "computer";

/** I2: the team's own model and computer (GET/PUT /api/team-defaults). */
interface TeamDefaults { model: { instanceId: string; model: string; effort?: EffortLevel } | null; computer: TeamComputer | null }
const KEEP = "";
const ENGINE_DEFAULT = "default";

/** The per-bot preview or result list. Pure, for a markup test. */
export function TeamSettingsRows({ rows }: { rows: ReadonlyArray<TeamPlanRow | TeamResultRow> }) {
  return (
    <ul className="flex flex-col gap-1" data-testid="team-settings-rows">
      {rows.map((row) => {
        const [label, tone] = row.status === "apply" ? [t("teamSettings.row.willChange"), "text-accent"]
          : row.status === "applied" ? [t("teamSettings.row.applied"), "text-success"]
            : row.status === "unchanged" ? [t("teamSettings.row.unchanged"), "text-ink-secondary"]
              : [t("teamSettings.row.skipped", { reason: row.reason }), "text-warning"];
        return (
          <li key={row.bot.id} className="flex items-start justify-between gap-3 rounded-lg bg-inset px-3 py-1.5 text-[13px]">
            <span className="min-w-0 truncate text-ink">{row.bot.name}</span>
            <span className={cn("max-w-[65%] text-right text-[12px]", tone)}>{label}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function TeamSettingsDialog({ team, onClose }: { team: string; onClose: () => void }) {
  const state = useStoreFields("bots", "config", "instances");
  const dispatch = useStoreDispatch();
  const [tab, setTab] = useState<Tab>("approval");
  const [mode, setMode] = useState<TeamApprovalMode | null>(null);
  const [model, setModel] = useState<string>(KEEP);
  const [modelInstance, setModelInstance] = useState<string | undefined>(undefined);
  const [pickedEffort, setEffort] = useState<string>(KEEP);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [results, setResults] = useState<TeamResultRow[] | null>(null);
  const [consent, setConsent] = useState(false);
  const [computer, setComputer] = useState<TeamComputer | null>(null);
  const [includeOwn, setIncludeOwn] = useState(false);
  const [saved, setSaved] = useState<TeamDefaults | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const named = team.trim() !== "";

  useEffect(() => {
    if (!named) return;
    let cancelled = false;
    void api(`/api/team-defaults?section=${encodeURIComponent(team)}`)
      .then((result: TeamDefaults) => { if (!cancelled) setSaved(result); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [named, team]);

  const bots = useMemo(() => teamBots(state.bots, team), [state.bots, team]);
  const models = useMemo(() => teamModelChoices(bots, state.instances), [bots, state.instances]);
  const teamEngines = useMemo(() => new Set(bots.map((bot) => bot.modelSelection.instanceId)), [bots]);
  const efforts = useMemo(() => teamEffortChoices(bots, state.instances, EFFORT_LEVELS, model === KEEP ? undefined : model), [bots, state.instances, model]);
  const effort = pickedEffort === ENGINE_DEFAULT || efforts.includes(pickedEffort as EffortLevel) ? pickedEffort : KEEP;
  const change: TeamChange | null = tab === "approval"
    ? mode ? { kind: "approval", mode } : null
    : tab === "computer" ? computer ? { kind: "computer", computer } : null
    : model === KEEP && effort === KEEP ? null
      : {
        kind: "model",
        ...(model === KEEP ? {} : { model }),
        ...(effort === KEEP ? {} : { effort: effort === ENGINE_DEFAULT ? null : effort as EffortLevel }),
      };
  // Re-planned on every render: a bot that starts or finishes a turn while
  // the dialog is open moves between "will change" and "skipped: busy".
  const plan = change ? planTeamChange(bots, state.instances, change, { includeOwn, viewerId: viewerActorId(state.config) }) : [];
  const ownCount = tab === "approval" ? 0 : bots.filter((bot) => bot.teamOverrides?.includes(tab === "computer" ? "computer" : "model")).length;
  // What the team keeps for its new bots: a model picked here (with its
  // effort), or a place.
  const teamSave = !named || !change || change.kind === "approval" ? null
    : change.kind === "computer" ? { computer: change.computer }
      : model === KEEP || !modelInstance ? null
        : { model: { instanceId: modelInstance, model, ...(effort !== KEEP && effort !== ENGINE_DEFAULT ? { effort } : {}) } };
  const applying = plan.filter((row) => row.status === "apply").length;

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.querySelector<HTMLElement>("button")?.focus();
    return () => { if (opener?.isConnected) opener.focus(); };
  }, []);

  const run = async (acknowledgeLocalAuto: boolean) => {
    if (running || !(applying || teamSave)) return;
    setRunning(true);
    setProgress(0);
    setSaveError(null);
    if (teamSave) {
      try {
        setSaved(await api(`/api/team-defaults?section=${encodeURIComponent(team)}`, { method: "PUT", body: JSON.stringify(teamSave) }));
      } catch (cause) {
        setSaveError(t("teamSettings.teamSaveFailed", { reason: cause instanceof Error ? cause.message : String(cause) }));
      }
    }
    const outcome = await applyTeamPlan(plan, async (bot, patch) => {
      const saved = await persistBotUpdate(bot.id, patch, new AbortController().signal, api, desktopApprovalBridge(), bot);
      dispatch({ type: "botPatched", bot: saved });
    }, { acknowledgeLocalAuto, onProgress: setProgress });
    setResults(outcome);
    setRunning(false);
  };
  const apply = () => {
    if (planNeedsLocalAutoConsent(plan)) setConsent(true);
    else void run(false);
  };
  const close = () => { if (!running) onClose(); };
  const counts = results ? teamResultCounts(results) : null;
  const tabClass = (active: boolean) => cn("flex-1 rounded-md px-2.5 py-1.5 text-[13px] font-medium",
    active ? "bg-raised text-ink" : "text-ink-secondary hover:text-ink");
  const select = "mt-1 w-full rounded-lg border border-hairline/50 bg-inset px-2 py-1.5 text-[13px] text-ink";

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={(event) => {
      if (event.target === event.currentTarget) close();
    }}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="team-settings-title" data-testid="team-settings-dialog"
        className="max-h-[calc(90vh/var(--page-zoom,1))] w-full max-w-[460px] overflow-y-auto rounded-2xl border border-hairline/50 bg-panel p-5 text-ink shadow-2xl"
        onKeyDown={(event) => {
          if (event.key !== "Escape" || consent) return;
          event.stopPropagation();
          if (!imeComposing(event.nativeEvent)) close();
        }}>
        <div className="mb-2 flex items-center justify-between gap-3">
          <h2 id="team-settings-title" className="text-[17px] font-semibold">{t("teamSettings.title", { name: team || t("teamSettings.general") })}</h2>
          <button type="button" aria-label={t("teamSettings.close")} disabled={running} onClick={close} className="rounded-lg p-1.5 text-ink-secondary hover:bg-raised"><X size={18} /></button>
        </div>
        {results && counts ? (
          <>
            <p role="status" className="mb-3 text-[13px] text-ink-secondary">
              {t("teamSettings.summary", { applied: counts.applied, unchanged: counts.unchanged, skipped: counts.skipped })}
            </p>
            {teamSave && !saveError && <p className="mb-3 text-[12px] text-ink-secondary">{t("teamSettings.teamSaved")}</p>}
            {saveError && <p role="alert" className="mb-3 text-[12px] text-warning">{saveError}</p>}
            <TeamSettingsRows rows={results} />
            <div className="mt-4 flex justify-end">
              <button type="button" onClick={onClose} className="rounded-lg bg-accent px-4 py-2 text-[13px] font-medium text-accent-ink">{t("teamSettings.done")}</button>
            </div>
          </>
        ) : (
          <>
            <p className="mb-3 text-[13px] leading-relaxed text-ink-secondary">{t("teamSettings.intro", { count: bots.length })}</p>
            <div className="mb-3 flex gap-1 rounded-lg bg-inset p-0.5" role="tablist">
              <button type="button" role="tab" aria-selected={tab === "approval"} disabled={running} className={tabClass(tab === "approval")} onClick={() => setTab("approval")}>{t("teamSettings.tab.approval")}</button>
              <button type="button" role="tab" aria-selected={tab === "model"} disabled={running} className={tabClass(tab === "model")} onClick={() => setTab("model")}>{t("teamSettings.tab.model")}</button>
              <button type="button" role="tab" aria-selected={tab === "computer"} disabled={running} className={tabClass(tab === "computer")} onClick={() => setTab("computer")}>{t("teamSettings.tab.computer")}</button>
            </div>
            {tab === "approval" ? (
              <fieldset disabled={running} className="flex flex-col gap-1">
                <legend className="sr-only">{t("teamSettings.tab.approval")}</legend>
                {approvalModeOptions().filter((option) => (TEAM_APPROVAL_MODES as readonly string[]).includes(option.mode)).map((option) => (
                  <label key={option.mode} className={cn("flex cursor-pointer items-start gap-2 rounded-lg px-3 py-2", mode === option.mode ? "bg-raised" : "hover:bg-raised/60")}>
                    <input type="radio" name="team-approval" className="mt-1" checked={mode === option.mode}
                      onChange={() => setMode(option.mode as TeamApprovalMode)} />
                    <span>
                      <span className="block text-[13.5px] text-ink">{option.label}</span>
                      <span className="block text-[12px] text-ink-secondary">{option.description}</span>
                    </span>
                  </label>
                ))}
                <p className="mt-1 text-[12px] text-ink-secondary">{t("teamSettings.allThreads")} {t("teamSettings.customPerBot")}</p>
              </fieldset>
            ) : tab === "computer" ? (
              <fieldset disabled={running} className="flex flex-col gap-1">
                <legend className="sr-only">{t("teamSettings.tab.computer")}</legend>
                {TEAM_COMPUTERS.map((place) => (
                  <label key={place} className={cn("flex cursor-pointer items-start gap-2 rounded-lg px-3 py-2", computer === place ? "bg-raised" : "hover:bg-raised/60")}>
                    <input type="radio" name="team-computer" className="mt-1" checked={computer === place} onChange={() => setComputer(place)} />
                    <span>
                      <span className="block text-[13.5px] text-ink">{t(placeLabelKey(place))}</span>
                      <span className="block text-[12px] text-ink-secondary">{t(`teamSettings.computer.${place}`)}</span>
                    </span>
                  </label>
                ))}
                {named && <p className="mt-1 text-[12px] text-ink-secondary">{t("teamSettings.savedComputer", { place: saved?.computer ? t(placeLabelKey(saved.computer)) : t("teamSettings.notSet") })}</p>}
              </fieldset>
            ) : (
              <fieldset disabled={running} className="flex flex-col gap-3">
                <ModelPicker
                  contained
                  label={<div className="text-[13px] text-ink-secondary">{t("teamSettings.model")}</div>}
                  choose={{
                    value: model === KEEP ? null : { instanceId: modelInstance, model },
                    label: model === KEEP ? t("teamSettings.keepModel") : models.find((choice) => choice.id === model)?.label ?? model,
                    keep: { label: t("teamSettings.keepModel"), onKeep: () => { setModel(KEEP); setModelInstance(undefined); } },
                    engine: (instance) => teamEngines.has(instance.instanceId),
                    onPick: (pick) => { setModel(pick.model); setModelInstance(pick.instanceId); },
                  }}
                />
                <label className="text-[13px] text-ink-secondary">{t("teamSettings.effort")}
                  <select aria-label={t("teamSettings.effort")} value={effort} onChange={(event) => setEffort(event.target.value)} className={select}>
                    <option value={KEEP}>{t("teamSettings.keepEffort")}</option>
                    <option value={ENGINE_DEFAULT}>{t("teamSettings.engineDefaultEffort")}</option>
                    {efforts.map((level) => <option key={level} value={level}>{effortLabel(level)}</option>)}
                  </select>
                </label>
                <p className="text-[12px] text-ink-secondary">{t("teamSettings.threadModels")}</p>
                {named && <p className="text-[12px] text-ink-secondary">{t("teamSettings.savedModel", { model: saved?.model ? models.find((choice) => choice.id === saved.model?.model)?.label ?? saved.model.model : t("teamSettings.notSet") })}</p>}
              </fieldset>
            )}
            {named && tab !== "approval" && ownCount > 0 && (
              <label className="mt-3 flex cursor-pointer items-start gap-2 px-3 text-[13px] text-ink">
                <input type="checkbox" className="mt-0.5" checked={includeOwn} disabled={running} onChange={(event) => setIncludeOwn(event.target.checked)} />
                <span>{t(ownCount === 1 ? "teamSettings.includeOwnOne" : "teamSettings.includeOwnMany", { count: ownCount })}</span>
              </label>
            )}
            {change && (
              <div className="mt-4">
                <div className="mb-1 text-[12px] font-medium text-ink-secondary">{t("teamSettings.preview")}</div>
                <TeamSettingsRows rows={plan} />
              </div>
            )}
            <div className="mt-4 flex items-center justify-end gap-2">
              {running && <span role="status" className="mr-auto text-[12px] text-ink-secondary">{t("teamSettings.progress", { done: progress, count: plan.length })}</span>}
              <button type="button" disabled={running} onClick={close} className="rounded-lg px-3 py-2 text-[13px] text-ink-secondary hover:bg-raised">{t("common.cancel")}</button>
              <button type="button" disabled={running || !(applying || teamSave)} onClick={apply}
                className="rounded-lg bg-accent px-4 py-2 text-[13px] font-medium text-accent-ink disabled:opacity-40">
                {applying === 0 && teamSave ? t("teamSettings.saveForTeam") : t(applying === 1 ? "teamSettings.applyOne" : "teamSettings.applyMany", { count: applying })}
              </button>
            </div>
          </>
        )}
      </div>
      <LocalComputerAutoWarning
        open={consent}
        onCancel={() => setConsent(false)}
        onConfirm={() => { setConsent(false); void run(true); }}
      />
    </div>, document.body,
  );
}
