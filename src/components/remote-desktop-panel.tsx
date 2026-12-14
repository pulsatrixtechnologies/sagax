import { useEffect, useRef, useState } from "react";
import { CalendarClock, CalendarDays, Globe, ImageOff, Loader2, Monitor, Plus, X } from "lucide-react";

import { cn } from "@/lib/cn";
import { useCaptionChrome } from "@/components/DesktopCapabilities";
import { createAdaptiveScheduler } from "@/lib/adaptive-poll";
import { usePageVisible } from "@/lib/page-visible";
import { boatCapableEngine, isRemoteScreenshotContention, localVmScreenshotSource, releaseDesktopViewerControl, remoteScreenshotSource } from "@/lib/remote-desktop";
import type { Routine } from "@/lib/routines";
import { scheduleLabel } from "@/lib/schedule-label";
import { api, ApiError, type Bot } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { RoutineEditor } from "./lazy-routine-editor";
import { BrowserPanel, type BrowserSignIn } from "./BrowserPanel";
import { SignInBanner } from "./SignInRequestCard";

import { activeLocale, t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
function viewerAddress(joined: { joinUrl?: unknown; socketPath?: unknown }): string {
  if (typeof joined.joinUrl === "string" && joined.joinUrl) {
    if (/^\/(?:desktop-viewer#|vps-viewer\/)/.test(joined.joinUrl)) return new URL(joined.joinUrl, window.location.origin).toString();
    return joined.joinUrl;
  }
  if (typeof joined.socketPath === "string") {
    const socket = new URL(joined.socketPath, window.location.origin);
    const target = socket.pathname.match(/^\/api\/desktop-viewer\/(local\/bot-[a-f0-9]{64})\/websockify$/)?.[1];
    if (target && socket.origin === window.location.origin) {
      socket.searchParams.set("target", target);
      return new URL(`/desktop-viewer#${socket.searchParams}`, window.location.origin).toString();
    }
  }
  throw new Error("The host did not return a live desktop link");
}

function routineScheduleLabel(routine: Routine) {
  if (routine.schedule.type === "cron") return scheduleLabel(routine.schedule);
  if (routine.schedule.type === "once") {
    return new Date(routine.schedule.at).toLocaleString(activeLocale(), {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  }
  if (routine.schedule.type === "webhook") return "Incoming webhook";
  if (routine.schedule.type === "event") return routine.schedule.source === "email" ? "Incoming email" : scheduleLabel(routine.schedule);
  if (routine.schedule.type === "interval") {
    const cadence = routine.schedule.everyMinutes % 60 === 0
      ? `Every ${routine.schedule.everyMinutes / 60} hr`
      : `Every ${routine.schedule.everyMinutes} min`;
    return `${cadence} · starting ${new Date(routine.schedule.anchorAt).toLocaleString(activeLocale(), {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    })}`;
  }
  if (routine.schedule.type === "limit_reset") {
    return routine.schedule.at === null
      ? `When ${routine.schedule.engine} limit resets`
      : `When ${routine.schedule.engine} limit resets · ${new Date(routine.schedule.at).toLocaleString(activeLocale(), { hour: "numeric", minute: "2-digit" })}`;
  }
  const days = routine.schedule.weekdays;
  const cadence =
    days.length === 7
      ? "Every day"
      : days.join(",") === "1,2,3,4,5"
        ? "Weekdays"
        : days.map((day: number) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day]).join(", ");
  const [hour, minute] = routine.schedule.time.split(":").map(Number);
  return `${cadence} · ${new Date(2000, 0, 1, hour, minute).toLocaleTimeString(activeLocale(), { hour: "numeric", minute: "2-digit" })}`;
}

function nextRunLabel(at: number | null) {
  if (at == null) return "Paused";
  const date = new Date(at);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  return `${sameDay ? "Today" : date.toLocaleDateString(activeLocale(), { month: "short", day: "numeric" })}, ${date.toLocaleTimeString(activeLocale(), { hour: "numeric", minute: "2-digit" })}`;
}

export function RemoteDesktopPanel({ bot }: { bot: Bot }) {
  const state = useStoreFields("computerControl", "bots", "signInFocus", "routines", "routineRuns", "config", "instances");
  const dispatch = useStoreDispatch();
  // Docked flush under the Windows caption corner: drop the header 16px.
  const { padClass, dragProps } = useCaptionChrome();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [frame, setFrame] = useState<string | null>(null);
  const [previewPending, setPreviewPending] = useState(true);
  const [previewUnavailable, setPreviewUnavailable] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const pageVisible = usePageVisible();
  const previewBusy = useRef(bot.busy);
  const reschedule = useRef<(() => void) | null>(null);
  useEffect(() => { previewBusy.current = bot.busy; reschedule.current?.(); }, [bot.busy]);
  const [creatingRoutine, setCreatingRoutine] = useState(false);
  // The host runs this bot on its Local VM: preview, control and viewer all go to that desktop, not the cloud computer.
  const localVm = bot.computer === "vm";
  // A desktop paired to another host watches the bot's desktop, or — to sign
  // in where the bot works — its built-in browser, through the same relay.
  const [view, setView] = useState<"desktop" | "browser">("desktop");
  const [signIn, setSignIn] = useState<BrowserSignIn>();
  const help = state.computerControl[bot.id]?.help ?? null;
  const asker = help ? state.bots.find((candidate) => candidate.id === help.botId)?.name ?? bot.name : bot.name;
  const requestedSignIn = state.signInFocus?.botId === bot.id ? state.signInFocus : undefined;
  useEffect(() => {
    if (!requestedSignIn || requestedSignIn.consumed) return;
    setView(requestedSignIn.place === "browser" ? "browser" : "desktop");
    if (requestedSignIn.place === "browser") setSignIn({ url: requestedSignIn.url, site: requestedSignIn.site, nonce: requestedSignIn.requestId });
    dispatch({ type: "signInFocusConsumed", requestId: requestedSignIn.requestId });
  }, [dispatch, requestedSignIn]);
  const botRoutines = state.routines
    .filter((routine) => routine.botId === bot.id)
    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity));
  const activeRoutineRun = state.routineRuns.find(
    (run) => run.botId === bot.id && ["queued", "running", "waiting"].includes(run.status),
  );
  const cloudRoutineReady = Boolean(
    state.config?.box.configured &&
      boatCapableEngine(state.instances, bot.modelSelection.instanceId)?.snapshot.state === "available",
  );

  useEffect(() => {
    setFrame(null);
    setPreviewPending(true);
    setPreviewUnavailable(false);
  }, [bot.id, localVm]);

  useEffect(() => {
    const viewer = window.ogb?.desktopViewer;
    if (!viewer) return;
    let alive = true;
    void viewer.currentState().then((state) => {
      if (alive) setViewerOpen(state.open && state.contextId === bot.id);
    }).catch(() => {});
    const dispose = viewer.onState((state) => {
      if (state.contextId === bot.id || !state.open) setViewerOpen(state.open && state.contextId === bot.id);
    });
    return () => {
      alive = false;
      dispose();
    };
  }, [bot.id]);

  useEffect(() => {
    if (view !== "desktop" || !pageVisible || viewerOpen || pending) return;
    const controller = new AbortController();
    let requestRunning = false;
    let lastAttemptAt = -Infinity;
    let retryDelay: number | null = null;
    let contentionSince: number | null = null;
    const remaining = () => lastAttemptAt + (retryDelay ?? (previewBusy.current ? 4000 : 30_000)) - Date.now();
    const scheduler = createAdaptiveScheduler(remaining, () => void shoot());
    const schedule = () => { if (!requestRunning && !controller.signal.aborted) scheduler.schedule(); };
    reschedule.current = schedule;
    const shoot = async () => {
      if (requestRunning || controller.signal.aborted) return;
      if (remaining() > 0) return schedule();
      requestRunning = true;
      retryDelay = null;
      try {
        const shot = await api(`/api/bots/${bot.id}/${localVm ? "local-computer" : "computer"}/screenshot`, {
          method: "POST",
          body: "{}",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]),
        });
        const source = localVm ? localVmScreenshotSource(shot) : remoteScreenshotSource(shot);
        if (!controller.signal.aborted && source) {
          setFrame(source);
          setPreviewUnavailable(false);
          contentionSince = null;
        } else if (!controller.signal.aborted) {
          setPreviewUnavailable(true);
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          if (cause instanceof ApiError && isRemoteScreenshotContention(cause)) {
            retryDelay = 1000;
            contentionSince ??= Date.now();
            const prolonged = Date.now() - contentionSince >= 10_000;
            setPreviewUnavailable(prolonged);
            setPreviewPending(!prolonged);
          } else {
            contentionSince = null;
            setPreviewUnavailable(true);
          }
        }
      } finally {
        if (!controller.signal.aborted && retryDelay === null) setPreviewPending(false);
        requestRunning = false;
        lastAttemptAt = Date.now();
        schedule();
      }
    };
    void shoot();
    return () => {
      controller.abort();
      reschedule.current = null;
      scheduler.cancel();
    };
  }, [bot.id, localVm, pageVisible, viewerOpen, pending, view]);

  const open = async () => {
    setPending(true);
    setError(null);
    let tookControl = false;
    const controlLeaseId = crypto.randomUUID();
    const target = localVm ? `vm/${bot.id}` : bot.cloudBackend === "vps" ? `vps/${bot.id}` : undefined;
    try {
      if (!window.ogb?.desktopViewer) throw new Error("The desktop viewer is unavailable in this build");
      const take = await api(`/api/bots/${bot.id}/computer/control`, {
        method: "POST",
        body: JSON.stringify({ action: "take", controlLeaseId, nativeViewer: true, ...(target ? { target } : {}) }),
      }) as { owned?: boolean };
      if (take.owned !== true) throw new Error(t("remoteDesktop.controlHeldElsewhere"));
      tookControl = true;
      const joinPath = `${localVm ? "local-computer" : "computer"}/join?${new URLSearchParams({ controlLeaseId })}`;
      const joined = await api(`/api/bots/${bot.id}/${joinPath}`, {
        method: "POST",
        body: "{}",
      });
      const opened = await window.ogb.desktopViewer.open(
        viewerAddress(joined),
        `${bot.name}'s live desktop`,
        bot.id,
        { id: controlLeaseId, target },
      );
      if (!opened) throw new Error("Sagax could not open the live desktop");
    } catch (cause) {
      if (tookControl) {
        await releaseDesktopViewerControl(bot.id, { id: controlLeaseId, target }).catch(() => {});
      }
      setError(readableError(cause));
    } finally {
      setPending(false);
    }
  };

  return (
    <aside className="relative z-20 flex h-full w-[400px] shrink-0 flex-col border-l border-pane-edge bg-panel">
      <div {...dragProps} className={cn("flex items-center justify-between border-b border-hairline px-5 py-4", padClass)}>
        <div>
          <div className="text-[14px] font-medium text-ink">{bot.name}&apos;s computer</div>
          <div className="mt-0.5 text-[11px] text-ink-secondary">
            {localVm ? t("vm.dest.vm") : bot.cloudBackend === "vps" ? "Self-hosted VPS" : "Cloud desktop"}
          </div>
        </div>
        <div className="flex items-center gap-1">
          <div className="flex rounded-full bg-inset p-0.5" aria-label="Bot panel view">
            {(["desktop", "browser"] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setView(option)}
                aria-pressed={view === option}
                className={cn("flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px]", view === option ? "bg-card text-ink shadow-sm" : "text-ink-secondary hover:text-ink")}
              >
                {option === "desktop" ? <Monitor size={12} /> : <Globe size={12} />}
                {option === "desktop" ? "Desktop" : "Browser"}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => dispatch({ type: "toggleComputer", open: false })}
            className="rounded-md p-1 text-ink-secondary hover:bg-control hover:text-ink"
            aria-label={t("remoteDesktop.close")}
          >
            <X size={18} />
          </button>
        </div>

      </div>

      {view === "browser" ? (
        <div className="flex min-h-0 flex-1 flex-col px-4 pb-4 pt-1">
          {help?.place === "browser" && <div className="-mt-2 mb-3"><SignInBanner help={help} askerName={asker} onError={setError} /></div>}
          <BrowserPanel bot={bot} signIn={signIn} />
          {error && <div role="alert" className="mt-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</div>}
          <p className="mt-2 text-[11px] leading-relaxed text-ink-secondary">
            Watching and driving this browser needs browser control for this paired device, in Settings → Remote access on the host computer.
          </p>
        </div>
      ) : (
      <div className="flex flex-1 flex-col items-center gap-4 overflow-y-auto px-6 py-5 text-center">
        {help && help.place !== "browser" && <div className="-mt-3 w-full"><SignInBanner help={help} askerName={asker} onError={setError} /></div>}
        <button
          type="button"
          onClick={() => void open()}
          disabled={pending || !frame}
          className="group relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl border border-hairline bg-black disabled:cursor-default"
          aria-label={frame ? `Open ${bot.name}'s live desktop` : "VPS preview unavailable"}
        >
          {frame ? (
            <img src={frame} alt={`${bot.name}'s VPS desktop preview`} className="h-full w-full object-contain" />
          ) : previewPending ? (
            <Loader2 size={22} className="animate-spin text-ink-secondary" />
          ) : (
            <div className="flex flex-col items-center gap-2 text-ink-secondary">
              <ImageOff size={24} />
              <span className="text-[11px]">{previewUnavailable ? "Preview unavailable" : "Waiting for preview"}</span>
            </div>
          )}
          {frame && (
            <span className="absolute inset-x-0 bottom-0 bg-black/65 py-2 text-[11px] font-medium text-white opacity-0 transition-opacity group-hover:opacity-100">
              {t("remoteDesktop.openLive")}
            </span>
          )}
        </button>
        <div>
          <div className="text-[14px] font-medium text-ink">{t("remoteDesktop.openLive")}</div>
          <p className="mt-2 text-[12px] leading-relaxed text-ink-secondary">
            {t("remoteDesktop.relayNote")}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void open()}
          disabled={pending}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-[13px] font-medium text-accent-ink hover:brightness-110 disabled:opacity-50"
        >
          {pending ? <Loader2 size={15} className="animate-spin" /> : <Monitor size={15} />}
          {pending ? "Opening…" : "Take control"}
        </button>
        {error && (
          <div role="alert" className="w-full rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-left text-[12px] text-danger">
            {error}
          </div>
        )}
        <p className="text-[11px] leading-relaxed text-ink-secondary">
          {t("remoteDesktop.hostEnable")}
        </p>

        <div className="w-full rounded-xl bg-card p-4 text-left">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[15px] font-medium text-ink">
              <CalendarClock size={16} className="text-accent" />
              Scheduled tasks
            </div>
            {botRoutines.length > 0 && (
              <span className="rounded-full bg-control px-2 py-0.5 text-[10px] font-medium text-ink-secondary">
                {botRoutines.length}
              </span>
            )}
          </div>
          {activeRoutineRun && (
            <button
              type="button"
              onClick={() => dispatch({ type: "showRoutines" })}
              className="mt-3 flex w-full items-center gap-2 rounded-lg border border-accent/25 bg-accent/10 px-3 py-2 text-left text-[12px] text-accent hover:bg-accent/15"
            >
              <Loader2 size={13} className={activeRoutineRun.status === "queued" ? "" : "animate-spin"} />
              <span className="min-w-0 flex-1 truncate">
                {activeRoutineRun.routineName} · {activeRoutineRun.status === "waiting" ? "needs you" : activeRoutineRun.status}
              </span>
            </button>
          )}
          {botRoutines.length > 0 && (
            <div className="mt-3 space-y-1.5">
              {botRoutines.slice(0, 3).map((routine) => (
                <button
                  type="button"
                  key={routine.id}
                  onClick={() => dispatch({ type: "showRoutines" })}
                  className="flex w-full items-center gap-2 rounded-lg bg-inset px-3 py-2 text-left hover:bg-control/60"
                >
                  <span className={cn("size-1.5 shrink-0 rounded-full", routine.enabled ? "bg-accent" : "bg-ink-secondary/40")} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-medium text-ink">{routine.name}</span>
                    <span className="block truncate text-[10.5px] text-ink-secondary">
                      {routineScheduleLabel(routine)}{routine.runOn === "cloud" ? " · runs on VM" : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-[10px] text-ink-secondary">{nextRunLabel(routine.nextRunAt)}</span>
                </button>
              ))}
            </div>
          )}
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => setCreatingRoutine(true)}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent py-2 text-[13px] font-medium text-accent-ink hover:brightness-110"
            >
              <Plus size={14} />
              {t("remoteDesktop.createSchedule")}
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: "showRoutines" })}
              className="flex items-center justify-center gap-1.5 rounded-lg bg-control px-3 py-2 text-[13px] text-ink hover:bg-raised-hover"
              title={t("remoteDesktop.openSchedules")}
            >
              <CalendarDays size={14} />
              Schedules
            </button>
          </div>
        </div>
      </div>
      )}
      {creatingRoutine && (
        // 2026-11-01 (lot 2): panel push inside this docked panel, not a
        // centred window (same presentation as the bot panel's routines).
        <div className="absolute inset-0 z-30 min-h-[24rem]">
          <RoutineEditor
            bots={[bot]}
            lockedBotId={bot.id}
            defaultRunOn={cloudRoutineReady ? "cloud" : "maus"}
            presentation="panel"
            onClose={() => setCreatingRoutine(false)}
          />
        </div>
      )}
    </aside>
  );
}
