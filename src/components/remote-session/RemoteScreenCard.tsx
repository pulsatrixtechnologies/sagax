// A Tailcat remote session's screen in the chat, drawn exactly like the bot's
// own computer screen (ComputerScreen): the live picture with rounded
// corners, "Take control" in the middle on intent (TakeControlPill), Pause /
// Stop at the bottom (a remote session, unlike a bot's computer, has no
// lifecycle of its own), and "<POSTE>'s screen" under it. Pause pauses the
// live picture; Stop ends the session, on a second press.
//
// Take control opens the same large window as the bot's server environment
// (SandboxDesktopModal): calm chrome (one collapse button closes it), the live
// screen, Watching | Take control / You have control under it, and full
// screen beside it (pause / stop stay on the card). Inside it the live
// control WebSocket (#950) streams the frames and carries the mouse and the
// keyboard while control is held. The Computer tab is never opened for a
// remote session anymore.
import { useCallback, useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2, Monitor } from "lucide-react";

import { publicText, type RemoteSessionView } from "../../../shared/remote-session";
import { ComputerScreen, REVEALED_CONTROL, type ScreenAction, type ScreenControls } from "@/components/computer/ComputerScreen";
import { DesktopStarting } from "@/components/computer/DesktopStarting";
import { SandboxDesktopModal } from "@/components/computer/SandboxDesktopModal";
import { RemoteTakeoverToolbar } from "./RemoteTakeoverToolbar";
import { TakeControlPill } from "@/components/SandboxDesktopView";
import type { ScreenState } from "@/lib/desktop-local-vm";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { controlSupportedOs } from "@/lib/remote-control-os";
import { clearRemoteSessionLocal, focusRemoteSessionLocal } from "@/lib/remote-session-focus";
import { closeRemoteSession, setRemoteSessionOs } from "./remote-session-client";
import { remoteClosePhase } from "./remote-close";
import { useRemoteControl, type ScreenPickerState } from "./use-remote-control";

/** How often the chat picture is refreshed while it plays. */
export const SCREEN_POLL_MS = 4000;
/** How long a first Stop waits for the second. */
export const STOP_CONFIRM_MS = 5000;

/** The chat card's width (#1499): a compact screen by default, the whole
 * chat column once the person enlarges it. Take control opens the window. */
export function remoteScreenWidth(expanded: boolean): string {
  return expanded ? "w-full" : "w-full max-w-md";
}

/** The name under the screen: the computer's name, else its support code. */
export function remoteScreenCaption(view: RemoteSessionView): string {
  return t("computer.screenOf", { name: publicText(view.hostname) || view.code });
}

/** Whether a session has a screen to show at all: connected, not a server
 * without a desktop. */
export function remoteHasScreen(view: RemoteSessionView): boolean {
  return view.state === "connected" && !view.headless;
}

/** A picture alone does not mean the computer accepts input. */
export function remoteControllable(view: RemoteSessionView): boolean {
  return view.osKnown !== false && !view.headless && !view.screenDenied && !view.screenReadOnly && controlSupportedOs(view);
}

/** Why there is no picture, in the person's words; undefined while it simply
 * loads. Only what blocks (mockup B, D-20261216-019): the short denied line
 * with its button, and the Wayland read-only line with Retry. */
export function remoteScreenProblem(view: RemoteSessionView, missed: boolean): string | undefined {
  if (view.screenDenied) return t("remoteSession.screenDenied");
  if (view.screenReadOnly) return t("remoteSession.screenReadOnly");
  const inventory = view.inventory ?? "ready";
  // the facts card under it asks for the OS; the screen only says it waits
  if (inventory === "os-unknown") return t("remoteSession.screenOsUnknown");
  if (inventory !== "ready" && inventory !== "pending") return t(`remoteSession.inventory.${inventory}`);
  if (missed && inventory === "ready") return t("remoteSession.screenFailed");
  return undefined;
}

/** A wait Sagax resolves by itself (it asks again): not an error. */
function remoteScreenWaits(view: RemoteSessionView): boolean {
  const inventory = view.inventory ?? "ready";
  return !view.screenDenied && (inventory === "os-unknown" || inventory === "no-answer" || inventory === "pending");
}

/** The state the screen shows (ComputerScreen): off once the session ended,
 * paused while the person paused it, running with a picture (or when the
 * picture shows in the window only), an error with its reason, starting while
 * the first picture comes. */
