import { EventEmitter } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import type { UsageRow } from "../usage/usage-ledger.ts";
import { readClaudeArtifactComments, resetClaudeArtifactCommentsWay } from "./comments-batch.ts";
import { checkClaudeArtifactComments, newestCommentAt, type CommentsCheckDeps } from "./comments-check.ts";
import type { ClaudeArtifactSpawn } from "./runner.ts";
import { TrackedArtifactStore } from "./tracked.ts";

const dirs: string[] = [];
afterEach(() => {
  resetClaudeArtifactCommentsWay();
  for (const dir of dirs.splice(0)) void removeTempDir(dir);
});
function root(): string {
  const dir = mkdtempSync(join(tmpdir(), "claude-artifact-check-"));
  dirs.push(dir);
  return dir;
}

const line = (frame: unknown) => `${JSON.stringify(frame)}\n`;
const page = (n: number) => `https://claude.ai/artifact/page${n}`;
const PERSON = "person@example.com";
const ROUTINE = { id: "r1", name: "Commentaires des artefacts", botId: "bot-1", runAs: PERSON };
const NOW = Date.parse("2026-12-10T12:00:00.000Z");

function session(urls: string[], threads: Record<string, unknown[]>): string {
  return [
    line({ type: "system", subtype: "init", model: "claude-haiku-test" }),
    line({ type: "assistant", message: { content: urls.map((url, i) => ({ type: "tool_use", id: `c${i}`, name: "ArtifactComments", input: { action: "read", url } })) } }),
    ...urls.map((url, i) => line({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: `c${i}`, content: "threads" }] },
      tool_use_result: { threads: threads[url] ?? [] },
    })),
    line({ type: "result", result: "", usage: { input_tokens: 20, cache_read_input_tokens: 40_000, cache_creation_input_tokens: 0, output_tokens: 150 }, total_cost_usd: 0.02 }),
  ].join("");
}

function fakeChild(stdout: string) {
  const child = new EventEmitter() as EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough };
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdin.resume();
  child.stdin.on("finish", () => {
    child.stdout.end(stdout);
    setImmediate(() => child.emit("close", 0));
  });
  return child;
}

function setup(threads: Record<string, unknown[]>, pages: number[], clock = { now: NOW }) {
  const tracked = new TrackedArtifactStore(join(root(), "claude-artifacts.json"), () => new Date(clock.now));
  for (const n of pages) tracked.track({ principalId: PERSON, botId: "bot-1", url: page(n), title: `Page ${n}` });
  let starts = 0;
  const spawn: ClaudeArtifactSpawn = () => {
    starts += 1;
    return fakeChild(session(pages.map(page), threads)) as never;
  };
  const booked: Array<Omit<UsageRow, "at" | "costSource">> = [];
  const deps: CommentsCheckDeps = {
    tracked,
    account: () => ({ cli: "claude", env: { CLAUDE_CONFIG_DIR: root() }, instanceId: "claude" }),
    organization: true,
    botName: () => "Helper",
    book: (row) => { booked.push(row); },
    threadId: () => "claude-artifact-comments-1",
    read: (options) => readClaudeArtifactComments({ ...options, spawn, stagingRoot: root() }),
  };
  return { tracked, deps, booked, starts: () => starts };
}

