import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ensureDirs } from "../../config.ts";
import type { ProviderInstance } from "../../contracts.ts";
import { removeTempDir } from "../../testing/cleanup.ts";
import { recordEvents, type EventRecorder } from "../../testing/events.ts";
import { ClaudeDriver } from "../claude.ts";
import { CLAUDE_ENVIRONMENT_OUT_FLAG, claudeEnvironmentOutArgs } from "./environment-section.ts";

const FAKE_CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "testing", "fake-claude-cli.ts");

describe("the CLI's environment section stays out of a bot's shared system prompt [D-20261210-015]", () => {
  it("asks only a CLI that writes the folder into its system prompt and accepts the flag", () => {
    expect(claudeEnvironmentOutArgs(null)).toEqual([]);
    expect(claudeEnvironmentOutArgs([2, 1, 97])).toEqual([]);
    expect(claudeEnvironmentOutArgs([2, 1, 98])).toEqual([CLAUDE_ENVIRONMENT_OUT_FLAG]);
    expect(claudeEnvironmentOutArgs([2, 1, 267])).toEqual([CLAUDE_ENVIRONMENT_OUT_FLAG]);
    expect(claudeEnvironmentOutArgs([2, 1, 268])).toEqual([]);
    expect(claudeEnvironmentOutArgs([2, 1, 337])).toEqual([]);
    expect(claudeEnvironmentOutArgs([3, 0, 0])).toEqual([]);
  });

  describe("through the driver (fake CLI process)", () => {
    let instance: ProviderInstance | undefined;
    let recorder: EventRecorder | undefined;
    let scratch: string;
    let log: string;

    beforeEach(() => {
      ensureDirs();
      chmodSync(FAKE_CLI, 0o755);
      scratch = mkdtempSync(join(tmpdir(), "omb-claude-env-section-"));
      log = join(scratch, "turns.jsonl");
      process.env.FAKE_CLAUDE_DUMP_LOG = log;
    });

    afterEach(async () => {
      delete process.env.FAKE_CLAUDE_DUMP_LOG;
      recorder?.stop();
      await instance?.dispose();
      instance = undefined;
      await removeTempDir(scratch);
    });

    const start = async (version: string) => {
      instance = await ClaudeDriver.create({
        instanceId: "claude-env-section-test",
        displayName: "Claude Test",
        environment: { FAKE_CLAUDE_VERSION: version },
        enabled: true,
        config: { cli: FAKE_CLI, permissionMode: "acceptEdits" },
      });
      recorder = recordEvents(instance.adapter);
    };
    const folderFor = (thread: string) => {
      const folder = join(scratch, "task-workspaces", "nimbus", thread);
      mkdirSync(folder, { recursive: true });
      return realpathSync(folder);
    };
    const turn = async (input: Parameters<ProviderInstance["adapter"]["sendTurn"]>[0]) => {
      recorder!.events.length = 0;
      await instance!.adapter.sendTurn(input);
      await recorder!.until((e) => e.type === "turn.completed");
    };
    const launches = () => readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    const stable = "You are Nimbus.\n\nStanding instructions, the same in every conversation.";

    it("two conversations of one bot: flag on each launch, each in its own folder, the other's folder never named", async () => {
      await start("2.1.267");
      const [first, second] = [folderFor("thread-one"), folderFor("thread-two")];
      for (const [threadId, cwd] of [["thread-one", first], ["thread-two", second]] as const) {
        const volatile = `\n\nCurrent working folder of this conversation: ${cwd}`;
        await turn({ threadId, botId: "nimbus", text: "hello", cwd, system: stable + volatile, systemStable: stable, systemVolatile: volatile });
      }
      const [one, two] = launches();
      for (const launch of [one, two]) expect(launch.argv).toContain(CLAUDE_ENVIRONMENT_OUT_FLAG);
      // the folders stay apart: each engine runs in its own, and the second
      // conversation's launch never names the first one's folder
      expect(realpathSync(one.cwd)).toBe(first);
      expect(realpathSync(two.cwd)).toBe(second);
      expect(JSON.stringify(two.argv)).not.toContain(first);
      expect(two.argv).not.toContain("--add-dir");
      // what Sagax appends is the same bytes in both, with no folder in it
      expect(two.systemPromptFile).toBe(one.systemPromptFile);
      expect(one.systemPromptFile).not.toContain(first);
    });

    it("a guest's confined conversation keeps its refusal of reads outside its own folder", async () => {
      await start("2.1.267");
      const cwd = folderFor("guest-thread");
      await turn({ threadId: "guest-thread", botId: "nimbus", text: "hello", approvalMode: "ask", guestConfined: true, cwd });
      const [launch] = launches();
      expect(launch.argv).toContain(CLAUDE_ENVIRONMENT_OUT_FLAG);
      expect(launch.argv).toContain("--restricted");
      expect(launch.settings.permissions.blockReadsOutsideWorkingDirectories).toBe(true);
      expect(realpathSync(launch.cwd)).toBe(cwd);
    });

    it("a CLI that already keeps the folder out of its system prompt launches as before", async () => {
      await start("2.1.337");
      const cwd = folderFor("thread-new-cli");
      await turn({ threadId: "thread-new-cli", botId: "nimbus", text: "hello", cwd, system: stable });
      expect(launches()[0].argv).not.toContain(CLAUDE_ENVIRONMENT_OUT_FLAG);
    });
  });
});