export function remoteScreenState(view: RemoteSessionView, input: { shot: string | null; missed: boolean; paused: boolean }): ScreenState {
  if (view.state !== "connected") return "off";
  if (input.paused) return "paused";
  if (input.shot || remoteScreenInWindow(view)) return "running";
  return remoteScreenProblem(view, input.missed) && !remoteScreenWaits(view) ? "error" : "starting";
}

/** The computer was read and its person accepts each viewing: the card shows
 * no picture, only the way to the window. */
function remoteScreenInWindow(view: RemoteSessionView): boolean {
  return view.screenAsks === true && !remoteScreenProblem(view, false) && !remoteScreenWaits(view);
}

/** Poll the read-only screenshot. The server reads the computer again (its
 * OS, its facts) on the same call when the card still lacks them. */
export function useScreenPoll(botId: string, sessionId: string | undefined, enabled: boolean, intervalMs: number = SCREEN_POLL_MS) {
  const [shot, setShot] = useState<string | null>(null);
  const [missed, setMissed] = useState(false);
  // Retry (mockup B): a bump re-runs the effect, so the picture is asked for
  // right away instead of at the next tick.
  const [retryCount, setRetryCount] = useState(0);
  useEffect(() => {
    if (!sessionId || !enabled) return;
    let stop = false;
    let current: string | null = null;
    const tick = async () => {
      try {
        const res = await fetch(`/api/bots/${encodeURIComponent(botId)}/remote-sessions/${encodeURIComponent(sessionId)}/screen`);
        if (stop) return;
        if (!res.ok) { setMissed(true); return; }
        const blob = await res.blob();
        if (stop) return;
        const next = URL.createObjectURL(blob);
        if (current) URL.revokeObjectURL(current);
        current = next;
        setShot(next);
        setMissed(false);
      } catch {
        if (!stop) setMissed(true);
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), intervalMs);
    return () => { stop = true; clearInterval(timer); if (current) URL.revokeObjectURL(current); };
  }, [botId, sessionId, enabled, intervalMs, retryCount]);
  return { shot, missed, retry: () => setRetryCount((count) => count + 1) };
}

/** Stop ends the session on a second press within STOP_CONFIRM_MS (the same
 * two steps as Close in the panel, remoteClosePhase). */
function useStopSession(botId: string, view: RemoteSessionView) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const stop = useCallback(() => {
    if (remoteClosePhase(confirmId, view.id) === "ask") {
      setConfirmId(view.id);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setConfirmId(null), STOP_CONFIRM_MS);
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    setConfirmId(null);
    setBusy(true);
    void closeRemoteSession(botId, view.id).then((failed) => {
      setBusy(false);
      if (failed) setError(failed);
      else clearRemoteSessionLocal(botId, view.id);
    });
  }, [botId, confirmId, view.id]);
  return { stop, confirming: confirmId === view.id, error, busy };
}

function Reconnecting({ frameTime }: { frameTime: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <DesktopStarting label={t("chat.reconnecting")} />
      {frameTime > 0 && <p className="text-xs text-ink-secondary">{t("remoteControl.frameAge", { seconds: Math.floor((now - frameTime) / 1000) })}</p>}
    </>
  );
}

/** The live picture inside the take-over window: frames from the control
 * WebSocket, the polled picture until the first one arrives (none when the
 * person there accepts each viewing), and the mouse and keyboard while
 * control is held. */
