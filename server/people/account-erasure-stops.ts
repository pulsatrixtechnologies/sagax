// Test seam: stops an account deletion at a named step, to try what the next
// try finishes. Never in production: it takes VITEST or SAGAX_TEST_SEAMS=1,
// as the server's other seams do, and SAGAX_TEST_ERASURE_STOPS=1. The stops
// are then read from `account-erasure-stops.json` in the data folder:
// `{ "<person id>": { "at": "<step>", "how": "throw" | "kill" } }`.
//
// A stop fires each time the named person's deletion reaches the named step
// while the file names it, whatever started that try: the test moves the stop
// or empties the file to let a try go further.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const ERASURE_REPLAY_DONE = "account erasure test: startup replay complete";

function stopsEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.SAGAX_TEST_ERASURE_STOPS === "1" && env.NODE_ENV !== "production" && Boolean(env.VITEST || env.SAGAX_TEST_SEAMS === "1");
}

/** Health is available before the startup pass can consume a pending deletion. */
export function noteErasureReplayDone(): void {
  if (stopsEnabled(process.env)) console.info(ERASURE_REPLAY_DONE);
}

/** Called at each step of a deletion with the step's name. */
export type ErasureStep = (step: string) => void;

const NONE: ErasureStep = () => undefined;

export const ERASURE_STOPS_FILE = "account-erasure-stops.json";

export function erasureStops(dataDir: string, person: string, env: NodeJS.ProcessEnv = process.env): ErasureStep {
  if (!stopsEnabled(env)) return NONE;
  const file = join(dataDir, ERASURE_STOPS_FILE);
  return (step) => {
    let stop: { at?: unknown; how?: unknown } | undefined;
    try {
      stop = (JSON.parse(readFileSync(file, "utf8")) as Record<string, { at?: unknown; how?: unknown }>)[person];
    } catch {
      return;
    }
    if (!stop || stop.at !== step) return;
    if (stop.how === "kill") {
      process.kill(process.pid, "SIGKILL");
      for (;;) { /* nothing runs after the kill */ }
    }
    throw new Error(`account deletion stopped at ${step} (test seam)`);
  };
}
