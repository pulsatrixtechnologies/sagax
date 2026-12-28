import { useCallback, useEffect, useRef, useState } from "react";

import { parseViewerBinary, type ControlEvent, type HelperMeta } from "../../../shared/remote-control";
import type { RemoteSessionOs } from "../../../shared/remote-session";
import { t } from "@/lib/i18n";
import {
  controlMessage,
  grantMessage,
  mouseButton,
  normalizedPoint,
  releaseMessage,
  translateHostKey,
  wheelDelta,
} from "@/lib/remote-control-input";

import { checkControlTarget, type ControlTarget } from "./remote-control-resume";

type Phase = "idle" | "connecting" | "active" | "reconnecting" | "lost" | "expired";

/** The caps this interface can serve; a lot adds one when its control lands. */
const UI_CAPS = ["typed", "screens"] as const;

export interface ScreenPickerState {
  screens: NonNullable<HelperMeta["screens"]>;
  current: string;
  pending?: string;
  select: (id: string) => void;
}

/** Opens the control WebSocket for a session, draws its frames, and forwards
 * the technician's mouse and keyboard while control is granted. Input leaves
 * only after the grant, and the socket closes (control released) when the
 * component unmounts.
 *
 * `live`: the take-over window (SandboxDesktopModal): the socket opens at
 * once and `granted` follows the window's Take / Release control, so the
 * frames keep coming while the person only watches. */