export function RemoteLiveScreen({ botId, view, control, actual = false, onPicker, onCaps, onSession }: { botId: string; view: RemoteSessionView; control: boolean; actual?: boolean; onPicker?: (picker?: ScreenPickerState) => void; onCaps?: (caps: readonly string[]) => void; onSession?: (id: string) => void }) {
  const live = useRemoteControl(botId, view.id, { live: view.state === "connected", granted: control, os: view.osKnown === false ? undefined : view.os });
  useEffect(() => { onPicker?.(live.picker); }, [onPicker, live.picker]);
  const onCapsRef = useRef(onCaps);
  onCapsRef.current = onCaps;
  // the window's bar shows a piece only once the caps announce it
  useEffect(() => { onCapsRef.current?.(live.caps); }, [live.caps]);
  // a renewal replaces the session: its new identity reaches the owner
  const onSessionRef = useRef(onSession);
  onSessionRef.current = onSession;
  const current = live.sessionId;
  useEffect(() => { if (current && current !== view.id) onSessionRef.current?.(current); }, [current, view.id]);
  const recovery = live.phase === "reconnecting" || live.phase === "lost" || live.phase === "expired";
  const fallback = useScreenPoll(botId, view.id, !recovery && !live.frameUrl && !view.screenAsks);
  const frame = live.frameUrl ?? fallback.shot;
  const input = control && live.phase === "active";
  const ratio = live.aspect ?? 16 / 10;
  const problem = remoteScreenProblem(view, fallback.missed);
  return (
    <div data-remote-live-screen="" data-remote-frame-source={live.frameUrl ? "stream" : "poll"} data-remote-input={control && live.phase === "active" ? "control" : "none"}
      className={cn("absolute inset-0 flex", actual && frame ? "overflow-auto" : "items-center justify-center")} style={{ containerType: "size" }}>
      {frame ? (
        <div
          ref={live.surfaceRef}
          data-remote-control-viewport=""
          // the box is exactly the picture, so a click maps to the same point remotely
          className={actual ? "m-auto w-max shrink-0" : undefined}
          style={{
            ...(actual ? {} : { aspectRatio: String(ratio), width: `min(100cqw, calc(100cqh * ${ratio}))` }),
            ...(input ? { touchAction: "none", outline: "none" } : {}),
          }}
          tabIndex={input ? 0 : -1}
          onPointerMove={input ? live.onPointerMove : undefined}
          onPointerDown={input ? live.onPointerDown : undefined}
          onPointerUp={input ? live.onPointerUp : undefined}
          onContextMenu={input ? live.onContextMenu : undefined}
          onWheel={input ? live.onWheel : undefined}
        >
          <img data-remote-session-shot="" src={frame} alt={remoteScreenCaption(view)} draggable={false} className={cn("block select-none", actual ? "max-w-none" : "h-full w-full object-contain")} />
        </div>
      ) : recovery || (view.screenAsks && live.error) ? null : problem ? (
        <p role="status" className="text-[12px] text-white/70">{problem}</p>
      ) : (
        // #3386: the app's activity dots until the first frame
        <DesktopStarting label={t("remoteSession.screenLoading")} className="text-white/75" />
      )}
      {recovery && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/30">
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-raised px-6 py-4 text-ink shadow-lg">
            {live.invitation && <p role="status" className="text-sm font-medium">{t("remoteSession.codeTitle", { code: live.invitation })}</p>}
            {live.phase === "reconnecting" ? <Reconnecting frameTime={live.frameTime} /> : (
              <>
                <p role="alert" className="text-sm font-medium">{live.phase === "expired" ? t("remoteControl.expired") : t("remoteControl.lost")}</p>
                <button type="button" className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-ink" onClick={live.toggle}>
                  {t("recordWindow.schedule.reopen")}
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {live.error && <p role="alert" className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1 text-[12px] text-white">{live.error}</p>}
    </div>
  );
}

/** The take-over window for one session: the bot computer's own window. */
export function RemoteTakeover({ botId, view, state, onClose, onSession }: {
  botId: string;
  view: RemoteSessionView;
  state: ScreenState;
  onClose: () => void;
  /** A renewal replaced the session: the owner follows its new identity. */
  onSession?: (id: string) => void;
}) {
  const [actual, setActual] = useState(false);
  const [picker, setPicker] = useState<ScreenPickerState>();
  const [caps, setCaps] = useState<readonly string[]>([]);
  return (
    <SandboxDesktopModal
      title={remoteScreenCaption(view)}
      state={state === "paused" ? "running" : state}
      onClose={onClose}
      toolbar={<RemoteTakeoverToolbar caps={caps} picker={picker} actual={actual} onActualChange={setActual} />}
      screen={(control) => <RemoteLiveScreen botId={botId} view={view} control={control} actual={actual} onPicker={setPicker} onCaps={setCaps} onSession={onSession} />}
    />
  );
}

/** The chat's screen card for a connected remote session. */
export function RemoteScreenCard({ botId, view }: { botId: string; view: RemoteSessionView }) {
  const [paused, setPaused] = useState(false);
  const [takeover, setTakeover] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // A renewal inside the window replaced the session (review of #9131): the
  // card's own actions and the shared choice follow that identity, and the
  // window opens on it from then on.
  const [replaced, setReplaced] = useState<string | null>(null);
  const [takeoverView, setTakeoverView] = useState<RemoteSessionView | null>(null);
  const liveId = replaced ?? view.id;
  const onReplacement = useCallback((id: string) => {
    setReplaced(id);
    focusRemoteSessionLocal(botId, id);
  }, [botId]);
  // The owner may hand this one card another session (the Computer tab keeps a
  // single card and switches hosts on it, no key): the replacement identity
  // belongs to the session it replaced, so the card follows the new view,
  // window and pause included, instead of still polling and stopping the old
  // one (review of #10502).
  useEffect(() => {
    setReplaced(null);
    setTakeoverView(null);
    setTakeover(false);
    setPaused(false);
  }, [view.id]);
  const connected = view.state === "connected";
  // One picture source at a time: the window streams while it is open. A
  // screen shown in the window only is asked for just while the computer still
  // has to be read: that call reads it again, and its answer is not drawn.
  const inWindow = remoteScreenInWindow(view);
  const asked = !view.screenAsks || (view.inventory ?? "ready") !== "ready";
  const poll = useScreenPoll(botId, liveId, connected && !paused && !takeover && asked);
  const { shot, missed } = view.screenAsks ? { shot: null, missed: false } : poll;
  const takeControl = () => { setTakeoverView({ ...view, id: liveId }); setTakeover(true); };
  const ending = useStopSession(botId, { ...view, id: liveId });
  const state = remoteScreenState(view, { shot, missed, paused });
  const caption = remoteScreenCaption(view);
  const controllable = remoteControllable(view);
  // Mockup B (D-20261216-019): a blocked screen says what blocks and offers
  // the one action that unblocks it, never a long paragraph alone.
  const denied = view.screenDenied === true;
  const readOnly = view.screenReadOnly === true;
  // A picture alone cannot clear the Wayland flag. Recheck the desktop
  // through the inventory request, even when still pictures are off.
  const retryDesktop = () => {
    void setRemoteSessionOs(botId, liveId, view.os).catch(() => undefined);
    if (!view.screenAsks) poll.retry();
  };
  const actions: ScreenAction[] = denied
    ? [{ label: t("remoteSession.openMacSettings"), primary: true, onClick: () => void window.ogb?.permOpenSettings?.("screen") }]
    : readOnly ? [{ label: t("remoteSession.retry"), onClick: retryDesktop }]
    : inWindow && controllable ? [{ label: t("remoteSession.takeControl"), primary: true, onClick: takeControl }]
    : [];
  const hint = denied ? t("remoteSession.screenDeniedHint") : readOnly ? t("remoteSession.screenReadOnlyHint") : undefined;
  const controls: ScreenControls = {
    play: undefined,
    resume: paused ? () => setPaused(false) : undefined,
    pause: !paused && connected && !inWindow ? () => setPaused(true) : undefined,
    stop: connected ? ending.stop : undefined,
  };
  const live = shot ? (
    <>
      <img data-remote-session-shot="" src={shot} alt={caption} className="h-full w-full object-contain" draggable={false} />
      {controllable && state === "running" && <TakeControlPill onClick={takeControl} />}
      <button
        type="button"
        data-remote-screen-size={expanded ? "expanded" : "compact"}
        aria-label={expanded ? t("remoteSession.screenShrink") : t("remoteSession.screenExpand")}
        title={expanded ? t("remoteSession.screenShrink") : t("remoteSession.screenExpand")}
        aria-pressed={expanded}
        onClick={() => setExpanded((value) => !value)}
        className={cn("absolute right-2 top-2 flex size-8 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/75", REVEALED_CONTROL)}
      >
        {expanded ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
      </button>
    </>
  ) : undefined;
  return (
    <div data-remote-screen-card="" data-remote-screen-state={state} className={remoteScreenWidth(expanded)}>
      <ComputerScreen
        source="remote"
        state={state}
        caption={caption}
        live={takeover
          ? <div data-remote-takeover-open="" className="flex h-full w-full items-center justify-center p-4 text-center text-[12px] text-ink-secondary">{t("sandboxDesktop.inWindow")}</div>
          : live}
        message={state === "error" || state === "starting" ? remoteScreenProblem(view, missed) ?? t("remoteSession.screenLoading") : undefined}
        actions={state === "error" || (inWindow && state === "running") ? actions : []}
        hint={state === "error" ? hint : undefined}
        stateLabel={readOnly && state === "error" ? t("remoteSession.readOnlyState") : undefined}
        icon={readOnly && state === "error" ? Monitor : undefined}
        busy={ending.busy}
        error={ending.error ?? undefined}
        controls={connected ? controls : undefined}
      />
      {ending.confirming && (
        <p role="status" data-remote-stop-confirm="" className="mt-1 text-center text-[12px] text-danger">{t("remoteSession.confirmStop")}</p>
      )}
      {takeover && connected && takeoverView && (
        <RemoteTakeover botId={botId} view={takeoverView} state={state} onClose={() => setTakeover(false)} onSession={onReplacement} />
      )}
    </div>
  );
}
