import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { readPinnedToolCalls } from "./pinned-call.ts";
import {
  claudeArtifactCommentsArgs,
  parseClaudeArtifactCommentReads,
  readClaudeArtifactComments,
  resetClaudeArtifactCommentsWay,
} from "./comments-batch.ts";
import type { ClaudeArtifactSpawn } from "./runner.ts";

const dirs: string[] = [];
afterEach(() => {
  resetClaudeArtifactCommentsWay();
  for (const dir of dirs.splice(0)) void removeTempDir(dir);
});
function root(): string {
  const dir = mkdtempSync(join(tmpdir(), "claude-artifact-comments-"));
  dirs.push(dir);
  return dir;
}

const line = (frame: unknown) => `${JSON.stringify(frame)}\n`;
const page = (n: number) => `https://claude.ai/artifact/page${n}`;

/** One session that reads every url in one message, each result in its own frame. */
function readsTranscript(urls: string[], threads: (url: string) => unknown[] = () => []): string {
  return [
    line({ type: "system", subtype: "init", model: "claude-haiku-test" }),
    line({ type: "assistant", message: { content: urls.map((url, i) => ({ type: "tool_use", id: `c${i}`, name: "ArtifactComments", input: { action: "read", url } })) } }),
    ...urls.map((url, i) => line({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: `c${i}`, content: [{ type: "text", text: "threads" }] }] },
      tool_use_result: { threads: threads(url) },
    })),
    line({ type: "result", result: "", usage: { input_tokens: 10, cache_read_input_tokens: 30_000, cache_creation_input_tokens: 2_000, output_tokens: 300 }, total_cost_usd: 0.01 }),
  ].join("");
}

function fakeChild(stdout: string) {
  const child = new EventEmitter() as EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; prompt?: string };
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  let prompt = "";
  child.stdin.on("data", (chunk) => { prompt += String(chunk); });
  child.stdin.on("finish", () => {
    child.prompt = prompt;
    child.stdout.end(stdout);
    setImmediate(() => child.emit("close", 0));
  });
  return child;
}

describe("readClaudeArtifactComments [D-20261210-015]", () => {
  it("reads N pages with one engine start and one prompt naming every page", async () => {
    const urls = [page(1), page(2), page(3), page(4)];
    const starts: Array<{ args: string[]; env: NodeJS.ProcessEnv; child: ReturnType<typeof fakeChild> }> = [];
    const spawn: ClaudeArtifactSpawn = (_cli, args, opts) => {
      const child = fakeChild(readsTranscript(urls, (url) => (url === page(2) ? [{ id: "t1", status: "sent_to_claude", text: "Fix the title" }] : [])));
      starts.push({ args, env: opts.env, child });
      return child as never;
    };
    const result = await readClaudeArtifactComments({ account: { cli: "claude", env: { CLAUDE_CONFIG_DIR: root() } }, urls, spawn, stagingRoot: root() });
    expect(starts).toHaveLength(1);
    for (const url of urls) expect(starts[0]!.child.prompt).toContain(JSON.stringify({ action: "read", url }));
    expect([...result.reads.keys()].sort()).toEqual([...urls].sort());
    expect(result.reads.get(page(2))).toMatchObject({ ok: true, result: { threads: [{ id: "t1", status: "sent_to_claude" }] } });
    expect(result.usage).toEqual({ model: "claude-haiku-test", input: 32_010, output: 300, cachedInput: 30_000, costUsd: 0.01 });
  });

  it("names the comments tool up front with tool search off", async () => {
    let seen: { args: string[]; env: NodeJS.ProcessEnv } | undefined;
    const spawn: ClaudeArtifactSpawn = (_cli, args, opts) => {
      seen = { args, env: opts.env };
      return fakeChild(readsTranscript([page(1)])) as never;
    };
    await readClaudeArtifactComments({ account: { cli: "claude", env: { CLAUDE_CONFIG_DIR: root() } }, urls: [page(1)], spawn, stagingRoot: root() });
    expect(seen?.env.ENABLE_TOOL_SEARCH).toBe("false");
    expect(seen?.args[seen.args.indexOf("--tools") + 1]).toBe("ArtifactComments");
    expect(seen?.args[seen.args.indexOf("--allowedTools") + 1]).toBe("ArtifactComments");
    expect(claudeArtifactCommentsArgs("/tmp/s", null, "haiku", false)).toContain("Artifact,ArtifactData,ArtifactComments,ToolSearch,Read");
  });

  it("runs again once the ToolSearch way when the direct session read nothing, and keeps that way", async () => {
    const urls = [page(1), page(2)];
    const ways: string[] = [];
    const spawn: ClaudeArtifactSpawn = (_cli, _args, opts) => {
      const direct = opts.env.ENABLE_TOOL_SEARCH === "false";
      ways.push(direct ? "direct" : "search");
      return fakeChild(direct
        ? line({ type: "result", result: "", usage: { input_tokens: 5, output_tokens: 1 }, total_cost_usd: 0.001 })
        : readsTranscript(urls)) as never;
    };
    const account = { cli: "claude", env: { CLAUDE_CONFIG_DIR: root() } };
    const first = await readClaudeArtifactComments({ account, urls, spawn, stagingRoot: root() });
    expect(ways).toEqual(["direct", "search"]);
    expect(first.reads.size).toBe(2);
    expect(first.usage?.input).toBe(5 + 32_010);
    await readClaudeArtifactComments({ account, urls, spawn, stagingRoot: root() });
    expect(ways).toEqual(["direct", "search", "search"]);
  });

  it("starts nothing without a page", async () => {
    let starts = 0;
    const result = await readClaudeArtifactComments({ account: { cli: "claude", env: {} }, urls: [], spawn: () => { starts += 1; return fakeChild("") as never; } });
    expect(starts).toBe(0);
    expect(result.reads.size).toBe(0);
  });
});

describe("parseClaudeArtifactCommentReads", () => {
  it("keeps only the pages asked, reads a frame of several results from its text, and marks another account's page", () => {
    const frames = [
      line({ type: "assistant", message: { content: [
        { type: "tool_use", id: "a", name: "ArtifactComments", input: { action: "read", url: page(1) } },
        { type: "tool_use", id: "b", name: "ArtifactComments", input: { action: "read", url: page(2) } },
        { type: "tool_use", id: "c", name: "ArtifactComments", input: { action: "read", url: page(9) } },
      ] } }),
      line({ type: "user", message: { content: [
        { type: "tool_result", tool_use_id: "a", content: '{"threads":[{"id":"t","status":"open","text":"hi"}]}' },
        { type: "tool_result", tool_use_id: "b", content: "Couldn't check who made this artifact. Let Claude read it?", is_error: true },
        { type: "tool_result", tool_use_id: "c", content: "{}" },
      ] }, tool_use_result: { ignored: true } }),
    ].join("");
    const reads = parseClaudeArtifactCommentReads(frames, [page(1), page(2)], "person@example.com");
    expect(reads.get(page(1))).toMatchObject({ ok: true, result: { threads: [{ id: "t" }] } });
    expect(reads.get(page(2))).toEqual({ ok: false, blocked: "other_account", account: "person@example.com" });
    expect(reads.has(page(9))).toBe(false);
    expect(readPinnedToolCalls(frames, () => true)).toHaveLength(3);
  });
});
