// One live-control process per remote session. It spawns the control helper
// over the session's tunnel, forwards the technician's input to it only while
// control is granted, streams the helper's frames back to the viewer, and
// tears everything down on release, on a lost connection, or at a hard
// deadline. Nothing the person typed reaches the helper: every event is
// re-validated here and encoded as a fixed line. Input is audited by control
// action, never keystroke by keystroke (Loi 25 minimisation: no key logging).
//
// A computer that joined with the remote access app serves the stream itself
// (tailcatControlArgv) and asks the person there for each stream. Until its
// first metadata frame says they accepted, nothing at all is written to it.
// A computer that joined with the script keeps the PowerShell helper. An app
// stream that fails never falls back to the script.
import { spawnChild } from "../process/spawn-helper.ts";

import {
  coalesceEvents,
  createHelperFrameDecoder,
  encodeControlEvent,
  parseControlEvent,
  type ControlEvent,
  type HelperMeta,
} from "../../shared/remote-control.ts";
import type { RemoteSessionClient, RemoteSessionOs } from "../../shared/remote-session.ts";
import { controlHelperCommand, controlSupported } from "./remote-control-helper.ts";
import { tailcatControlArgv, tailcatEnv, tailcatSshArgv } from "./remote-session-probe.ts";

/** What says whose agreement covers a session's screen. */
export interface ScreenSession {
  id: string;
  /** How the computer joined; absent is the script. */
  client?: RemoteSessionClient;
  /** Opened on an enrolled computer: the agreement given at install covers it. */
  enrolled?: boolean;
}

/** Whether the person at that computer answers for each stream. A computer
 * that joined with the script runs under the session they started. */
export function asksEachStream(session: Pick<ScreenSession, "client" | "enrolled">): boolean {
  return session.client === "app" && !session.enrolled;
}

/** The agreement of a session that asks nothing more of the person there. */
const STANDING: object = {};

export type ControlStopReason = "released" | "closed" | "deadline" | "helper_exit" | "remote_stop" | "protocol" | "replaced"
  // The app closed the stream itself: the person refused or withdrew, or the
  // app ended the session. The viewer does not ask them again by itself.
  | "host_closed";

export interface ControlAuditEvent {
  at: number;
  sessionId: string;
  principalId: string;
  botId: string;
  kind: "control.start" | "control.notice" | "control.grant" | "control.release" | "control.stop" | "control.input_blocked"
    // Declared once here for the lots that emit them (clip, audio, screens,
    // rights); nothing else re-declares these names.
    | "control.rights" | "control.clipboard" | "control.audio" | "control.screen";
  reason?: ControlStopReason;
  os?: RemoteSessionOs;
  /** Counts since the last grant, logged on release (never the keys themselves). */
  moves?: number;
  clicks?: number;
  keys?: number;
  chars?: number;
  /** control.screen: the screen id the technician chose, never an image. */
  screen?: string;
}

/** A spawned helper process, abstracted so a test can drive it. */
export interface ControlProcess {
  writeLine(line: string): void;
  onStdout(cb: (chunk: Uint8Array) => void): void;
  /** `code`: the exit code; null or absent when it was killed or never ran. */
  onExit(cb: (code?: number | null) => void): void;
  /** Close the helper's stdin: its input loop ends (EOF) and it exits cleanly. */
  endInput(): void;
  kill(): void;
}

export type SpawnControl = (argv: string[]) => ControlProcess;

export interface OpenControl {
  /** `client`: how the computer joined; absent is the script. */
  session: { id: string; os: RemoteSessionOs; endAt: string; client?: RemoteSessionClient };
  tunnel: { keyPath: string; address: string };
  bin: string;
  principalId: string;
  botId: string;
  /** Shown in the on-screen notice on the end user's computer. */
  technician?: string;
  /** Deliver the remote screen size to the viewer (once, and on change). */
  onMeta(meta: HelperMeta): void;
  /** Deliver one JPEG frame to the viewer. */
  onFrame(bytes: Uint8Array): void;
  /** Deliver one video frame (V) to the viewer unchanged: the flags byte
   * plus one Annex-B access unit. Only flows once a codec was agreed. */
  onVideo(bytes: Uint8Array): void;
  /** One codec offer from the assistant, best first: the viewer decides
   * which one it can decode, if any. */
  onCodecOffer(offer: string): void;
  /** The session ended on the server side; the viewer should stop. */
  onClosed(reason: ControlStopReason): void;
}

