import { chmodSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ensureDirs } from "../../config.ts";
import type { ProviderInstance } from "../../contracts.ts";
import { removeTempDir } from "../../testing/cleanup.ts";
import { recordEvents, type EventRecorder } from "../../testing/events.ts";
import { ClaudeDriver } from "../claude.ts";
import { CLAUDE_NO_RESPONSE, COMPACT_CONTINUE_PROMPT } from "./compact-continue.ts";

const FAKE_CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "testing", "fake-claude-cli.ts");

/** #5910 through a real CLI process (the fake one): the driver's own
 * stdin, stream parsing and settle, not the handlers called by hand. */
describe("post-compaction continuation (fake CLI process)", () => {
  let instance: ProviderInstance;
  let recorder: EventRecorder;
  let scratch: string;

  beforeEach(() => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    scratch = mkdtempSync(join(tmpdir(), "omb-claude-compact-"));
  });

  afterEach(async () => {
    delete process.env.FAKE_CLAUDE_PROMPTS;
    delete process.env.FAKE_CLAUDE_COMPACT;
    delete process.env.FAKE_CLAUDE_COMPACT_SILENT;
    delete process.env.FAKE_CLAUDE_REPLIES;
    recorder?.stop();
    await instance?.dispose();
    await removeTempDir(scratch);
  });

  it("a compaction then the CLI sentence gives one continuation and the real answer", async () => {
    const prompts = join(scratch, "prompts.jsonl");
    process.env.FAKE_CLAUDE_PROMPTS = prompts;
    process.env.FAKE_CLAUDE_COMPACT = "1"; // compacts on this process's second turn
    process.env.FAKE_CLAUDE_COMPACT_SILENT = "1"; // and that turn ends on the sentence
    process.env.FAKE_CLAUDE_REPLIES = JSON.stringify(["first reply", "replaced by the sentence", "the real answer"]);
    instance = await ClaudeDriver.create({
      instanceId: "claude-compact-test",
      displayName: "Claude Test",
      environment: {},
      enabled: true,
      config: { cli: FAKE_CLI, permissionMode: "acceptEdits" },
    });
    recorder = recordEvents(instance.adapter);

    await instance.adapter.sendTurn({ threadId: "t-condensed", text: "one" });
    await recorder.until((e) => e.type === "turn.completed");
    recorder.events.length = 0;
    await instance.adapter.sendTurn({ threadId: "t-condensed", text: "two" });
    const done = await recorder.until((e) => e.type === "turn.completed");

    const sent = readFileSync(prompts, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(sent.map((p) => p.message.content)).toEqual([expect.stringMatching(/one$/), expect.stringMatching(/two$/), COMPACT_CONTINUE_PROMPT]);
    expect(JSON.stringify(recorder.events)).not.toContain(CLAUDE_NO_RESPONSE);
    expect(recorder.events.filter((e) => e.type === "turn.completed")).toHaveLength(1);
    expect(recorder.events.some((e) => e.type === "runtime.error")).toBe(false);
    expect(recorder.events.filter((e) => e.type === "item.completed" && e.itemType === "assistant_text").map((e: any) => e.text)).toEqual(["the real answer"]);
    expect(JSON.stringify(done)).not.toContain("compact_no_response");
  }, 30_000);
});
