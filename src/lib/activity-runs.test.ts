import { describe, expect, it } from "vitest";

import { describeRun, groupActivityRuns, groupTranscript, isHiddenStatusActivity, isRecoveryActivity, isStatusActivity, isToolStep, sandboxWakeElapsed, sandboxWakeLineText, sandboxWakeLiveLine, statusActivity } from "./activity-runs";
import { collapseIncomingLines, incomingParties, incomingTail } from "./incoming-line";
import type { Message } from "@/state/store";
import { CAPACITY_WAIT_NOTICE, SANDBOX_WAKE_NOTICE, SANDBOX_WAKE_TIMEOUT_NOTICE } from "../../shared/sandbox-wake";
import { workspaceLineName } from "../../shared/workspace-line";
import { ONE_PASSWORD_WAITING } from "../../shared/credential-vault";

let seq = 0;
const tool = (name: string, ok = true): Message =>
  ({ id: `t${++seq}`, at: seq, role: "bot", kind: "activity", tool: { name, ok } });
/** a step with no verdict yet — `ok` absent, not `ok: undefined`, which a
 * default parameter would quietly turn back into a finished step */
const running = (name: string): Message =>
  ({ id: `t${++seq}`, at: seq, role: "bot", kind: "activity", tool: { name } });
const text = (body: string): Message => ({ id: `m${++seq}`, at: seq, role: "bot", kind: "text", text: body });