describe("checkClaudeArtifactComments [D-20261210-015]", () => {
  it("starts the engine once for every tracked page and wakes only for a thread sent to Claude", async () => {
    const { deps, starts } = setup({
      [page(2)]: [{ id: "t1", status: "sent_to_claude", text: "Please fix the chart" }, { id: "t2", status: "resolved", text: "done" }],
    }, [1, 2, 3, 4, 5]);
    const verdict = await checkClaudeArtifactComments(ROUTINE, PERSON, deps);
    expect(starts()).toBe(1);
    expect(verdict.wake).toBe(true);
    const note = (verdict as { note: string }).note;
    expect(note).toContain(page(2));
    expect(note).toContain("thread_id t1");
    expect(note).not.toContain("thread_id t2");
    expect(note).not.toContain(page(1));
  });

  it("the comments of a page a confined turn published last wake a confined run, once the other pages have none", async () => {
    const waits = (id: string) => [{ id, status: "sent_to_claude", text: "Please fix the chart" }];
    const { deps, tracked } = setup({ [page(1)]: waits("t1"), [page(2)]: waits("t2") }, [1, 2]);
    const publish = (n: number, confined?: true) => tracked.track({ principalId: PERSON, botId: "bot-1", url: page(n), title: "", ...(confined ? { confined } : {}) });
    publish(2, true);
    const own = await checkClaudeArtifactComments(ROUTINE, PERSON, deps) as { note: string; confined?: true };
    expect(own.confined).toBeUndefined();
    expect(own.note).toContain("t1");
    expect(own.note).not.toContain("t2");
    publish(1, true);
    expect(await checkClaudeArtifactComments(ROUTINE, PERSON, deps)).toMatchObject({ wake: true, confined: true, note: expect.stringMatching(/t1[\s\S]*t2/) });
    publish(1);
    expect(tracked.forPrincipal(PERSON).map((row) => row.confined), "published again by an ordinary turn").toEqual([undefined, true]);
    tracked.track({ principalId: PERSON, botId: "bot-1", url: page(3), title: "", confined: true });
    expect(tracked.forPrincipal(PERSON).at(-1)!.confined, "a new page").toBe(true);
  });

  it("stays quiet when nothing waits for Claude", async () => {
    const { deps, starts } = setup({}, [1, 2]);
    expect(await checkClaudeArtifactComments(ROUTINE, PERSON, deps)).toEqual({ wake: false, reason: "no comment waits for Claude" });
    expect(starts()).toBe(1);
  });

  it("books the session as a usage row of the routine", async () => {
    const { deps, booked } = setup({}, [1, 2, 3]);
    await checkClaudeArtifactComments(ROUTINE, PERSON, deps);
    expect(booked).toEqual([{
      botId: "bot-1",
      botName: "Helper",
      threadId: "claude-artifact-comments-1",
      instanceId: "claude",
      driverKind: "claudeAgent",
      model: "claude-haiku-test",
      input: 40_020,
      output: 150,
      cachedInput: 40_000,
      costUsd: 0.02,
      trigger: { kind: "routine", routineId: "r1", label: "Commentaires des artefacts", runAsPrincipalId: PERSON },
      access: "subscription",
      payerPrincipalId: PERSON,
    }]);
  });

  it("starts nothing for a person whose pages are all forgotten", async () => {
    const clock = { now: NOW - 15 * 24 * 60 * 60_000 };
    const { deps, starts, booked } = setup({}, [1], clock);
    clock.now = NOW;
    expect(await checkClaudeArtifactComments(ROUTINE, PERSON, deps)).toEqual({ wake: false, reason: "no artifact to watch" });
    expect(starts()).toBe(0);
    expect(booked).toEqual([]);
  });

  it("keeps the newest comment of each page it read", async () => {
    const { deps, tracked } = setup({
      [page(1)]: [{ id: "t1", status: "open", text: "hi", createdAt: "2026-12-01T10:00:00.000Z", replies: [{ text: "ok", createdAt: "2026-12-09T10:00:00.000Z" }] }],
    }, [1, 2]);
    await checkClaudeArtifactComments(ROUTINE, PERSON, deps);
    expect(tracked.forPrincipal(PERSON).find((row) => row.url === page(1))?.commentedAt).toBe("2026-12-09T10:00:00.000Z");
    expect(tracked.forPrincipal(PERSON).find((row) => row.url === page(2))?.commentedAt).toBeUndefined();
    expect(newestCommentAt([])).toBeUndefined();
  });
});
