// What an interaction costs, per frame, against the budget of a 120 Hz screen.
//
// A browser without a window ticks at 60 Hz whatever the screen, so its frame rate says little about a 120 Hz
// display. This counts work instead: the CPU time the page's main thread spends between two of its frames, read from
// a Chrome trace, against 8.3 ms; and what the whole page costs, from the operating system's own counters: CPU time of
// the renderer and graphics processes and, on Apple graphics, the time the graphics chip spent on them.
import { execFileSync } from "node:child_process";

/** One frame of a 120 Hz screen. */
export const FRAME_BUDGET_MS = 1000 / 120;

export type WorkEvent = { name: string; ph: string; ts: number; dur?: number; tdur?: number };

export interface FrameWork {
  /** Frames the main thread produced (its Commit events). */
  frames: number;
  /** Main-thread CPU time per frame. */
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  /** Frames whose main-thread work alone is over the budget. */
  over: number;
}

export function quantile(values: readonly number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]! : 0;
}

/** Group the main thread's tasks by the frame they lead to: everything since the last commit, the commit included.
 * What follows the last commit led to no frame and is left out. `events` are one thread's complete events. */
export function frameWork(events: readonly WorkEvent[], budgetMs = FRAME_BUDGET_MS): FrameWork {
  const complete = events.filter((event) => event.ph === "X");
  const tasks = complete.filter((event) => event.name === "RunTask").sort((a, b) => a.ts - b.ts);
  const commits = complete.filter((event) => event.name === "Commit").map((event) => event.ts + (event.dur ?? 0)).sort((a, b) => a - b);
  const work: number[] = [];
  let next = 0;
  let sum = 0;
  for (const task of tasks) {
    while (next < commits.length && task.ts >= commits[next]!) {
      work.push(sum);
      sum = 0;
      next += 1;
    }
    sum += (task.tdur ?? task.dur ?? 0) / 1000;
  }
  if (next < commits.length) work.push(sum);
  const ms = (value: number) => Math.round(value * 10) / 10;
  return { frames: work.length, p50Ms: ms(quantile(work, 0.5)), p95Ms: ms(quantile(work, 0.95)), maxMs: ms(Math.max(0, ...work)), over: work.filter((value) => value > budgetMs).length };
}

/** Graphics time spent so far, in nanoseconds by process id, from `ioreg -r -c AGXDeviceUserClient -l`. */
export function parseGraphicsTime(ioreg: string): Map<number, number> {
  const spent = new Map<number, number>();
  for (const block of ioreg.split("+-o AGXDeviceUserClient").slice(1)) {
    const pid = Number(/"IOUserClientCreator" = "pid (\d+)/.exec(block)?.[1]);
    if (!pid) continue;
    const time = [...block.matchAll(/"accumulatedGPUTime"=(\d+)/g)].reduce((sum, match) => sum + Number(match[1]), 0);
    spent.set(pid, (spent.get(pid) ?? 0) + time);
  }
  return spent;
}

function graphicsTime(): Map<number, number> {
  if (process.platform !== "darwin") return new Map();
  try {
    return parseGraphicsTime(execFileSync("ioreg", ["-r", "-c", "AGXDeviceUserClient", "-l"], { encoding: "utf8", maxBuffer: 1 << 28 }));
  } catch {
    return new Map();
  }
}

type CdpSession = { send(method: "SystemInfo.getProcessInfo"): Promise<{ processInfo: Array<{ type: string; id: number; cpuTime: number }> }> };

export interface ProcessCost {
  /** CPU of the page's process, in percent of one core. */
  rendererCpuPct: number;
  /** CPU of the browser's graphics process, in percent of one core. */
  graphicsCpuPct: number;
  /** Share of the time the graphics chip worked for the browser; null where the system does not say. */
  graphicsChipPct: number | null;
}

/** Reads the cost of the page's processes around an interaction. `busy` keeps the page's main thread busy for a
 * moment: the renderer it moves is the page's. */
export async function processMeter(browser: CdpSession, busy: () => Promise<unknown>): Promise<(act: () => Promise<unknown>) => Promise<ProcessCost>> {
  const read = async () => (await browser.send("SystemInfo.getProcessInfo")).processInfo;
  const before = await read();
  await busy();
  const after = await read();
  const spent = (row: { id: number; cpuTime: number }) => row.cpuTime - (before.find((other) => other.id === row.id)?.cpuTime ?? 0);
  const renderer = after.filter((row) => row.type === "renderer").sort((a, b) => spent(b) - spent(a))[0]?.id;
  const graphics = after.find((row) => row.type === "GPU")?.id;
  const counters = async () => {
    const rows = await read();
    const cpu = (id: number | undefined) => rows.find((row) => row.id === id)?.cpuTime ?? 0;
    return { at: performance.now(), renderer: cpu(renderer), graphics: cpu(graphics), chip: graphics === undefined ? undefined : graphicsTime().get(graphics) };
  };
  return async (act) => {
    const from = await counters();
    await act();
    const to = await counters();
    const seconds = (to.at - from.at) / 1000;
    const pct = (value: number) => Math.round((value / seconds) * 1000) / 10;
    return {
      rendererCpuPct: pct(to.renderer - from.renderer),
      graphicsCpuPct: pct(to.graphics - from.graphics),
      graphicsChipPct: from.chip === undefined || to.chip === undefined ? null : pct((to.chip - from.chip) / 1e9),
    };
  };
}