describe("groupActivityRuns", () => {
  it("folds consecutive tool steps into one run", () => {
    const items = groupActivityRuns([tool("Edit"), tool("Bash"), tool("Edit")]);
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("run");
    expect(items[0].kind === "run" && items[0].messages).toHaveLength(3);
  });

  it("keeps text between runs, so a run never swallows what the bot said", () => {
    const items = groupActivityRuns([tool("Edit"), tool("Edit"), text("Now the sitemap:"), tool("Write"), tool("Write")]);
    expect(items.map((i) => i.kind)).toEqual(["run", "message", "run"]);
  });

  it("never folds an opened-thread chip into a run — it is navigation, not work", () => {
    const opened: Message = { ...tool("Opened thread #QA PR 245 on Scout"),
      threadRef: { botId: "scout", threadId: "qa-245", title: "QA PR 245" } };
    const items = groupActivityRuns([tool("Edit"), tool("Edit"), opened, tool("Write"), tool("Write")]);
    expect(items.map((i) => i.kind)).toEqual(["run", "message", "run"]);
  });

  it("never folds a bot-to-bot chip into a run — it links to the other conversation", () => {
    const messaged: Message = { ...tool("Messaged @Ada"),
      comm: { groupId: "g1", withBotId: "ada", withName: "Ada", withColor: "blue" } };
    const items = groupActivityRuns([tool("Edit"), tool("Edit"), messaged, tool("Write"), tool("Write")]);
    expect(items.map((i) => i.kind)).toEqual(["run", "message", "run"]);
  });

  it("leaves a lone tool step as an ordinary message", () => {
    const items = groupActivityRuns([text("hi"), tool("Edit"), text("done")]);
    expect(items.map((i) => i.kind)).toEqual(["message", "message", "message"]);
  });

  it("keeps a step that is still running in the group, which then says what runs now", () => {
    const items = groupActivityRuns([tool("Edit"), tool("Edit"), running("Bash")]);
    expect(items.map((i) => i.kind)).toEqual(["run"]);
    expect(items[0].kind === "run" && items[0].messages.at(-1)?.tool?.name).toBe("Bash");
    // still working: no time yet
    expect(items[0].kind === "run" && items[0].elapsedMs).toBeUndefined();
  });

  it("puts every step of one turn, failed ones included, in one group", () => {
    // the capture: Used 6 tools, Could not use mcp, Used mcp, ... as ten rows
    const steps = [
      tool("Read"), tool("mcp", false), tool("mcp", false), tool("mcp"), tool("mcp", false),
      tool("mcp", false), tool("Bash"), tool("Bash"), tool("mcp", false), tool("mcp"),
    ];
    const items = groupActivityRuns([text("check the ticket"), ...steps, text("Here is the summary")]);
    expect(items.map((i) => i.kind)).toEqual(["message", "run", "message"]);
    expect(items[1].kind === "run" && items[1].messages).toEqual(steps);
  });

  it("never folds a failed turn, which renders as an error not a tool run", () => {
    const items = groupActivityRuns([tool("Edit"), tool("error: the CLI exited")]);
    expect(items.map((i) => i.kind)).toEqual(["message", "message"]);
  });

  it("keeps a usage-limit line visible between successful tool runs", () => {
    const recovery = tool("recovery: Limit reached on Claude and no other engine is available: your message will be sent again when it resets (around 2:05 PM).");
    const messages = [tool("Read"), tool("Edit"), recovery, tool("Bash"), tool("Write")];
    expect(isRecoveryActivity(recovery)).toBe(true);
    expect(isRecoveryActivity(text("recovery: ordinary text"))).toBe(false);
    for (const group of [groupActivityRuns, groupTranscript]) {
      const items = group(messages);
      expect(items.map(item => item.kind)).toEqual(["run", "message", "run"]);
      expect(items[1]).toEqual({ kind: "message", message: recovery });
    }
  });

  it("never draws an automatic recovery, nor lets it split a stretch of work (the maintainer, 2026-10-26)", () => {
    const recovery = tool("recovery: Automatic recovery: trying a backup once.");
    expect(isHiddenStatusActivity(recovery)).toBe(true);
    for (const group of [groupActivityRuns, groupTranscript]) {
      expect(group([tool("Read"), recovery, tool("Bash")]).map(item => item.kind)).toEqual(["run"]);
    }
  });

  it("keeps a stopped turn visible between successful tool runs", () => {
    const stopped = tool("stopped: Stopped");
    const messages = [tool("Read"), tool("Edit"), stopped, tool("Bash"), tool("Write")];
    expect(statusActivity(stopped)).toEqual({ kind: "stopped", text: "Stopped" });
    for (const group of [groupActivityRuns, groupTranscript]) {
      const items = group(messages);
      expect(items.map(item => item.kind)).toEqual(["run", "message", "run"]);
      expect(items[1]).toEqual({ kind: "message", message: stopped });
    }
  });

  it("2026-10-18: a bot moved off a provider the organization hid is a notice, never folded", () => {
    const moved = { ...tool("notice: Your organization no longer offers Grok. This bot now uses Auto, starting on Claude."), tool: { name: "notice: x", ok: true, engineMove: { from: "Grok", to: "Claude" } } } as Message;
    expect(statusActivity(moved)).toEqual({ kind: "notice", text: "Your organization no longer offers Grok. This bot now uses Auto, starting on Claude." });
  });

  it("shows the cluster wake rows as notices in the person's language", () => {
    expect(statusActivity(tool(SANDBOX_WAKE_NOTICE))).toEqual({ kind: "notice", text: "The environment was asleep. Starting can take a few minutes." });
    expect(statusActivity(tool(SANDBOX_WAKE_TIMEOUT_NOTICE))).toEqual({ kind: "notice", text: "The server environment did not start in time. Send the message again in a few minutes." });
  });

  it("shows Auto's Workspace lines as notices in the person's language, never folded", () => {
    expect(statusActivity(tool(workspaceLineName({ target: "this_computer" })))).toEqual({ kind: "notice", text: "On your computer" });
    expect(statusActivity(tool(workspaceLineName({ target: "browser" })))).toEqual({ kind: "notice", text: "In the browser" });
    expect(statusActivity(tool(workspaceLineName({ target: "cloud", fallback: { wanted: "this_computer", reason: "offline" } }))))
      .toEqual({ kind: "notice", text: "Moved to Cloud: your computer is offline" });
    expect(statusActivity(tool(workspaceLineName({ target: "this_computer", fallback: { wanted: "browser", reason: "unavailable" } }))))
      .toEqual({ kind: "notice", text: "Moved to This computer: Browser is not available" });
    expect(isToolStep(tool(workspaceLineName({ target: "cloud" })))).toBe(false);
  });

  it("never draws a Workspace line, nor lets one split a stretch of work (the maintainer, 2026-10-26)", () => {
    const here = tool(workspaceLineName({ target: "this_computer" }));
    const cloud = tool(workspaceLineName({ target: "cloud" }));
    const moved = tool(workspaceLineName({ target: "cloud", fallback: { wanted: "this_computer", reason: "offline" } }));
    const back = tool(workspaceLineName({ target: "this_computer", fallback: { wanted: "browser", reason: "unavailable" } }));
    for (const line of [here, cloud, moved, back]) expect(isHiddenStatusActivity(line)).toBe(true);
    const answer = text("ok");
    for (const group of [groupTranscript, groupActivityRuns]) {
      for (const line of [here, cloud, moved, back]) {
        expect(group([line, answer])).toEqual([{ kind: "message", message: answer }]);
        expect(group([tool("Read"), line, tool("Edit")]).map(item => item.kind)).toEqual(["run"]);
      }
    }
  });

  it("keeps a Data receipt whose title starts with notice:", () => {
    const receipt: Message = {
      ...tool("notice: revenue by region"),
      dataResult: { botId: "pepper", cardId: "c1", title: "notice: revenue by region", kind: "table", sql: "SELECT 1" },
    };
    expect(isHiddenStatusActivity(receipt)).toBe(false);
    expect(isToolStep(receipt)).toBe(false);
    const messages = [tool("Read"), tool("Edit"), receipt, tool("Bash"), tool("Write")];
    for (const group of [groupActivityRuns, groupTranscript]) {
      const items = group(messages);
      expect(items.map((item) => item.kind)).toEqual(["run", "message", "run"]);
      expect(items[1]).toEqual({ kind: "message", message: receipt });
    }
  });

  it("never draws an engine's technical notice (an MCP server skipped, a model fallback)", () => {
    for (const name of [
      'notice: MCP server "slack" was skipped for this turn: 401 Unauthorized',
      "notice: OpenCode no longer offers opencode/x, so this conversation uses opencode/big-pickle.",
    ]) {
      const notice = tool(name);
      expect(isHiddenStatusActivity(notice)).toBe(true);
      for (const group of [groupActivityRuns, groupTranscript]) {
        expect(group([tool("Read"), notice, tool("Bash")]).map(item => item.kind)).toEqual(["run"]);
      }
    }
  });

  it("keeps a notice that asks something of the person visible between successful tool runs", () => {
    const notice = tool(ONE_PASSWORD_WAITING);
    const messages = [tool("Read"), tool("Edit"), notice, tool("Bash"), tool("Write")];
    expect(statusActivity(notice)?.kind).toBe("notice");
    expect(isHiddenStatusActivity(notice)).toBe(false);
    expect(isRecoveryActivity(notice)).toBe(false);
    expect(statusActivity(text("notice: ordinary text"))).toBeNull();
    for (const group of [groupActivityRuns, groupTranscript]) {
      const items = group(messages);
      expect(items.map(item => item.kind)).toEqual(["run", "message", "run"]);
      expect(items[1]).toEqual({ kind: "message", message: notice });
    }
  });

  it("keeps a failed tool in its group: the group counts it", () => {
    const items = groupActivityRuns([
      tool("Read"),
      tool("Edit"),
      tool("Bash", false),
      tool("Write"),
      tool("Write"),
    ]);
    expect(items.map((i) => i.kind)).toEqual(["run"]);
  });

  it("times a group from its first step to the end of its last", () => {
    const at = (name: string, start: number, durationMs: number): Message => ({ ...tool(name), at: start, tool: { name, ok: true, durationMs } });
    const items = groupActivityRuns([at("Read", 10_000, 1_000), at("Bash", 20_000, 5_000)]);
    expect(items[0].kind === "run" && items[0].elapsedMs).toBe(15_000);
  });

  it("gives a run a stable id taken from its first step", () => {
    const steps = [tool("Edit"), tool("Edit")];
    const items = groupActivityRuns(steps);
    expect(items[0].kind === "run" && items[0].id).toBe(`run:${steps[0].id}`);
  });

  it("does not attribute consecutive room steps from different bots to one sender", () => {
    const roomTool = (name: string, botId: string): Message => ({
      ...tool(name),
      from: { botId, name: botId, color: "blue" },
    });

    expect(
      groupActivityRuns([
        roomTool("Read", "alice"),
        roomTool("Edit", "alice"),
        roomTool("Write", "bob"),
        roomTool("Bash", "bob"),
      ]).map((item) => item.kind),
    ).toEqual(["run", "run"]);
  });

  it("keeps local calendar-day boundaries between activity runs", () => {
    const beforeMidnight = new Date(2026, 0, 1, 23, 59).getTime();
    const afterMidnight = new Date(2026, 0, 2, 0, 1).getTime();
    const stepAt = (name: string, at: number): Message => ({ ...tool(name), at });

    expect(
      groupActivityRuns([
        stepAt("Read", beforeMidnight),
        stepAt("Edit", beforeMidnight),
        stepAt("Write", afterMidnight),
        stepAt("Bash", afterMidnight),
      ]).map((item) => item.kind),
    ).toEqual(["run", "run"]);
  });
});