export interface ControlHandle {
  setControl(granted: boolean): void;
  /** The viewer spoke the v4 handshake: write the hello upstream (older
   * helpers ignore it) and let the decoder take clip and audio frames. */
  hello(caps: readonly string[]): void;
  /** The viewer said it can decode one of the offered codecs: answer it
   * upstream, once, and only if the assistant did offer it. The helper then
   * switches the stream to V frames. */
  codecOk(codec: string): void;
  /** The technician picked a screen (its id or "all"): write the selection
   * upstream after the hello, and audit the id. False before the hello or
   * after a close, when nothing may reach the assistant. */
  selectScreen(id: string): boolean;
  input(events: readonly ControlEvent[]): void;
  /** Lift every key and button held right now (client blur or tab hidden). */
  releaseAll(): void;
  close(reason: ControlStopReason): void;
  /** The viewer's socket went away. Control ends, except while the person at
   * the computer has not answered yet: their prompt stays up for
   * CONSENT_HOLD_MS, so a viewer that reconnects does not raise another. */
  viewerLeft(): void;
  readonly granted: boolean;
}

const MAX_SECONDS = 26 * 60 * 60;
/** How long an unanswered request outlives its viewer's socket. The viewer
 * reopens after 12 seconds without an image, at most 5 seconds later. */
export const CONSENT_HOLD_MS = 15_000;
/** How long an app stream has to end by itself after our end of file, so the
 * app sees the stream close and lifts what is held, before it is killed. */
const APP_CLOSE_MS = 1_000;
const FPS = 6;
const QUALITY = 60;
// At most this many non-move events per second reach the helper; the rest are
// dropped so a runaway client cannot flood the tunnel.
const INPUT_EVENTS_PER_SECOND = 200;

function defaultSpawn(argv: string[]): ControlProcess {
  const child = spawnChild(argv[0]!, argv.slice(1), { stdio: ["pipe", "pipe", "ignore"], windowsHide: true, env: tailcatEnv() });
  child.stdin.on("error", () => { /* broken pipe after the helper exits; close follows */ });
  return {
    writeLine(line) { try { child.stdin.write(`${line}\n`); } catch { /* the process is gone; close follows */ } },
    onStdout(cb) { child.stdout.on("data", (chunk: Buffer) => cb(chunk)); },
    onExit(cb) { child.on("close", (code) => cb(code)); child.on("error", () => cb(null)); },
    endInput() { try { child.stdin.end(); } catch { /* already closed */ } },
    kill() { try { child.kill("SIGTERM"); } catch { /* already gone */ } },
  };
}

