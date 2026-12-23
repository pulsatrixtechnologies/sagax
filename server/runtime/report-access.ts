import type { RuntimeStore } from "./store.ts";
import type { Assignment } from "./types.ts";

/** A requester whose route or membership no longer admits the report
 * receives only the reason for withholding it. */
export function readableReport(child: Assignment, problem: string | undefined): Assignment {
  if (!problem) return child;
  const { evidence: _evidence, question: _question, ...rest } = child;
  return { ...rest, result: `${child.question === undefined ? "Result" : "Question"} withheld: ${problem}` };
}

/** Record the same verdict used for delivery, including a direct relay
 * or a relay that falls back to a normal resume. */
export function resumeReports(
  store: RuntimeStore,
  turn: number,
  settled: readonly Assignment[],
  read: (child: Assignment) => Assignment,
  now: () => number,
): Assignment[] {
  const reports = settled.map(read);
  if (!reports.length) return reports;
  const at = now();
  store.transaction(() => {
    reports.forEach((report, index) => {
      const verdict = report === settled[index] ? "allowed" : "withheld";
      store.writeEvent(report.id, { kind: "resume_access", at, detail: `turn ${turn}: ${verdict}` });
    });
  });
  return reports;
}