describe("isToolStep", () => {
  const opened: Message = { ...tool("Opened thread #QA PR 245 on Scout"),
    threadRef: { botId: "scout", threadId: "qa-245", title: "QA PR 245" } };
  const messaged: Message = { ...tool("Messaged @Ada"),
    comm: { groupId: "g1", withBotId: "ada", withName: "Ada", withColor: "blue" } };

  it("is true for a tool the bot ran, whether it is running, finished or failed", () => {
    const steps = [tool("Edit"), running("Bash"), tool("Bash", false)];
    expect(steps.filter((step) => isToolStep(step))).toEqual(steps);
    // narrows the message: its tool can be read without another check
    const step = tool("Edit");
    expect(isToolStep(step) && step.tool.name).toBe("Edit");
  });

  it("is false for what is not work: chips that link elsewhere, status rows and a failed turn", () => {
    const rows = [
      opened,
      messaged,
      tool("notice: the engine runs another model"),
      tool("recovery: Automatic recovery: trying a backup once."),
      tool("error: the CLI exited"),
    ];
    expect(rows.filter((row) => isToolStep(row))).toEqual([]);
  });

  // Only a call's record asks for the provider's item id (call-record.ts): the
  // chat folds the harness's own chips, such as an automatic approval's receipt,
  // with the steps around them, and has always done so.
  it("does not ask for a provider item id: the chat still folds the harness's own chips", () => {
    const receipt = tool("approved Bash (full access): pnpm test");
    expect(receipt.tool).not.toHaveProperty("itemId");
    expect(isToolStep(receipt)).toBe(true);
    const items = groupActivityRuns([tool("Edit"), receipt, tool("Write")]);
    expect(items.map((i) => i.kind)).toEqual(["run"]);
    expect(items[0].kind === "run" && items[0].messages).toHaveLength(3);
  });

  it("is false for anything that is not an activity row with a tool", () => {
    const noTool: Message = { id: "n1", at: 1, role: "bot", kind: "activity" };
    const notActivity: Message = { ...tool("Edit"), kind: "text" };
    expect([text("hi"), noTool, notActivity].filter((row) => isToolStep(row))).toEqual([]);
  });
});

