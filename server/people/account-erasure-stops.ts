// Test seam: stops an account deletion at a named step, to try what the next
// try finishes. Never in production: it takes VITEST or SAGAX_TEST_SEAMS=1,
// as the server's other seams do, and SAGAX_TEST_ERASURE_STOPS=1. The stops
// are then read from `account-erasure-stops.json` in the data folder:
// `{ "<person id>": { "at": "<step>", "how": "throw" | "kill" } }`.
//
// A stop fires once per start for a person and a step, so the next try in the
// same process goes on; the test empties the file before a start that must
// finish a deletion a kill cut.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Called at each step of a deletion with the step's name. */
export type ErasureStep = (step: string) => void;

const NONE: ErasureStep = () => undefined;
const fired = new Set<string>();

export const ERASURE_STOPS_FILE = "account-erasure-stops.json";

export function erasureStops(dataDir: string, person: string, env: NodeJS.ProcessEnv = process.env): ErasureStep {
  if (env.SAGAX_TEST_ERASURE_STOPS !== "1" || env.NODE_ENV === "production" || !(env.VITEST || env.SAGAX_TEST_SEAMS === "1")) return NONE;
  const file = join(dataDir, ERASURE_STOPS_FILE);
  return (step) => {
    let stop: { at?: unknown; how?: unknown } | undefined;
    try {
      stop = (JSON.parse(readFileSync(file, "utf8")) as Record<string, { at?: unknown; how?: unknown }>)[person];
    } catch {
      return;
    }
    const key = `${person} ${step}`;
    if (!stop || stop.at !== step || fired.has(key)) return;
    fired.add(key);
    if (stop.how === "kill") {
      process.kill(process.pid, "SIGKILL");
      for (;;) { /* nothing runs after the kill */ }
    }
    throw new Error(`account deletion stopped at ${step} (test seam)`);
  };
}
