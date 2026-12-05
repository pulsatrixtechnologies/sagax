// Cache priming for the conversation engine and delivery of private voice events.

/** How long a spoken turn waits for the warm's cache-prime prompt. */
export const VOICE_CACHE_PRIME_JOIN_MS = 250;

/** After that, how long to wait once the prime has been cancelled. */
export const VOICE_CACHE_PRIME_CANCEL_WAIT_MS = 80;

export const VOICE_CACHE_PRIME_MARKER = "[sagax-cache-prime]";

export function cachePrimePrompt(system: string): string {
  return `${system}\n\n${VOICE_CACHE_PRIME_MARKER} Reply with ok.`;
}

/** A spoken turn waits at most `joinMs` for the warm's prime. Past that it
 * cancels the prime so the session can take the real prompt. */
export async function joinCachePrime(
  prime: Promise<unknown> | undefined,
  cancel: () => void,
  joinMs = VOICE_CACHE_PRIME_JOIN_MS,
): Promise<"none" | "joined" | "cancelled"> {
  if (!prime) return "none";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), joinMs);
    timer.unref?.();
  });
  const winner = await Promise.race([
    prime.then(() => "joined" as const, () => "joined" as const),
    timeout,
  ]);
  if (timer) clearTimeout(timer);
  if (winner === "joined") return "joined";
  cancel();
  await Promise.race([
    prime.then(() => undefined, () => undefined),
    new Promise((resolve) => setTimeout(resolve, VOICE_CACHE_PRIME_CANCEL_WAIT_MS)),
  ]);
  return "cancelled";
}

/** The voice frames that belong to one person's streams. */
export const PERSON_VOICE_FRAMES: ReadonlySet<string> = new Set(["voice.opener", "voice.call.ended", "listening"]);

/** `voice.opener`, `voice.call.ended` and `listening` (#4100) reach the
 * person they speak for, and the operator at this computer when the stream
 * has no viewer. Same rule as a nudge. */
export function voiceOpenerFrameAllowed(
  payload: { kind?: unknown; audience?: unknown },
  viewerId: string | undefined,
  localPersonId: string,
): boolean {
  if (!PERSON_VOICE_FRAMES.has(payload.kind as string)) return true;
  if (typeof payload.audience !== "string") return false;
  const audience = payload.audience.trim().toLowerCase();
  if (!audience) return false;
  const viewer = (viewerId ?? localPersonId).trim().toLowerCase();
  return Boolean(viewer) && audience === viewer;
}