export function useRemoteControl(botId: string, sessionId: string | undefined, options: { live?: boolean; granted?: boolean; os?: RemoteSessionOs; interceptKeys?: (event: KeyboardEvent) => boolean } = {}) {
  const live = options.live === true;
  const granted = options.granted !== false;
  const grantedRef = useRef(granted);
  grantedRef.current = granted;
  const interceptKeys = options.interceptKeys;
  const hostOs = options.os;
  const [phase, setPhase] = useState<Phase>("idle");
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [invitation, setInvitation] = useState<string | null>(null);
  const [aspect, setAspect] = useState<number | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  // The session the viewer is on now: a renewal replaces it, and the card's
  // own actions (Stop, the shared choice) follow this identity, not the prop.
  const [targetId, setTargetId] = useState<string | undefined>(sessionId);
  // The caps the server agreed to after the handshake; hidden until they land.
  const [caps, setCaps] = useState<readonly string[]>([]);
  const [picker, setPicker] = useState<ScreenPickerState>();
  const switching = useRef(false);
  const capsRef = useRef(caps);
  const ready = useRef(false);
  const frameTime = useRef(0);
  const cancel = useRef<(() => void) | null>(null);
  const targetRef = useRef<ControlTarget | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const frameRef = useRef<string | null>(null);
  const pending = useRef<ControlEvent[]>([]);
  const flushTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);

  const detach = useCallback(() => {
    ready.current = false;
    pending.current = [];
    switching.current = false;
    setPicker(undefined);
    capsRef.current = [];
    setCaps(capsRef.current);
    if (flushTimer.current) { clearInterval(flushTimer.current); flushTimer.current = null; }
    const socket = socketRef.current;
    socketRef.current = null;
    if (socket) {
      try { if (socket.readyState === WebSocket.OPEN) socket.send(grantMessage(false)); } catch { /* closing */ }
      try { socket.close(); } catch { /* already closing */ }
    }
  }, []);

  const stop = useCallback(() => {
    cancel.current?.();
    cancel.current = null;
    if (frameRef.current) { URL.revokeObjectURL(frameRef.current); frameRef.current = null; }
    setFrameUrl(null);
    setInvitation(null);
    frameTime.current = 0;
    setPhase("idle");
  }, []);

  const flush = useCallback(() => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN || pending.current.length === 0) return;
    const batch = pending.current;
    pending.current = [];
    try { socket.send(controlMessage(batch)); } catch { /* the socket is closing */ }
  }, []);

  const sendRelease = useCallback(() => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    flush();
    try { socket.send(releaseMessage()); } catch { /* closing */ }
  }, [flush]);

  const queue = useCallback((event: ControlEvent) => {
    // watching only: nothing the person does reaches the computer
    if (switching.current || !ready.current || !grantedRef.current || socketRef.current?.readyState !== WebSocket.OPEN) return;
    pending.current.push(event);
    if (event.t !== "m") flush(); // send clicks and keys at once; moves batch
  }, [flush]);

  const start = useCallback((reopen = false) => {
    if (!sessionId || typeof WebSocket === "undefined" || cancel.current) return;
    const target: ControlTarget = targetRef.current ?? { botId, id: sessionId };
    targetRef.current = target;
    const controller = new AbortController();
    const { signal } = controller;
    // The person's Reopen gesture outlives a status ask that fails on its
    // own: it stays until the replacement POST has been attempted.
    let reopenIntent = reopen;
    let delay = 250;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let switchTimer: ReturnType<typeof setTimeout> | undefined;
    let firstFrame: ReturnType<typeof setTimeout> | undefined;
    let until = 0;

    function disconnect() {
      clearTimeout(switchTimer);
      clearTimeout(firstFrame);
      detach();
    }
    cancel.current = () => {
      controller.abort();
      clearTimeout(retry);
      clearTimeout(deadline);
      disconnect();
    };

    function expire() {
      stop();
      setPhase("expired");
    }

    function finish(lost: boolean) {
      stop();
      if (lost) setPhase("lost");
      else setError(t("remoteControl.ended"));
    }

    function reconnect(immediate = false) {
      if (signal.aborted) return;
      disconnect();
      setPhase("reconnecting");
      if (!until) {
        until = Date.now() + 130_000;
        deadline = setTimeout(() => finish(true), 130_000);
      }
      async function attempt() {
        if (signal.aborted) return;
        if (Date.now() >= until) return finish(true);
        const before = target.id;
        const result = await checkControlTarget(target, signal, reopenIntent);
        if (signal.aborted) return;
        if (Date.now() >= until) return finish(true);
        if (target.id !== before) {
          // The replacement landed: its identity is the one this hook and
          // its owner act on from now on; the gesture is spent.
          setTargetId(target.id);
          reopenIntent = false;
        }
        setInvitation(target.invitation ?? null);
        if (result === "retry") reconnect();
        else if (result === "ready") connect();
        else if (result === "expired") expire();
        else finish(result === "lost");
      }
      if (immediate) void attempt();
      else {
        retry = setTimeout(() => void attempt(), delay);
        delay = Math.min(5000, delay * 2);
      }
    }

    function connect() {
      const scheme = window.location.protocol === "https:" ? "wss" : "ws";
      const url = `${scheme}://${window.location.host}/api/bots/${encodeURIComponent(target.botId)}/remote-sessions/${encodeURIComponent(target.id)}/control`;
      let socket: WebSocket;
      try { socket = new WebSocket(url); } catch { reconnect(); return; }
      socket.binaryType = "arraybuffer";
      socketRef.current = socket;
      firstFrame = setTimeout(() => reconnect(), 12_000);
      let screens: ScreenPickerState["screens"] = [];
      let current = "all";
      let requested: string | undefined;
      function updatePicker() {
        setPicker(screens.length > 1 ? { screens, current, pending: requested, select } : undefined);
      }
      function select(id: string) {
        if (socketRef.current !== socket || socket.readyState !== WebSocket.OPEN || switching.current ||
          id === current || (id !== "all" && !screens.some(screen => screen.id === id))) return;
        // Release held buttons and flush moves on the old display.
        if (grantedRef.current) sendRelease();
        try { socket.send(JSON.stringify({ t: "screen", id })); } catch { reconnect(); return; }
        requested = id;
        switching.current = true;
        updatePicker();
        // The relay can drop a rate-limited request without a reply.
        switchTimer = setTimeout(() => {
          // Only a confirmed change with no picture needs stream recovery.
          if (current === requested) return reconnect();
          requested = undefined;
          switching.current = false;
          updatePicker();
        }, 12_000);
      }
      socket.onopen = () => {
        if (socketRef.current !== socket) return;
        try {
          socket.send(JSON.stringify({ t: "hello", caps: UI_CAPS }));
          socket.send(grantMessage(grantedRef.current));
        } catch { reconnect(); }
      };
      socket.onmessage = (message) => {
        if (socketRef.current !== socket) return;
        if (until && Date.now() >= until) return finish(true);
        if (typeof message.data === "string") {
          let obj: Record<string, unknown>;
          try { obj = JSON.parse(message.data) as Record<string, unknown>; } catch { return; }
          if (obj.t === "caps" && Array.isArray(obj.caps)) {
            capsRef.current = obj.caps.filter((c): c is string => typeof c === "string");
            setCaps(capsRef.current);
          } else if (obj.t === "meta" && typeof obj.w === "number" && typeof obj.h === "number" && obj.h > 0) {
            setAspect(obj.w / obj.h);
            if (capsRef.current.includes("screens") && Array.isArray(obj.screens)) {
              // The relay validates screen ids and reserves "all" for the desktop.
              screens = obj.screens;
              current = typeof obj.screen === "string" ? obj.screen : "all";
              if (requested && requested !== "all" && !screens.some(screen => screen.id === requested)) requested = current;
              updatePicker();
            }
          } else if (obj.t === "closed" && obj.reason === "helper_exit") {
            reconnect();
          } else if (obj.t === "closed" && obj.reason === "deadline") {
            expire();
          } else if (obj.t === "error") {
            stop();
            setError(typeof obj.message === "string" ? obj.message : t("remoteControl.ended"));
          } else if (obj.t === "closed" || obj.t === "revoked" || obj.t === "refused") {
            finish(false);
          }
          return;
        }
        const view = parseViewerBinary(new Uint8Array(message.data as ArrayBuffer), capsRef.current.includes("typed"));
        if (!view || view.kind !== "frame" || !view.bytes.length) return;
        // Metadata precedes the new pixels. Ignore old frames in flight.
        if (requested) {
          if (current !== requested) return;
          clearTimeout(switchTimer);
          switching.current = false;
          requested = undefined;
          updatePicker();
        }
        if (!ready.current) {
          clearTimeout(firstFrame);
          clearTimeout(deadline);
          until = 0;
          delay = 250;
          ready.current = true;
          target.invitation = undefined;
          setInvitation(null);
          setPhase("active");
          flushTimer.current = setInterval(flush, 40);
        }
        const next = URL.createObjectURL(new Blob([view.bytes.slice()], { type: "image/jpeg" }));
        if (frameRef.current) URL.revokeObjectURL(frameRef.current);
        frameRef.current = next;
        frameTime.current = Date.now();
        setFrameUrl(next);
      };
      socket.onclose = (event) => {
        if (socketRef.current !== socket) return;
        if (event?.reason === "deadline") expire();
        else if (event?.code === 1008 || ["closed", "revoked", "refused", "denied", "replaced", "remote_stop"].includes(event?.reason)) finish(false);
        else reconnect();
      };
    }

    setError(null);
    if (reopen) reconnect(true);
    else {
      setPhase("connecting");
      connect();
    }
  }, [botId, sessionId, detach, flush, sendRelease, stop]);

  useEffect(() => {
    setError(null);
    setAspect(undefined);
    setTargetId(sessionId);
    if (live && sessionId) start();
    return () => { stop(); targetRef.current = null; };
  }, [botId, live, sessionId, start, stop]);

  // Take / Release control in the window: one grant message, the frames go on.
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    // given back: what was not sent yet stays here (the server lifts held keys)
    if (!granted) pending.current = [];
    try { socket.send(grantMessage(granted)); } catch { /* closing */ }
  }, [granted]);

  const toggle = useCallback(() => {
    if (phase === "lost" || phase === "expired") start(true);
    else if (phase === "idle" && !error) start();
    else stop();
  }, [error, phase, start, stop]);

  const rect = () => surfaceRef.current?.getBoundingClientRect();

  const onPointerMove = useCallback((event: { clientX: number; clientY: number }) => {
    const r = rect();
    if (!r) return;
    const point = normalizedPoint(event.clientX, event.clientY, r);
    queue({ t: "m", x: point.x, y: point.y });
  }, [queue]);

  const onPointerDown = useCallback((event: { clientX: number; clientY: number; button: number; pointerId?: number; preventDefault(): void }) => {
    event.preventDefault();
    surfaceRef.current?.focus();
    // Keep receiving pointer events even if the cursor leaves the frame mid-drag.
    if (typeof event.pointerId === "number") { try { surfaceRef.current?.setPointerCapture(event.pointerId); } catch { /* unsupported */ } }
    const r = rect();
    if (r) { const point = normalizedPoint(event.clientX, event.clientY, r); queue({ t: "m", x: point.x, y: point.y }); }
    const button = mouseButton(event.button);
    if (button !== null) queue({ t: "d", b: button });
  }, [queue]);

  const onPointerUp = useCallback((event: { button: number; preventDefault(): void }) => {
    event.preventDefault();
    const button = mouseButton(event.button);
    if (button !== null) queue({ t: "u", b: button });
  }, [queue]);

  const onContextMenu = useCallback((event: { preventDefault(): void }) => { event.preventDefault(); }, []);

  const onWheel = useCallback((event: { deltaY: number; preventDefault(): void }) => {
    event.preventDefault();
    const d = wheelDelta(event.deltaY);
    if (d !== 0) queue({ t: "w", d });
  }, [queue]);

  // Keyboard is captured on the window while the surface holds focus.
  useEffect(() => {
    if (phase !== "active" || !granted) return;
    const owns = () => surfaceRef.current && document.activeElement === surfaceRef.current;
    const tapped = new Set<string>();
    let commandHeld = false;
    const apply = (event: KeyboardEvent, action: "down" | "up") => {
      const step = translateHostKey({
        action,
        code: event.code,
        key: event.key,
        ctrl: event.ctrlKey,
        alt: event.altKey,
        meta: event.metaKey,
        shift: event.shiftKey,
        repeat: event.repeat,
        os: hostOs,
        commandAsControlHeld: commandHeld,
      });
      commandHeld = step.commandAsControlHeld;
      if (action === "down" && step.swallowUp) tapped.add(event.code);
      if (!step.handled) return;
      event.preventDefault();
      for (const item of step.events) queue(item);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!owns()) return;
      if (!event.repeat) tapped.delete(event.code);
      // The one interception point (Ctrl+V for the clipboard lot takes it).
      if (interceptKeys?.(event)) { event.preventDefault(); return; }
      apply(event, "down");
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!owns()) return;
      if (tapped.delete(event.code)) { event.preventDefault(); return; }
      apply(event, "up");
    };
    // Losing focus or hiding the tab can swallow the keyup/pointerup, so ask
    // the server to lift everything held: nothing stays stuck on the host.
    const onBlur = () => { commandHeld = false; sendRelease(); };
    const onVisibility = () => { if (document.hidden) { commandHeld = false; sendRelease(); } };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [phase, granted, queue, sendRelease, interceptKeys, hostOs]);

  return {
    phase,
    granted,
    caps,
    picker,
    frameUrl,
    invitation,
    // the session this viewer is on now (a renewal replaces it)
    sessionId: targetId,
    frameTime: frameTime.current,
    aspect,
    error,
    surfaceRef,
    toggle,
    onPointerMove,
    onPointerDown,
    onPointerUp,
    onContextMenu,
    onWheel,
  };
}
