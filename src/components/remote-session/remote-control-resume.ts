import { api, ApiError } from "@/state/store";

export type ControlTarget = { botId: string; id: string; waiting?: boolean; invitation?: string };
type Status = {
  closed?: boolean;
  session: { id: string; state: string } | null;
  renewable?: boolean;
};

/** A new control socket always goes through the normal grant handshake.
 * Only the server can establish that a fresh support session is appropriate. */
export async function checkControlTarget(target: ControlTarget, signal: AbortSignal): Promise<"ready" | "retry" | "closed" | "lost"> {
  const path = `/api/bots/${encodeURIComponent(target.botId)}/remote-sessions/${encodeURIComponent(target.id)}`;
  let status: Status;
  try {
    status = await api<Status>(path, {
      signal, timeoutMs: 8000, cache: "no-store", headers: { "x-remote-resume": "1" },
    });
  } catch (error) {
    return error instanceof ApiError && [401, 403, 404, 410].includes(error.status) ? "closed" : "retry";
  }
  if (signal.aborted) return "lost";
  if (status.closed) return "closed";
  if (status.session) {
    if (status.session.id !== target.id || status.session.state !== "connected") return "closed";
    target.waiting = false;
    return "ready";
  }
  if (target.waiting) return "retry";
  if (!status.renewable) return "closed";
  try {
    const opened = await api<{ session: string; botId: string; code?: string }>(`${path}/resume`, {
      method: "POST", signal,
    });
    if (!opened.session || !opened.botId || signal.aborted) return "lost";
    target.id = opened.session;
    target.botId = opened.botId;
    target.waiting = true;
    target.invitation = opened.code;
    return "retry";
  } catch (error) {
    // An unanswered POST may already have succeeded. Never duplicate it.
    return error instanceof ApiError ? "closed" : "lost";
  }
}
