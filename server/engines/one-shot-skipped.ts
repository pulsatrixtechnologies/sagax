// D-20261210-017: a one-shot call the engine does not make, because the
// account lists no small model to make it on. It is not a failure: nothing is
// logged, no sign-in is renewed, no card is raised, and each background task
// keeps what it does when no text comes back (a summary its excerpt, a title
// the first words, memory and the skill review nothing new).
export class OneShotSkipped extends Error {
  readonly skipped = true as const;
}

/** Whether a one-shot's error is that skip, and not a failure. */
export function oneShotSkipped(error: unknown): boolean {
  return error instanceof Error && (error as { skipped?: unknown }).skipped === true;
}