describe("describeRun", () => {
  it("counts repeats and names the tools in order of first use", () => {
    expect(describeRun([tool("Edit"), tool("Bash"), tool("Edit"), tool("Edit")])).toBe("4 steps · Edit ×3, Bash");
  });

  it("names a single repeat without a multiplier", () => {
    expect(describeRun([tool("Edit"), tool("Bash")])).toBe("2 steps · Edit, Bash");
  });

  it("trims a long tail of tool names rather than running off the row", () => {
    expect(describeRun([tool("Edit"), tool("Bash"), tool("Write"), tool("Grep"), tool("Read")])).toBe(
      "5 steps · Edit, Bash, Write +2 more",
    );
  });
});

describe("groupTranscript", () => {
  const assistant = (
    body: string,
    turnId: string,
    turnTerminal = false,
    at = ++seq * 1_000,
  ): Message => ({
    id: `m${++seq}`,
    at,
    role: "bot",
    kind: "text",
    text: body,
    turnId,
    turnTerminal,
  });

  const step = (name: string, turnId: string, at = ++seq * 1_000, ok = true): Message =>
    ({ id: `t${++seq}`, at, role: "bot", kind: "activity", tool: { name, ok }, turnId });

  const ids = (items: ReturnType<typeof groupTranscript>) => items.map((item) => item.kind === "message" ? item.message.id : item.kind);

  it("#4437: every text of a settled turn stays its own bubble, in order; only the steps between two texts fold", () => {
    const user: Message = { id: "u1", at: 1_000, role: "user", kind: "text", text: "compare note-takers" };
    const ack = assistant("I'll check current pricing since this changes often.", "turn-1", false, 2_000);
    const search = step("WebSearch", "turn-1", 2_500);
    const read = step("WebFetch", "turn-1", 3_000);
    const helper = assistant("I'll spin up a research specialist for the details.", "turn-1", false, 3_500);
    const fetch = step("WebFetch", "turn-1", 4_000);
    const third = assistant("Two of them changed their prices this month.", "turn-1", false, 4_500);
    const final = assistant("Here are the three best.", "turn-1", true, 30_000);

    const items = groupTranscript([user, ack, search, read, helper, fetch, third, final]);
    expect(ids(items)).toEqual([user.id, ack.id, "run", helper.id, "run", third.id, final.id]);
    expect(items[2]).toMatchObject({ kind: "run", id: `run:${search.id}`, elapsedMs: 1_500, messages: [search, read], closed: true });
    expect(items[4]).toMatchObject({ kind: "run", id: `run:${fetch.id}`, messages: [fetch], closed: true });
  });

  it("#4437: a sentence the bot writes while its turn runs is a bubble at once, never folded under Working", () => {
    const user: Message = { id: "u-live", at: 1_000, role: "user", kind: "text", text: "check this morning's tickets" };
    const said = assistant("I am checking these 4 tickets in this morning's pass.", "turn-run", false, 2_000);
    expect(ids(groupTranscript([user, said]))).toEqual([user.id, said.id]);
    const read = step("Read", "turn-run", 3_000);
    const writing = running("Write");
    writing.turnId = "turn-run";
    const later = groupTranscript([user, said, read, writing]);
    expect(ids(later)).toEqual([user.id, said.id, "run"]);
    expect(later[2]).toMatchObject({ id: `run:${read.id}`, messages: [read, writing] });
    expect(later[2]).not.toHaveProperty("closed");
    // the next text arrives: it is a bubble after the work, the earlier one stays
    const next = assistant("Two of them are duplicates.", "turn-run", false, 9_000);
    expect(ids(groupTranscript([user, said, read, { ...writing, tool: { name: "Write", ok: true } }, next]))).toEqual([user.id, said.id, "run", next.id]);
  });

  it("#3581: a failed hand-off to a teammate stays visible, between the bot's texts, while it runs and after", () => {
    const note = assistant("Asking Bot B.", "turn-h", false, 2_000);
    const handoff = step("Sent to Bot B", "turn-h", 3_000, false);
    const after = assistant("Bot B did not answer, I will do it myself.", "turn-h", false, 4_000);
    expect(ids(groupTranscript([note, handoff, after]))).toEqual([note.id, handoff.id, after.id]);
    const final = assistant("Done.", "turn-h", true, 9_000);
    expect(ids(groupTranscript([note, handoff, after, final]))).toEqual([note.id, handoff.id, after.id, final.id]);
  });

  it("shows just the answer for a turn with nothing to say: its steps fold, no line of it is hidden", () => {
    const user: Message = { id: "u2", at: 1_000, role: "user", kind: "text", text: "what time is it in Tokyo?" };
    const lookup = step("Bash", "turn-2", 1_500);
    const final = assistant("It's 9:30 PM in Tokyo.", "turn-2", true, 5_000);
    const items = groupTranscript([user, lookup, final]);
    expect(items.map((item) => item.kind)).toEqual(["message", "run", "message"]);
    expect(items[1]).toMatchObject({ elapsedMs: 4_000 });
    expect(items.flatMap((item) => item.kind === "message" ? [item.message.text] : [])).toEqual([user.text, final.text]);
    expect(groupTranscript([user, final]).map((item) => item.kind)).toEqual(["message", "message"]);
  });

  it("leaves a failed step and other rows that are not work where they were", () => {
    const failed = step("Bash", "turn-3", 2_000, false);
    const ok = step("Read", "turn-3", 3_000);
    const final = assistant("Done.", "turn-3", true, 5_000);
    const items = groupTranscript([ok, failed, final]);
    expect(ids(items)).toEqual(["run", failed.id, final.id]);
  });

  it("#4437: a room keeps every text of a member's turn, its steps folded between them", () => {
    const first = assistant("I'm checking connected apps.", "turn-r", false, 2_000);
    const a = step("Read", "turn-r", 3_000);
    const b = step("Grep", "turn-r", 3_500);
    const final = assistant("You have three tasks.", "turn-r", true, 5_000);
    expect(groupActivityRuns([first, a, b, final]).map((item) => item.kind === "message" ? item.message.id : item.kind)).toEqual([first.id, "run", final.id]);
  });

  it("#4437: two texts of a turn that has no answer yet both stay", () => {
    const first = assistant("Checking.", "turn-live");
    const second = assistant("Still checking.", "turn-live");
    expect(ids(groupTranscript([first, second]))).toEqual([first.id, second.id]);
  });

  it("keeps a lone terminal message as the answer", () => {
    const only = assistant("I could not finish, but here is what I found.", "turn-short", true);
    expect(groupTranscript([only])).toEqual([{ kind: "message", message: only }]);
  });

  it("does not fold steps from a different turn", () => {
    const older = step("Read", "turn-old");
    const progress = step("Edit", "turn-new");
    const final = assistant("Done.", "turn-new", true);
    // each turn has its own row (#3581: a turn that ended without an answer folds too)
    expect(groupTranscript([older, progress, final]).map((item) => item.kind === "run" ? item.messages.map((m) => m.id) : item.kind)).toEqual([
      [older.id],
      [progress.id],
      "message",
    ]);
  });
});

