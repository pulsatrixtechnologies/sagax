/**
 * The comments of every tracked page of one person, read in ONE `claude -p`
 * [D-20261210-015]: one engine start per run of the "Commentaires des
 * artefacts" routine, whatever the number of pages, instead of one per page.
 *
 * The session names ArtifactComments up front: with tool search off
 * (ENABLE_TOOL_SEARCH=false) Claude Code defers no tool, so no ToolSearch
 * round is spent before the reads. When such a session ends without reading
 * anything (a CLI that still hides the tool), the run is made again the way a
 * single call runs (runner.ts flags: ToolSearch loads the tool, once for the
 * whole session), and this process keeps that way from then on.
 */
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { ClaudeCliVersion } from "../drivers/claude.ts";
import { claudeAccountEmail } from "../drivers/claude/helpers.ts";
import { claudePinnedUsage } from "../connectors/hosts/claude-host.ts";
import type { ConnectorHostUsage } from "../connectors/hosts/types.ts";
import { readPinnedToolCalls, runPinnedClaudeCall } from "./pinned-call.ts";
import {
  CLAUDE_ARTIFACT_MODEL,
  claudeArtifactArgs,
  claudeArtifactCallResult,
  claudeArtifactEnv,
  type ClaudeArtifactAccount,
  type ClaudeArtifactRunResult,
  type ClaudeArtifactSpawn,
} from "./runner.ts";

/** Two attempts fit in the routine's code check limit (180 s, routine-precheck.ts). */
export const CLAUDE_ARTIFACT_COMMENTS_TIMEOUT_MS = 85_000;

const TOOL = "ArtifactComments" as const;

export interface CommentReads {
  /** per page url, the pages the session read (a page it did not reach is absent) */
  reads: Map<string, ClaudeArtifactRunResult>;
  /** the session's model rounds, from its result line */
  usage?: ConnectorHostUsage;
  error?: string;
}

export interface ReadCommentsOptions {
  account: ClaudeArtifactAccount;
  urls: string[];
  version?: ClaudeCliVersion | null;
  model?: string;
  timeoutMs?: number;
  spawn?: ClaudeArtifactSpawn;
  /** where the private working folder is made (tests) */
  stagingRoot?: string;
}

/** The CLI flags of the session. `direct`: only ArtifactComments, nothing deferred. */
export function claudeArtifactCommentsArgs(stagingDir: string, version: ClaudeCliVersion | null, model: string, direct: boolean): string[] {
  const args = claudeArtifactArgs(stagingDir, version, model);
  if (!direct) return args;
  args[args.indexOf("--tools") + 1] = TOOL;
  args[args.indexOf("--allowedTools") + 1] = TOOL;
  return args;
}

export function claudeArtifactCommentsPrompt(urls: string[]): string {
  return [
    `Call the tool ${TOOL} once for each input JSON below (${urls.length} calls, all in one message), then stop:`,
    ...urls.map((url) => JSON.stringify({ action: "read", url })),
  ].join("\n");
}

/** Every page's read, by url, from the session's transcript. */
export function parseClaudeArtifactCommentReads(stdout: string, urls: string[], accountEmail?: string): Map<string, ClaudeArtifactRunResult> {
  const wanted = new Set(urls);
  const reads = new Map<string, ClaudeArtifactRunResult>();
  const calls = readPinnedToolCalls(stdout, (use) => use.name === TOOL && (use.input as { action?: unknown } | undefined)?.action === "read");
  for (const { use, result } of calls) {
    const url = (use.input as { url?: unknown }).url;
    if (typeof url !== "string" || !wanted.has(url) || !result || reads.get(url)?.ok) continue;
    // a frame with several results carries no structured result: its text may be the JSON
    const read = claudeArtifactCallResult(result.structured === undefined ? { ...result, structured: jsonOf(result.text) } : result, TOOL, accountEmail);
    reads.set(url, read);
  }
  return reads;
}

function jsonOf(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return undefined;
  try { return JSON.parse(trimmed) as unknown; } catch { return undefined; }
}

/** Process-wide: the direct way read nothing once, so the ToolSearch way is used. */
let directRefused = false;
/** Tests only. */
export function resetClaudeArtifactCommentsWay(): void { directRefused = false; }

async function session(options: ReadCommentsOptions, direct: boolean): Promise<CommentReads & { ended: boolean; called: boolean }> {
  let staging: string;
  try {
    staging = realpathSync(mkdtempSync(join(options.stagingRoot ?? tmpdir(), "sagax-claude-comments-")));
  } catch (error) {
    return { reads: new Map(), error: `staging folder: ${error instanceof Error ? error.message : String(error)}`, ended: false, called: false };
  }
  try {
    const model = options.model ?? CLAUDE_ARTIFACT_MODEL;
    const env = claudeArtifactEnv(options.account.env);
    if (direct) env.ENABLE_TOOL_SEARCH = "false";
    const email = claudeAccountEmail(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"));
    const run = await runPinnedClaudeCall({
      cli: options.account.cli,
      args: claudeArtifactCommentsArgs(staging, options.version ?? null, model, direct),
      env,
      cwd: staging,
      prompt: claudeArtifactCommentsPrompt(options.urls),
      timeoutMs: options.timeoutMs ?? CLAUDE_ARTIFACT_COMMENTS_TIMEOUT_MS,
      label: TOOL,
      ...(options.spawn ? { spawn: options.spawn } : {}),
    });
    const usage = claudePinnedUsage(run.out, model);
    const called = readPinnedToolCalls(run.out, (use) => use.name === TOOL).length > 0;
    return {
      reads: parseClaudeArtifactCommentReads(run.out, options.urls, email),
      ...(usage ? { usage } : {}),
      ...(run.error ? { error: run.error } : {}),
      ended: !run.error && usage !== undefined,
      called,
    };
  } finally {
    try { rmSync(staging, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

function addUsage(a: ConnectorHostUsage | undefined, b: ConnectorHostUsage | undefined): ConnectorHostUsage | undefined {
  if (!a || !b) return a ?? b;
  const cachedInput = (a.cachedInput ?? 0) + (b.cachedInput ?? 0);
  return {
    model: b.model,
    input: a.input + b.input,
    output: a.output + b.output,
    ...(cachedInput ? { cachedInput } : {}),
    costUsd: a.costUsd === null || b.costUsd === null ? null : a.costUsd + b.costUsd,
  };
}

/** Read the comments of every page in one session. Never throws. */
export async function readClaudeArtifactComments(options: ReadCommentsOptions): Promise<CommentReads> {
  if (!options.urls.length) return { reads: new Map() };
  const direct = !directRefused;
  const first = await session(options, direct);
  if (!direct || first.called || !first.ended) {
    return { reads: first.reads, ...(first.usage ? { usage: first.usage } : {}), ...(first.error ? { error: first.error } : {}) };
  }
  // The session ended normally without one read: the tool was not there.
  directRefused = true;
  const second = await session(options, false);
  const usage = addUsage(first.usage, second.usage);
  return { reads: second.reads, ...(usage ? { usage } : {}), ...(second.error ? { error: second.error } : {}) };
}
