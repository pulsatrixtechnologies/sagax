// The power state of a person's own computer, the wake offer and the pending
// queue (the device-access plan, #6556 lot 2).
//
// `asleep` and `offline` are distinct states: asleep is a computer that is
// still powered and whose bridge only stopped because the machine slept, so
// a wake offer can bring it back; offline is a computer that will not come
// back on its own (powered off, app closed, out of range) until the person
// acts. A reader tells the two apart from the last bridge contact and the
// sleep hint the machine gave it (devicePowerState).
//
// A wake offer is made per device and never for a computer set to Never allow
// (D-20261129-009): that device gets no wake and no queued request at all.
// Every wake, hold and refusal writes one audit line through the caller's
// sink. A request that could not be delivered right away is held in the
// pending queue and goes out when the computer reconnects (drain). Pure, so
// the rules are tested on their own (device-power.test.ts).
// The wake itself (Power Nap, Wake on LAN) is wired by the caller of decideWake.

export type DevicePowerState = "awake" | "asleep" | "offline";

/** How long after its last contact a computer that the machine said slept
 * still reads as asleep. Past it, no contact means offline. */
export const DEVICE_ASPLEEP_WINDOW_MS = 30 * 60_000;

export interface DevicePowerInput {
  /** Whether the desktop bridge is connected right now. */
  connected: boolean;
  /** Epoch ms of the last bridge contact; null: the computer never connected. */
  lastSeenAt: number | null;
  /** What the machine told the server about itself before it went quiet:
   * "sleep" (it slept, wakeable) or "down" (shut down, restarted). Absent:
   * unknown, and quiet reads as offline. */
  powerHint?: "sleep" | "down";
  /** The current epoch ms, passed in so the rules stay pure. */
  now: number;
}

/** The two quiet states are distinct: asleep only while the machine said it
 * slept and its last contact is recent enough; offline otherwise. */
export function devicePowerState(input: DevicePowerInput): DevicePowerState {
  if (input.connected) return "awake";
  const quiet = input.lastSeenAt === null
    ? Number.POSITIVE_INFINITY
    : input.now - input.lastSeenAt;
  if (input.powerHint === "sleep" && quiet <= DEVICE_ASPLEEP_WINDOW_MS) return "asleep";
  return "offline";
}

export type WakeAction =
  /** Connected: the request goes out now. */
  | "send"
  /** Asleep: a wake is offered and the request is held until it is back. */
  | "wake"
  /** Offline: no wake is possible, the request is held until the person acts. */
  | "hold"
  /** Never allow: no wake and no hold, ever (D-20261129-009). */
  | "refuse";

export interface WakeDecision {
  action: WakeAction;
  state: DevicePowerState;
  /** Set on the refusal: why no wake is offered. */
  reason?: "never_allow";
  /** Whether a request for this computer is held while it is away. */
  holdsRequest: boolean;
}

/** What the server does with a request for one computer. The caller supplies
 * `neverAllow` from the computer's per-device setting and `audit` as the sink
 * for the audit line (one per offer and per refusal, never for a plain send). */
export function decideWake(
  input: DevicePowerInput,
  device: { computerId: string; neverAllow: boolean },
  audit: (line: WakeAuditLine) => void,
): WakeDecision {
  const state = devicePowerState(input);
  if (device.neverAllow) {
    audit({ at: input.now, computerId: device.computerId, state, action: "refuse", reason: "never_allow" });
    return { action: "refuse", state, reason: "never_allow", holdsRequest: false };
  }
  if (state === "awake") return { action: "send", state, holdsRequest: false };
  if (state === "asleep") {
    audit({ at: input.now, computerId: device.computerId, state, action: "wake", reason: null });
    return { action: "wake", state, holdsRequest: true };
  }
  audit({ at: input.now, computerId: device.computerId, state, action: "hold", reason: null });
  return { action: "hold", state, holdsRequest: true };
}

/** One JSONL-ready audit row of a wake decision. It names the computer and
 * the state it was in; no request content, no secret. */
export interface WakeAuditLine {
  at: number;
  computerId: string;
  state: DevicePowerState;
  action: "wake" | "hold" | "refuse";
  reason?: "never_allow" | null;
}

/** The held requests of the computers that are away, in queue order. A
 * request goes out when its computer reconnects: drain returns it and removes
 * it; a computer that is refused (Never allow) never holds one. */
export function createPendingQueue() {
  const held = new Map<string, Array<{ payload: unknown; queuedAt: number }>>();
  return {
    queue(computerId: string, payload: unknown, now: number) {
      const list = held.get(computerId) ?? [];
      list.push({ payload, queuedAt: now });
      held.set(computerId, list);
    },
    /** The requests held for a computer, oldest first, and the queue is empty
     * after the call. */
    drain(computerId: string) {
      const list = held.get(computerId) ?? [];
      held.delete(computerId);
      return list;
    },
    size(computerId: string) {
      return held.get(computerId)?.length ?? 0;
    },
  };
}