describe("1Password waiting row (parité R10)", () => {
  it("is a notice in the reader's language", async () => {
    const { ONE_PASSWORD_WAITING } = await import("../../shared/credential-vault");
    const row = statusActivity({ id: "a", role: "bot", kind: "activity", at: 1, tool: { name: ONE_PASSWORD_WAITING, ok: true } } as Message);
    expect(row?.kind).toBe("notice");
    expect(row?.text).toContain("1Password");
  });
});

describe("this computer's control line (2026-10-28)", () => {
  it("is a notice the chat keeps, in the reader's language", async () => {
    const { HOST_CONTROL_NOTICE } = await import("../../shared/host-control");
    const message = { id: "h", role: "bot", kind: "activity", at: 1, tool: { name: HOST_CONTROL_NOTICE, ok: true } } as Message;
    expect(isHiddenStatusActivity(message)).toBe(false);
    expect(statusActivity(message)).toEqual({ kind: "notice", text: "The bot is now controlling this computer: its screen, mouse and keyboard. Stop it at any time with Stop." });
  });
});

describe("the connector switch line (review of #943)", () => {
  it("reads in the person's language, from the structured line", () => {
    const message: Message = { id: "cs", at: 1, role: "bot", kind: "activity", tool: { name: "notice: Switched to Claude for Gmail.", ok: true, connectorSwitch: { engine: "Claude", connector: "Gmail" } } };
    expect(statusActivity(message)).toEqual({ kind: "notice", text: "Switched to Claude for Gmail" });
  });
});

describe("a 1:1 goal's status row (#1372)", () => {
  it("is shown, and reads in the person's language from the structured line", () => {
    const message: Message = { id: "g", at: 1, role: "bot", kind: "activity", tool: { name: "Done: ship the notes (notes shipped)", ok: true, soloGoal: { status: "completed", goal: "ship the notes", detail: "notes shipped" } } };
    expect(isHiddenStatusActivity(message)).toBe(false);
    expect(statusActivity(message)).toEqual({ kind: "notice", text: "Goal done: ship the notes (notes shipped)" });
  });
});

