// The headless commands of server/cli.ts: team apply, task give and wait, and
// routine schedules between teams.

import { readFileSync } from "node:fs";

import type { CliOptions } from "./cli-options.ts";
import { applyTeam, giveTask, parseTeamFile, waitTask } from "./headless-cli.ts";
import { applySchedules, exportSchedules, type ScheduleApi } from "./schedule-files.ts";

function printHeadless(body: unknown, code: number): number {
  console.log(JSON.stringify(body));
  return code;
}

export function runTeamApply(options: CliOptions): number {
  const file = options.teamFile;
  if (!file) return 2;
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return printHeadless({ ok: false, error: "The team file could not be read." }, 1);
  }
  const parsed = parseTeamFile(text);
  if (!parsed.ok) return printHeadless(parsed, 1);
  return printHeadless(applyTeam(options.dataDir, parsed.bots), 0);
}

export function runTaskGive(options: CliOptions): number {
  if (!options.taskBot || !options.taskText) return 2;
  try {
    return printHeadless(giveTask(options.dataDir, options.taskBot, options.taskText), 0);
  } catch (error) {
    return printHeadless({ ok: false, error: error instanceof Error ? error.message : "The task was not queued." }, 1);
  }
}

export async function runTaskWait(options: CliOptions): Promise<number> {
  const id = options.taskId;
  if (!id) return 2;
  // A real turn can take minutes: wait up to an hour unless told otherwise.
  const timeoutMs = (options.timeoutSec ?? 3600) * 1000;
  // The Sagax server on this data folder runs the task; without one,
  // say so instead of waiting in silence.
  const result = await waitTask(options.dataDir, id, timeoutMs, undefined, { requireRunner: true });
  if (result.state === "done") return printHeadless(result, 0);
  if (result.state === "failed" || result.state === "not_found") return printHeadless(result, 1);
  if (result.state === "no_server") return printHeadless(result, 3);
  return printHeadless(result, 2);
}

export interface ScheduleServer {
  up(port: number): Promise<boolean>;
  api(port: number, path: string, init?: { method?: string; body?: string }): Promise<{ status: number; body: any }>;
  refusedAsService(status: number, body: unknown): boolean;
  serviceTrustHelp: string;
}

export async function runSchedules(options: CliOptions, server: ScheduleServer): Promise<number> {
  const { scheduleAction, scheduleTeam, scheduleFile } = options;
  if (!scheduleTeam || !scheduleFile) return 2;
  if (!(await server.up(options.port))) return printHeadless({ ok: false, error: `No Sagax server on http://127.0.0.1:${options.port}.` }, 3);
  const local: ScheduleApi = async (path, init) => {
    const answer = await server.api(options.port, path, init);
    return server.refusedAsService(answer.status, answer.body) ? { status: 403, body: { error: server.serviceTrustHelp } } : answer;
  };
  const result = scheduleAction === "export" ? await exportSchedules(local, scheduleTeam, scheduleFile) : await applySchedules(local, scheduleFile, scheduleTeam);
  return printHeadless(result, result.ok ? 0 : 1);
}
