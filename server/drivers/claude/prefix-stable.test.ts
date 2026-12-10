// D-20261210-015: one conversation keeps one Claude Code process and one
// stable prompt, whatever the kind of turn. A teammate's turn one hop away
// used to drop the team roster and the skill-authoring paragraph from the
// stable half and to turn select_computer and skill_manage off: the CLI was
// relaunched for that turn and again for the person's next one, and each
// relaunch re-wrote the whole conversation into the provider's cache.
import { chmodSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ensureDirs } from "../../config.ts";
import type { ProviderInstance } from "../../contracts.ts";
import { recordEvents, type EventRecorder } from "../../testing/events.ts";
import { removeTempDir } from "../../testing/cleanup.ts";
import { ClaudeDriver } from "../claude.ts";

const FAKE_CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "testing", "fake-claude-cli.ts");

type Turn = { teammate?: boolean; selectComputer?: boolean; claims?: boolean; phone?: string };

describe("Claude prefix within one conversation (D-20261210-015)", () => {
  let instance: ProviderInstance;
  let recorder: EventRecorder;
  let scratch: string;
  let dumpLog: string;

  beforeEach(async () => {
    ensureDirs();
    chmodSync(FAKE_CLI, 0o755);
    scratch = mkdtempSync(join(tmpdir(), "claude-prefix-stable-"));
    dumpLog = join(scratch, "turns.jsonl");
    process.env.FAKE_CLAUDE_DUMP_LOG = dumpLog;
    instance = await ClaudeDriver.create({
      instanceId: "claude-prefix", displayName: "Claude", environment: {}, enabled: true,
      config: { cli: FAKE_CLI, permissionMode: "acceptEdits" },
    });
    recorder = recordEvents(instance.adapter);
  });

  afterEach(async () => {
    delete process.env.FAKE_CLAUDE_DUMP_LOG;
    recorder?.stop();
    await instance?.dispose();
    await removeTempDir(scratch);
  });

  const send = async (threadId: string, n: number, turn: Turn) => {
    const before = recorder.events.filter((e) => e.type === "turn.completed").length;
    const stable = "You are Editor. Team: Wren checks packages.";
    await instance.adapter.sendTurn({
      threadId, text: `turn ${n}`, system: `${stable}\nMemory ${n}`, systemStable: stable, systemVolatile: `\nMemory ${n}`,
      integrations: { agents: { command: process.execPath, args: ["/fake/agents-proxy.js"], env: {
        SAGAX_BOT_ID: "b1", SAGAX_COMMS_TOKEN: `token-${n}`, SAGAX_TURN_DEPTH: turn.teammate ? "1" : "0",
        SAGAX_PEER_HOP: turn.teammate ? "1" : "0", SAGAX_ROUTE_MESSAGES: turn.teammate ? "0" : "1",
        SAGAX_SKILL_AUTHORING_ENABLED: turn.teammate ? "0" : "1",
        SAGAX_SELECT_COMPUTER: (turn.selectComputer ?? !turn.teammate) ? "1" : "0",
        SAGAX_CLAIMS: turn.claims === false ? "0" : "1",
        SAGAX_PHONE_TOOLS: turn.phone ?? "camera,location",
        SAGAX_GROUP_TURN: "0", SAGAX_VOICE_CALL: "0",
      } } },
    });
    await recorder.until(() => recorder.events.filter((e) => e.type === "turn.completed").length > before);
  };
  const turns = () => readFileSync(dumpLog, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { pid: number; systemPromptFile: string });

  it("serves a teammate's turn, a card reply and the person's next turns in the process the person's turn launched", async () => {
    await send("t-team", 0, {});
    await send("t-team", 1, { teammate: true });
    await send("t-team", 2, {});
    await send("t-team", 3, { selectComputer: false }); // a card reply: no computer choice
    await send("t-team", 4, { claims: false, phone: "camera" }); // fewer tools connected this turn
    await send("t-team", 5, {});
    const seen = turns();
    expect(seen).toHaveLength(6);
    expect(new Set(seen.map((turn) => turn.pid)).size).toBe(1);
    expect(new Set(seen.map((turn) => turn.systemPromptFile))).toEqual(new Set(["You are Editor. Team: Wren checks packages."]));
  });

  it("still relaunches a process that lacks a tool the next turn needs", async () => {
    await send("t-more", 0, { selectComputer: false });
    await send("t-more", 1, {});
    await send("t-more", 2, { phone: "camera,location,contacts" });
    expect(new Set(turns().map((turn) => turn.pid)).size).toBe(3);
  });
});