describe("a usage-limit switch is transparent (2026-10-29)", () => {
  const limitRow = (name: string, limitFailover: NonNullable<Message["tool"]>["limitFailover"]): Message =>
    ({ id: `l${++seq}`, at: seq, role: "bot", kind: "activity", tool: { name, ok: true, limitFailover } });

  it("leaves a switch and a return out of the chat, stored ones too", () => {
    expect(isHiddenStatusActivity(limitRow("notice: Limit reached on Claude: continuing on Codex until it resets (around 2:05 PM).",
      { kind: "switched", from: "Claude", to: "Codex", resetsAt: 0 }))).toBe(true);
    expect(isHiddenStatusActivity(limitRow("recovery: Limit reached on Claude: continuing on Codex until it resets (around 2:05 PM).",
      { kind: "switched", from: "Claude", to: "Codex", resetsAt: 0 }))).toBe(true);
    expect(isHiddenStatusActivity(limitRow("recovery: Claude's limit has reset: back on Claude.", { kind: "back", engine: "Claude" }))).toBe(true);
  });

  it("keeps the wait when nothing else can answer", () => {
    expect(isHiddenStatusActivity(limitRow("recovery: Limit reached on Claude and no other engine is available: your message will be sent again when it resets (around 2:05 PM).",
      { kind: "waiting", from: "Claude", resetsAt: 0 }))).toBe(false);
  });

  it("keeps consecutive-limit exhaustion visible in the chat (#1942)", () => {
    expect(isHiddenStatusActivity(limitRow("error: Limits were reached on Claude, Codex: no other engine could answer.",
      { kind: "exhausted", tried: ["Claude", "Codex"], resetsAt: 0 }))).toBe(false);
  });
});

describe("#3296 the live environment wait row", () => {
  const since = new Date(2026, 10, 10, 14, 5, 0).getTime();
  const row = (sandboxWake: NonNullable<NonNullable<Message["tool"]>["sandboxWake"]>): Message =>
    ({ id: `w${++seq}`, at: since, role: "bot", kind: "activity", tool: { name: SANDBOX_WAKE_NOTICE, ok: true, sandboxWake } });

  it("says what the turn waits for, since when, and how long, then how it ended", () => {
    const capacity = row({ waitingFor: "capacity", since });
    capacity.tool!.name = CAPACITY_WAIT_NOTICE;
    expect(isHiddenStatusActivity(capacity)).toBe(false);
    expect(isStatusActivity(capacity)).toBe(true);
    expect(sandboxWakeLiveLine(capacity, true)?.waitingFor).toBe("capacity");
    expect(sandboxWakeLineText({ waitingFor: "capacity", since }, since + 9_000)).toContain("All turn slots are in use");
    const waiting = sandboxWakeLineText({ waitingFor: "cluster", since }, since + 125_000);
    expect(waiting).toContain("wake up");
    expect(waiting).toContain("2 m 05 s");
    expect(waiting).toMatch(/since \S*\d\d/);
    expect(sandboxWakeLineText({ waitingFor: "environment", since }, since + 9_000)).toContain("your server environment to start");
    expect(sandboxWakeLineText({ waitingFor: "cluster", since, endedAt: since + 61_000, outcome: "ready" }, since + 90_000)).toBe("The server environment was ready after 1 m 01 s.");
    expect(sandboxWakeLineText({ waitingFor: "cluster", since, endedAt: since + 61_000, outcome: "timeout" }, since)).toBe("The server environment did not start in time. Send the message again in a few minutes.");
  });

  it("keeps counting while its turn works, whatever came after it, until the server ends it", () => {
    const live = row({ waitingFor: "cluster", since });
    expect(sandboxWakeLiveLine(live, true)).toEqual({ waitingFor: "cluster", since });
    expect(sandboxWakeLiveLine(live, false)).toBeNull();
    expect(sandboxWakeLiveLine(row({ waitingFor: "cluster", since, endedAt: since + 1, outcome: "ready" }), true)).toBeNull();
    // the older counter stays for rows written before the live line
    expect(sandboxWakeElapsed(live, [live, text("later")], true, since + 5_000)).toBeNull();
    expect(statusActivity(row({ waitingFor: "environment", since, endedAt: since + 3_000, outcome: "ready" }))).toEqual({ kind: "notice", text: "The server environment was ready after 3 s." });
  });

  it("leaves an interrupted wait out of the chat (D-20261130-041)", () => {
    // the turn was stopped, ended, or the server restarted during the wait
    const open = row({ waitingFor: "cluster", since });
    expect(statusActivity(open)).toBeNull();
    expect(isStatusActivity(open)).toBe(true);
    const interrupted = row({ waitingFor: "cluster", since, endedAt: since + 40_000, outcome: "interrupted" });
    expect(statusActivity(interrupted)).toBeNull();
    expect(isHiddenStatusActivity(interrupted)).toBe(true);
  });
});

