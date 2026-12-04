// A finished run's whole report (#3581). Moved out of RoutineRunWindow.tsx so
// the run's window and a run opened in place in My profile's Run logs (#6181)
// load it the same way: one loader, asked once per run.
import { useEffect, useMemo, useState } from "react";
import type { RoutineRun } from "@/lib/routines";
import { api } from "@/state/store";

/** What a run's record keeps of its output (server/routines/routines.ts
 * clips it with clipReadable, which may end it a little earlier with "…"). */
const RECORD_OUTPUT_MAX = 2_000;

/** The record's output may be a clip of a longer report. */
function recordMayBeClipped(output: string | undefined): boolean {
  const length = output?.length ?? 0;
  return length >= RECORD_OUTPUT_MAX || (length > RECORD_OUTPUT_MAX / 2 && output!.trimEnd().endsWith("…"));
}

/** #3581: a finished run's whole report, so the run is whole from every
 * entry (the chat's card, the panel, Automations, and a run opened in place in
 * My profile's Run logs, #6181). The app's runs keep the record's 2,000
 * characters; the single-run read gives the rest as `report`, asked once and
 * only when the record may be a clip (`asked`: the caller already loaded this
 * run by id, with its report when the server had one).
 * The card's own report (`cardReport`) wins whenever it holds more: the
 * run's task thread may be gone while the chat still holds the whole text. */
export function useWholeReport(run: RoutineRun, cardReport: string | undefined, asked: boolean): RoutineRun {
  const [report, setReport] = useState<string | undefined>(undefined);
  const card = cardReport?.trim() ?? "";
  const known = run.report ?? run.output ?? "";
  const wanted = !asked && !run.report && !run.redacted && run.status === "completed"
    && recordMayBeClipped(run.output) && card.length <= known.length;
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    api<{ runs?: RoutineRun[] }>(`/api/routines?run=${encodeURIComponent(run.id)}`)
      .then(({ runs }) => {
        const whole = runs?.find((candidate) => candidate.id === run.id)?.report;
        if (live && whole) setReport(whole);
      })
      .catch(() => { /* the record's text stays */ });
    return () => { live = false; };
  }, [wanted, run.id]);
  return useMemo(() => {
    if (run.redacted) return run;
    const longest = [run.report, report, card].reduce<string>((best, text) => (text && text.length > best.length ? text : best), run.output ?? "");
    return longest && longest !== (run.output ?? "") && longest !== run.report ? { ...run, report: longest } : run;
  }, [run, report, card]);
}