export function createRemoteControlSessions(deps: {
  audit: { write(event: ControlAuditEvent): void };
  now?: () => number;
  spawn?: SpawnControl;
}) {
  const now = deps.now ?? (() => Date.now());
  const spawnControl = deps.spawn ?? defaultSpawn;
  const handles = new Map<string, ControlStream>();
  /** Requests turned down while their viewer was reconnecting, by session:
   * that viewer hears the answer instead of asking the person again. */
  const declined = new Map<string, number>();

  interface ControlStream {
    /** Give an unanswered request to a new viewer of the same session. */
    resume(next: OpenControl): ControlHandle | null;
    /** The person at the computer accepted this stream. */
    readonly accepted: boolean;
    close(reason: ControlStopReason): void;
  }

  /** The process to run, and the first line it reads (the script's program). */
  function transport(input: OpenControl): { argv: string[]; preamble?: string } | { error: string } {
    const { bin, session, tunnel } = input;
    if (session.client === "app") return { argv: tailcatControlArgv(bin, tunnel.keyPath, tunnel.address) };
    if (!controlSupported(session.os)) {
      return { error: "Live control is available on Windows for now. The screen stays view-only on this computer." };
    }
    const built = controlHelperCommand(session.os, {
      fps: FPS,
      quality: QUALITY,
      maxSeconds: deadlineSeconds(session.endAt),
      sessionId: session.id,
      ...(input.technician ? { technician: input.technician } : {}),
    });
    if (!built) return { error: "Live control is not available on this computer." };
    return { argv: tailcatSshArgv(bin, tunnel.keyPath, tunnel.address, built.command), preamble: built.preamble.trim() };
  }

  function open(input: OpenControl): ControlHandle | { error: string } {
    const plan = transport(input);
    if ("error" in plan) return plan;

    const previous = handles.get(input.session.id);
    const resumed = previous?.resume(input);
    if (resumed) return resumed;
    // A second open for the same session replaces the first (a viewer
    // reconnect): the old process is stopped so it never keeps injecting.
    previous?.close("replaced");

    const app = input.session.client === "app";
    const no = declined.get(input.session.id);
    declined.delete(input.session.id);
    if (app && no !== undefined && now() - no < CONSENT_HOLD_MS) return { error: "The person at that computer did not accept." };
    const proc = spawnControl(plan.argv);
    // Deliver the program on the first stdin line; the input events follow.
    if (plan.preamble !== undefined) proc.writeLine(plan.preamble);
    const decode = createHelperFrameDecoder();
    // The viewer served now; null while an unanswered request waits for one.
    let viewer: OpenControl | null = input;
    let hold: ReturnType<typeof setTimeout> | undefined;
    // The person at the computer accepted this stream. The script has no
    // prompt of its own: it runs under the session they started.
    let accepted = !app;
    let granted = false;
    let closed = false;
    let caps: readonly string[] | null = null;
    let helloSent = false;
    // The codec offers the assistant wrote, and whether the server already
    // answered one: only an offered codec may switch the stream to V frames.
    const offers = new Set<string>();
    let codecAnswered = false;
    let blockedLogged = false;
    let moves = 0;
    let clicks = 0;
    let keys = 0;
    let chars = 0;
    // What is currently held down, so a release, a close or a replacement can
    // lift every key and button and nothing stays stuck on the remote host.
    const downKeys = new Set<number>();
    const downButtons = new Set<number>();
    let rateWindowStart = now();
    let rateCount = 0;

    const releaseAll = () => {
      for (const b of downButtons) proc.writeLine(encodeControlEvent({ t: "u", b: b as 0 | 1 | 2 }));
      for (const k of downKeys) proc.writeLine(encodeControlEvent({ t: "k", k, d: 0 }));
      downButtons.clear();
      downKeys.clear();
    };

    const audit = (kind: ControlAuditEvent["kind"], extra: Partial<ControlAuditEvent> = {}) => {
      deps.audit.write({ at: now(), sessionId: input.session.id, principalId: input.principalId, botId: input.botId, kind, ...extra });
    };

    const resetCounts = () => { moves = 0; clicks = 0; keys = 0; chars = 0; };

    /** The app applies input only while it knows control is held; the script
     * has no such line (the server alone gates it). */
    const sendGrant = () => { if (app && accepted) proc.writeLine(JSON.stringify({ t: "grant", on: granted })); };

    const sendHello = () => {
      if (!caps || helloSent || !accepted) return;
      helloSent = true;
      decode.hello(caps);
      proc.writeLine(JSON.stringify({ t: "hello", v: 4, caps }));
    };

    const release = () => {
      if (!granted) return;
      granted = false;
      releaseAll();
      sendGrant();
      audit("control.release", { moves, clicks, keys, chars });
      resetCounts();
    };

    const close = (reason: ControlStopReason) => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      clearTimeout(hold);
      release();
      handles.delete(input.session.id);
      // End stdin first so the helper's input loop sees EOF and exits cleanly,
      // then kill as a backstop.
      proc.endInput();
      if (app && accepted) setTimeout(() => proc.kill(), APP_CLOSE_MS);
      else proc.kill();
      audit("control.stop", { reason });
      viewer?.onClosed(reason);
    };

    proc.onStdout((chunk) => {
      if (closed) return;
      const result = decode(chunk);
      if (!Array.isArray(result)) { close("protocol"); return; }
      for (const message of result) {
        if (message.kind === "stop") { close("remote_stop"); return; }
        if (!accepted) {
          // The app's first frame is its metadata, sent once the person
          // accepted. An image before it is not a stream they agreed to, and
          // an answer that comes when nobody watches any more serves nobody.
          if (message.kind !== "meta") { close("protocol"); return; }
          if (!viewer) { close("closed"); return; }
          accepted = true;
          audit("control.notice");
          sendHello();
          if (granted) sendGrant();
        }
        if (message.kind === "meta") viewer?.onMeta(message.meta);
        else if (message.kind === "frame") viewer?.onFrame(message.bytes);
        else if (message.kind === "video") viewer?.onVideo(message.bytes);
        else if (message.kind === "codec") {
          offers.add(message.codec);
          viewer?.onCodecOffer(message.codec);
        }
        // Clip and audio frames are dropped until their relay lands; the
        // session never forwards a kind it has nowhere to send.
      }
    });
    proc.onExit((code) => {
      const byHost = app && code === 0;
      if (byHost && !closed && !viewer) declined.set(input.session.id, now());
      close(byHost ? "host_closed" : "helper_exit");
    });

    const timer = setTimeout(() => close("deadline"), deadlineSeconds(input.session.endAt) * 1000);
    if (typeof (timer as { unref?: () => void }).unref === "function") (timer as { unref: () => void }).unref();

    audit("control.start", { os: input.session.os });
    // The helper shows an always-on-top notice on the end user's screen for
    // as long as it runs: record that the person was told control started. The
    // app's person is told by its prompt: recorded once they accepted.
    if (accepted) audit("control.notice");

    /** What one viewer holds. Once another viewer took its place, nothing it
     * still sends (its late close included) reaches the stream. */
    const handleFor = (owner: OpenControl): ControlHandle => {
      const gone = () => closed || viewer !== owner;
      return {
        get granted() { return !gone() && granted; },
        hello(want: readonly string[]) {
          if (gone() || caps) return;
          caps = [...want];
          sendHello();
        },
        codecOk(codec: string) {
          if (gone() || codecAnswered || !offers.has(codec)) return;
          codecAnswered = true;
          proc.writeLine(JSON.stringify({ t: "codec_ok", c: codec }));
        },
        selectScreen(id: string) {
          if (gone() || !helloSent) return false;
          proc.writeLine(JSON.stringify({ t: "screen", id }));
          audit("control.screen", { screen: id });
          return true;
        },
        setControl(on: boolean) {
          if (gone() || on === granted) return;
          if (!on) { release(); return; }
          granted = true;
          blockedLogged = false;
          resetCounts();
          audit("control.grant");
          sendGrant();
        },
        input(events) {
          if (gone()) return;
          if (!granted || !accepted) {
            if (!blockedLogged) { blockedLogged = true; audit("control.input_blocked"); }
            return;
          }
          for (const ev of coalesceEvents(events)) {
            const valid = parseControlEvent(ev);
            if (!valid) continue;
            if (valid.t === "m") {
              moves++;
            } else {
              // Rate-cap everything but moves so a runaway client cannot flood.
              if (now() - rateWindowStart >= 1000) { rateWindowStart = now(); rateCount = 0; }
              if (rateCount >= INPUT_EVENTS_PER_SECOND) continue;
              rateCount++;
              if (valid.t === "d") { clicks++; downButtons.add(valid.b); }
              else if (valid.t === "u") { downButtons.delete(valid.b); }
              else if (valid.t === "k") { if (valid.d === 1) { keys++; downKeys.add(valid.k); } else { downKeys.delete(valid.k); } }
              else if (valid.t === "x") { chars += valid.s.length; }
            }
            proc.writeLine(encodeControlEvent(valid));
          }
        },
        releaseAll() {
          if (!gone() && granted) releaseAll();
        },
        close(reason) { if (!gone()) close(reason); },
        viewerLeft() {
          if (gone()) return;
          if (accepted) { close("closed"); return; }
          release();
          viewer = null;
          caps = null;
          hold = setTimeout(() => close("closed"), CONSENT_HOLD_MS);
          hold.unref?.();
        },
      };
    };
    handles.set(input.session.id, {
      close,
      get accepted() { return accepted; },
      resume(next) {
        if (closed || viewer || next.principalId !== input.principalId || next.botId !== input.botId) return null;
        clearTimeout(hold);
        viewer = next;
        return handleFor(next);
      },
    });
    return handleFor(input);
  }

  function deadlineSeconds(endAt: string): number {
    const end = Date.parse(endAt);
    if (!Number.isFinite(end)) return 60;
    const seconds = Math.floor((end - now()) / 1000);
    return Math.max(1, Math.min(MAX_SECONDS, seconds));
  }

  return {
    open,
    /** Stop control for one session (its stage-1 row was closed). */
    closeSession(id: string, reason: ControlStopReason = "closed") {
      declined.delete(id);
      handles.get(id)?.close(reason);
    },
    /** The agreement under which this session's screen may be shown now,
     * whatever carries the image: the standing one, or the one stream the
     * person accepted, while it lasts. Null when there is none. An image that
     * took time is shown only if the same agreement still holds at its end. */
    agreement(session: ScreenSession): object | null {
      if (!asksEachStream(session)) return STANDING;
      const stream = handles.get(session.id);
      return stream?.accepted ? stream : null;
    },
    has(id: string) {
      return handles.has(id);
    },
  };
}

export type RemoteControlSessions = ReturnType<typeof createRemoteControlSessions>;