describe("one burst stays one group when Asked by receipts sit between its steps (#6647)", () => {
  const askedBy = (name: string, home = "home"): Message => {
    const row = tool(name ? `Asked by ${name}` : "Asked by");
    return {
      ...row,
      ...(name ? { from: { botId: name.toLowerCase(), name, color: "blue" } } : {}),
      threadRef: { botId: home, threadId: `${name.toLowerCase() || "ask"}-w`, title: "Request" },
      tool: { name: row.tool!.name, ok: true, handoffId: `h-${row.id}` },
    };
  };

  it("joins the steps of one burst and keeps each asker on the step its receipt follows", () => {
    const read = tool("Read");
    const wren = askedBy("Wren");
    const write = tool("Write");
    const wrenAgain = askedBy("Wren");
    const again = tool("Edit");
    const marlin = askedBy("Marlin");
    const items = groupActivityRuns([read, wren, write, wrenAgain, again, marlin]);
    expect(items.map((item) => item.kind)).toEqual(["run", "message", "message", "message"]);
    expect(items[0]).toMatchObject({
      kind: "run",
      messages: [read, write, again],
      askedBy: { [read.id]: "Wren", [write.id]: "Wren", [again.id]: "Marlin" },
    });
    expect(items.slice(1)).toEqual([
      { kind: "message", message: wren },
      { kind: "message", message: wrenAgain },
      { kind: "message", message: marlin },
    ]);
    const folded = collapseIncomingLines(items, {
      selfBotId: "home",
      lookup: [read, wren, write, wrenAgain, again, marlin],
      silent: () => false,
    });
    expect(folded.map((item) => item.kind)).toEqual(["run", "incomingLine"]);
    const line = folded[1]!;
    expect(line.kind === "incomingLine" && incomingTail(line.entries, incomingParties(line.entries).length)).toEqual({ count: 3 });
  });

  it("labels every following step when the receipt arrives before the burst", () => {
    const olive = askedBy("Olive");
    const first = { ...tool("Read"), turnId: "turn-same" };
    const second = { ...tool("Write"), turnId: "turn-same" };
    const items = groupTranscript([olive, first, second]);
    expect(items.map((item) => item.kind)).toEqual(["run", "message"]);
    expect(items[0]).toMatchObject({ kind: "run", askedBy: { [first.id]: "Olive", [second.id]: "Olive" } });
    expect(items[1]).toEqual({ kind: "message", message: olive });
  });

  it("labels only the step that already ran when one receipt sits between two steps", () => {
    const first = tool("Read");
    const olive = askedBy("Olive");
    const second = tool("Write");
    const items = groupActivityRuns([first, olive, second]);
    expect(items[0]).toMatchObject({ kind: "run", messages: [first, second], askedBy: { [first.id]: "Olive" } });
    expect(items[0]!.kind === "run" && items[0].askedBy).not.toHaveProperty(second.id);
  });

  it("does not carry an asker into the next turn", () => {
    const older = { ...tool("Read"), turnId: "turn-old" };
    const wren = askedBy("Wren");
    const newer = { ...tool("Write"), turnId: "turn-new" };
    const items = groupTranscript([older, wren, newer]);
    expect(items.map((item) => item.kind === "run" ? item.messages.map((message) => message.id) : item.kind)).toEqual([[older.id], "message", [newer.id]]);
    expect(items[0]).toMatchObject({ askedBy: { [older.id]: "Wren" } });
    expect(items[1]).toEqual({ kind: "message", message: wren });
    expect(items[2]).not.toHaveProperty("askedBy");
  });

  it("keeps room speakers apart when a receipt sits between them", () => {
    const roomTool = (name: string, botId: string): Message => ({ ...tool(name), from: { botId, name: botId, color: "blue" } });
    const alice = [roomTool("Read", "alice"), roomTool("Edit", "alice")];
    const bob = [roomTool("Write", "bob"), roomTool("Bash", "bob")];
    const wren = askedBy("Wren");
    const items = groupActivityRuns([...alice, wren, ...bob]);
    expect(items.map((item) => item.kind)).toEqual(["run", "message", "run"]);
    expect(items[0]).toMatchObject({ messages: alice, askedBy: { [alice[0]!.id]: "Wren", [alice[1]!.id]: "Wren" } });
    expect(items[2]).toMatchObject({ messages: bob });
    expect(items[2]).not.toHaveProperty("askedBy");
  });

  it("still splits the burst on an outgoing send receipt", () => {
    const sent: Message = {
      ...tool("Sent to Olive"),
      threadRef: { botId: "olive", threadId: "olive-w", title: "Request" },
      tool: { name: "Sent to Olive", ok: true, handoffId: "h-out" },
    };
    const items = groupActivityRuns([tool("Read"), tool("Edit"), sent, tool("Write"), tool("Bash")]);
    expect(items.map((item) => item.kind)).toEqual(["run", "message", "run"]);
    expect(items[1]).toEqual({ kind: "message", message: sent });
  });

  it("reads the asker from the receipt name when the sender has none", () => {
    const stamped = askedBy("");
    stamped.tool = { name: "Asked by Nia", ok: true, handoffId: stamped.tool!.handoffId! };
    const read = tool("Read");
    const write = tool("Write");
    const items = groupActivityRuns([stamped, read, write]);
    expect(items[0]).toMatchObject({ kind: "run", askedBy: { [read.id]: "Nia", [write.id]: "Nia" } });
  });
});

