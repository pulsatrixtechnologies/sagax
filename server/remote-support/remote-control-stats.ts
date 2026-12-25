// The per-session screen statistics (plan 4b): one small accumulator per
// remote session, counted while its live control runs, read by the session
// card and by the bot's publish answer. Numbers only: never a key, a tunnel
// address, a hostname or a keystroke.
import type { ControlHandle, OpenControl } from "./remote-control-session.ts";
import type { RemoteSessionStats } from "../../shared/remote-session.ts";
import type { StoredSession } from "./remote-session-view.ts";

interface ControlStatEntry {
  frames: number;
  bytes: number;
  drops: number;
  grants: number;
  startedAt: number;
  /** Set once the control closed, so the card keeps the last numbers. */
  endedAt?: number;
}

export function createControlStats(now: () => number) {
  const entries = new Map<string, ControlStatEntry>();
  return {
    track(id: string, patch: { frames?: number; bytes?: number; drops?: number; grants?: number }) {
      const entry = entries.get(id) ?? { frames: 0, bytes: 0, drops: 0, grants: 0, startedAt: now() };
      entry.frames += patch.frames ?? 0;
      entry.bytes += patch.bytes ?? 0;
      entry.drops += patch.drops ?? 0;
      entry.grants += patch.grants ?? 0;
      // a viewer that reconnects streams again: the clock restarts, the
      // counts of the session go on
      entry.endedAt = undefined;
      entries.set(id, entry);
    },
    /** The control closed: freeze the streamed time (and every number) until
     * a new open counts again. */
    freeze(id: string) {
      const entry = entries.get(id);
      if (entry && entry.endedAt === undefined) entry.endedAt = now();
    },
    /** The snapshot for the session card, or undefined until the screen
     * streamed once. */
    statsOf(id: string): RemoteSessionStats | undefined {
      const entry = entries.get(id);
      if (!entry) return undefined;
      const durationMs = Math.max(0, (entry.endedAt ?? now()) - entry.startedAt);
      return {
        frames: entry.frames,
        bytes: entry.bytes,
        fps: durationMs > 0 ? Math.round(((entry.frames * 1000) / durationMs) * 10) / 10 : 0,
        drops: entry.drops,
        consents: entry.grants,
        durationMs,
      };
    },
    /** Drop the entries of the sessions the store no longer keeps. */
    forgetExcept(kept: ReadonlySet<string>) {
      for (const id of entries.keys()) if (!kept.has(id)) entries.delete(id);
    },
  };
}

export type ControlStats = ReturnType<typeof createControlStats>;

/** What the control WebSocket hands the service when it opens one session's
 * control (server/routes/remote-control.ts). */
export interface OpenSessionControlInput {
  principalId: string;
  botId: string;
  id: string;
  technician?: string;
  onMeta: OpenControl["onMeta"];
  onFrame: OpenControl["onFrame"];
  onVideo: OpenControl["onVideo"];
  onCodecOffer: OpenControl["onCodecOffer"];
  onClosed: OpenControl["onClosed"];
  /** Set here for the route to call when its send backlog makes it drop a
   * frame: the route builds the request, the service counts through it. */
  onDrop?: () => void;
}

/** Open one session's live control and count what streams through it. The
 * frames, the grants and the drops land in the session's stats entry; the
 * card is rewritten when the control closes so its numbers are the last ones. */
/** What openSessionControl reads of the session env. remote-sessions.ts
 * passes its whole env; naming only these keeps this file from importing
 * remote-sessions.ts, which imports it (the server's import-cycle ceiling). */
export interface SessionControlEnv {
  owned(principalId: string, botId: string, id: string): StoredSession | null;
  tunnelOf(row: Pick<StoredSession, "id" | "code" | "principalId" | "botId">): OpenControl["tunnel"] | null;
  controls: { open(input: OpenControl): ControlHandle | { error: string } };
  tailcatBin(): string;
  stats: ReturnType<typeof createControlStats>;
  writeCard(session: StoredSession): void;
}

export function openSessionControl(env: SessionControlEnv, input: OpenSessionControlInput): ControlHandle | { error: string } {
  const session = env.owned(input.principalId, input.botId, input.id);
  if (!session || session.state !== "connected") return { error: "That remote session is not open." };
  const tunnel = env.tunnelOf(session);
  if (!tunnel) return { error: "The tunnel for this remote computer is not on this server yet." };
  const handle = env.controls.open({
    session: { id: session.id, os: session.os, endAt: session.endAt, ...(session.client ? { client: session.client } : {}) },
    tunnel,
    bin: env.tailcatBin(),
    principalId: input.principalId,
    botId: input.botId,
    ...(input.technician ? { technician: input.technician } : {}),
    onMeta: input.onMeta,
    onFrame: (bytes) => { env.stats.track(input.id, { frames: 1, bytes: bytes.length }); input.onFrame(bytes); },
    onVideo: input.onVideo,
    onCodecOffer: input.onCodecOffer,
    onClosed: (reason) => { env.stats.freeze(input.id); env.writeCard(session); input.onClosed(reason); },
  });
  if ("error" in handle) return handle;
  input.onDrop = () => env.stats.track(input.id, { drops: 1 });
  const setControl = handle.setControl.bind(handle);
  return { ...handle, setControl: (on: boolean) => { if (on) env.stats.track(input.id, { grants: 1 }); setControl(on); } };
}