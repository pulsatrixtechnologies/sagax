import type { LiveCallState } from "../../shared/wire";

export type LiveMediaPhase = "idle" | "starting" | "live" | "ending" | "ended" | "failed";

/** The one thing a stopped call's notice offers: call again, or open this
 * page in the web browser (the desktop app refused it the microphone). */
export type LiveCallAction = "retry" | "open-in-browser";

export interface LiveMediaState {
  phase: LiveMediaPhase;
  callId: string | null;
  botId: string | null;
  threadId: string | null;
  startedAt: number | null;
  muted: boolean;
  /** the voice's words, last 240 characters */
  caption: string;
  /** the person's words while they speak, last 160 characters */
  heard: string;
  /** why the call ended or failed, or a hint */
  notice: string | null;
  /** the server has no OpenAI key; show the key form */
  needsKey: boolean;
  /** Live calls need a Pro plan; show the Pro card (never the key form) */
  needsPro: boolean;
  busyWith: LiveCallState | null;
  /** a stopped call's one action, only where it can help: never for a busy
   * line, a window without WebRTC, a sign-in that ended, or a refusal the
   * harness says a new call cannot change */
  action: LiveCallAction | null;
  /** this window's Hang up asked for the end, and the computer has not
   * confirmed it yet: the bar says "Hanging up…" and the end is quiet. Any
   * other end (another device hung up, the computer ended the call) keeps
   * the call's title while it ends, then says why. */
  hangingUp: boolean;
}