describe("files from one reply", () => {
  const fileLine = (name: string, extra: Partial<Message> = {}): Message => ({
    id: `f${++seq}`,
    at: seq,
    role: "bot",
    kind: "text",
    text: "",
    turnId: "turn-files",
    attachments: [{ kind: "file", path: `/files/${name}`, name, mime: "application/octet-stream" }],
    ...extra,
  });

  it("keeps one card when a progress sentence sits between two files of the same reply", () => {
    const speaker = { botId: "reviewer", name: "Reviewer", color: "violet" as const };
    const first = fileLine("map.pdf", { from: speaker });
    const progress = text("Saving the map and the notes.");
    progress.turnId = "turn-files";
    progress.from = speaker;
    const second = fileLine("notes.pdf", { from: speaker });
    const items = groupTranscript([first, progress, second]);
    expect(items.map((item) => item.kind)).toEqual(["message", "files"]);
    expect(items[0]).toEqual({ kind: "message", message: progress });
    const card = items[1];
    expect(card && card.kind === "files" && card.messages).toEqual([first, second]);
    const closing = text("Both files are in.");
    closing.turnId = "turn-files";
    closing.from = speaker;
    const trailed = groupTranscript([first, second, closing]);
    expect(trailed.map((item) => item.kind)).toEqual(["files", "message"]);
    expect(trailed[1]).toEqual({ kind: "message", message: closing });
  });

  it("does not infer a shared turn from two missing turn ids", () => {
    const lines = ["first.pdf", "second.pdf"].map((name) => fileLine(name, { turnId: undefined }));
    expect(groupTranscript(lines).map((item) => item.kind)).toEqual(["message", "message"]);
  });

  it("lands separate file messages of one reply in one gallery card", () => {
    const first = fileLine("map.png");
    const second = fileLine("notes.pdf");
    const third = fileLine("plan.txt");
    const items = groupTranscript([text("Here are the files."), first, second, third]);
    const card = items.find((item) => item.kind === "files");
    expect(card && card.kind === "files" && card.messages.map((message) => message.id)).toEqual([first.id, second.id, third.id]);
    expect(groupActivityRuns([first, second, third]).map((item) => item.kind)).toEqual(["message", "message", "message"]);
  });

  it("keeps a single file, a caption, another turn, another day, audio, and a user's files apart", () => {
    const only = fileLine("only.pdf");
    expect(groupTranscript([only])).toEqual([{ kind: "message", message: only }]);
    const caption = { ...fileLine("shot.png"), text: "The shot." };
    expect(groupTranscript([caption, fileLine("other.pdf")]).every((item) => item.kind === "message")).toBe(true);
    const otherTurn = fileLine("later.pdf", { turnId: "turn-other" });
    expect(groupTranscript([fileLine("now.pdf"), otherTurn]).every((item) => item.kind === "message")).toBe(true);
    const nextDay = fileLine("tomorrow.pdf", { at: seq + 86_400_000 });
    expect(groupTranscript([fileLine("today.pdf"), nextDay]).every((item) => item.kind === "message")).toBe(true);
    const audio = fileLine("voice.mp3", { attachments: [{ kind: "audio", path: "/files/voice.mp3", mime: "audio/mpeg" }] });
    expect(groupTranscript([fileLine("sheet.csv"), audio]).every((item) => item.kind === "message")).toBe(true);
    const person: Message = { id: `u${++seq}`, at: seq, role: "user", kind: "text", text: "", attachments: [{ kind: "file", path: "/files/mine.pdf", name: "mine.pdf", mime: "application/pdf" }] };
    expect(groupTranscript([person, fileLine("theirs.pdf")]).every((item) => item.kind === "message")).toBe(true);
  });

  it("lets a reaction lead the next card and leaves a delivery that is not ready on its own", () => {
    const plain = [fileLine("a.pdf"), fileLine("b.pdf")];
    const reacted = fileLine("c.pdf", { reactions: [{ emoji: "📌", actors: [{ id: "ada", kind: "person", name: "Ada" }], at: 1 }] });
    const after = fileLine("d.pdf");
    const items = groupTranscript([...plain, reacted, after]);
    expect(items.map((item) => item.kind)).toEqual(["files", "files"]);
    expect(items[0]).toMatchObject({ messages: plain });
    expect(items[1]).toMatchObject({ messages: [reacted, after] });
    const pending = fileLine("wait.pdf", { attachmentDelivery: { name: "wait.pdf", status: "copying" } });
    expect(groupTranscript([fileLine("ready.pdf"), pending]).every((item) => item.kind === "message")).toBe(true);
  });
});

