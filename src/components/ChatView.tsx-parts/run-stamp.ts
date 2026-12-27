// The run's end time (src/lib/run-stamps.ts) handed to the bubbles of one
// transcript row, as one string so a row whose stamps did not move does not
// render again.
import { createContext, useContext } from "react";
import type { RunStamp } from "@/lib/run-stamps";

export const RunStampContext = createContext("");

export function packRunStamps(ids: readonly string[], stamps: ReadonlyMap<string, RunStamp>): string {
  return ids.flatMap((id) => stamps.has(id) ? [`${id}\t${stamps.get(id) ?? ""}`] : []).join("\n");
}

/** The stamp of the first of these messages the run rule knows; undefined
 * when none is, and the bubble keeps its own time. */
export function useRunStamp(ids: readonly string[]): RunStamp | undefined {
  const packed = useContext(RunStampContext);
  let found: RunStamp | undefined;
  for (const line of packed ? packed.split("\n") : []) {
    const [id, at] = line.split("\t");
    if (!ids.includes(id!)) continue;
    if (at) return Number(at);
    found = null;
  }
  return found;
}
