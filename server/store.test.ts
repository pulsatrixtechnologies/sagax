import { refreshSeedGreeting } from "./bots/refresh-seed-greeting.ts";
import { savedRoster } from "./testing/saved-roster.ts";
// The persisted roster survives a restart except for busy state.
import { REGISTRY_DB } from "./bots/bot-registry.ts";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { flushOwnedFiles, flushOwnedFilesSync } from "./atomic.ts";
import { soulFile, soulHash } from "./bots/bot-folder.ts";
import { flushProfileHistory, readHistory, recordProfileChange } from "./profiles/profile-versions.ts";
import { DATA_DIR } from "./config.ts";
import {
  beginMemoryTurn,
  endMemoryTurn,
  flushMemoryJournal,
  journalFile,
  journalMemoryWrite,
  resetMemoryJournalState,
} from "./memory/memory-journal.ts";
import type { ModelSelection } from "./contracts.ts";
import * as mdb from "./messages/message-db.ts";
import { peerAllowKey } from "./peers/peer-approval-key.ts";
import { canAccessTeam, peerStatus, peerStatusWords, teammateAvailabilityPrompt } from "./peers/peer-roster.ts";
import { Store, toWireTask, type BotRecord } from "./store.ts";
import type { TeamSetupRequest } from "../shared/team-setup.ts";
import { SECTION_CONTEXTS_FILE, readSectionContext, writeSectionContext } from "./rooms/section-context.ts";
import { TeamComputers } from "./computer/team-computers.ts";
import { allowsTool } from "../shared/tool-scope.ts";

const selection = (): ModelSelection => ({ instanceId: "claude", model: "claude-sonnet-5" });

describe("Store", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it("does not count a routine execution thread toward bot-wide busy", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Dispatch" }, { seedMessages: false });
    const main = bot.tasks![0]!;
    store.setTaskActivity(bot.id, main.threadId, "idle");
    const routine = store.createTask(bot.id, "Routine run", false);
    expect(routine).toBeTruthy();
    store.patchTask(bot.id, routine!.threadId, { routineRunId: "run-1" });
    store.setTaskActivity(bot.id, routine!.threadId, "working");
    expect(store.activityOf(bot.id, () => true)).toEqual({ activity: "idle", busy: false });
  });

  it("a setup failure on one thread does not mark a reachable bot as needing setup (#5015)", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Ops" }, { seedMessages: false });
    const main = bot.tasks![0]!;
    store.setTaskActivity(bot.id, main.threadId, "dead");
    // Every conversation failed to start, and nothing has run: needs setup.
    expect(store.activityOf(bot.id, () => true)).toEqual({ activity: "dead", busy: false });

    const later = store.createTask(bot.id, "Delegated write", false)!;
    store.setTaskActivity(bot.id, later.threadId, "working");
    expect(store.activityOf(bot.id, () => true)).toEqual({ activity: "working", busy: true });
    store.setTaskActivity(bot.id, later.threadId, "idle");
    // Idle and reachable. The stuck setup failure must not come back.
    expect(store.activityOf(bot.id, () => true)).toEqual({ activity: "idle", busy: false });

    const routine = store.createTask(bot.id, "Webhook run", false)!;
    store.patchTask(bot.id, routine.threadId, { routineRunId: "run-1" });
    store.setTaskActivity(bot.id, main.threadId, "dead");
    store.setTaskActivity(bot.id, later.threadId, "dead");
    store.setTaskActivity(bot.id, routine.threadId, "working");
    // A running routine means the bot can take work, and it does not count as busy.
    expect(store.activityOf(bot.id, () => true)).toEqual({ activity: "idle", busy: false });
    store.setTaskActivity(bot.id, routine.threadId, "idle");
    expect(store.activityOf(bot.id, () => true)).toEqual({ activity: "idle", busy: false });

    // A routine that failed to start stays on that routine.
    store.setTaskActivity(bot.id, main.threadId, "idle");
    store.setTaskActivity(bot.id, routine.threadId, "dead");
    expect(store.activityOf(bot.id, () => true)).toEqual({ activity: "idle", busy: false });

    const folded = store.bot(bot.id)!;
    const status = peerStatus(folded.activity, folded.busy);
    expect(peerStatusWords(status)).toBe("available");
    const line = teammateAvailabilityPrompt([{ id: bot.id, name: bot.name, activity: folded.activity, busy: folded.busy }]);
    expect(line).toBe(" Team availability: every teammate is available.");
    expect(line).not.toContain("needs setup");
  });

  it("keeps a settled question visible without occupying its thread, and scopes attention between people (#1984)", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Wren" }, { seedMessages: false });
    store.setTaskActivity(bot.id, bot.threadId, "waiting-on-you");
    expect(store.activityOf(bot.id, () => true)).toEqual({ activity: "waiting-on-you", busy: true });
    store.setTaskActivity(bot.id, bot.threadId, "waiting-on-you", { settledQuestion: true });
    expect(store.taskByThread(bot.id, bot.threadId)).toMatchObject({ activity: "waiting-on-you", busy: false });
    expect(store.activityOf(bot.id, () => true)).toEqual({ activity: "waiting-on-you", busy: false });
    expect(store.activityOf(bot.id, () => false)).toEqual({ activity: "idle", busy: false });
    const other = store.createTask(bot.id, "Other work", false)!;
    store.setTaskActivity(bot.id, other.threadId, "working");
    expect(store.activityOf(bot.id, () => true)).toEqual({ activity: "waiting-on-you", busy: true });
    store.setTaskActivity(bot.id, bot.threadId, "idle");
    expect(store.activityOf(bot.id, () => true)).toEqual({ activity: "working", busy: true });
  });

  it("runs a routine's threads at the bot's current approval level (#1169)", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Dispatch" }, { seedMessages: false });
    store.patchBot(bot.id, { approvalMode: "ask", autoApprove: false });
    const run = store.createTask(bot.id, "Routine run", false)!;
    store.patchTask(bot.id, run.threadId, { routineRunId: "run-1" });
    const results = store.createTask(bot.id, "Report · Results", false)!;
    store.patchTask(bot.id, results.threadId, { routineResults: true });
    // set after the threads exist: nothing was copied when they were made
    store.patchBot(bot.id, { approvalMode: "full", autoApprove: false });
    expect(store.projectBotForTask(bot.id, run.threadId)?.approvalMode).toBe("full");
    expect(store.projectBotForTask(bot.id, results.threadId)?.approvalMode).toBe("full");
    store.patchBot(bot.id, { approvalMode: "auto", autoApprove: true });
    const reloaded = new Store(selection);
    expect(reloaded.projectBotForTask(bot.id, run.threadId)?.approvalMode).toBe("auto");
    expect(reloaded.projectBotForTask(bot.id, results.threadId)?.approvalMode).toBe("auto");
  });

  it("retains tool selection across restarts and distinguishes clearing from no tools", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Scoped drafter" });
    store.patchBot(bot.id, { toolScope: { allow: [], deny: ["native:bash", "native:bash"] } } as never);
    expect(new Store(selection).bot(bot.id)).toMatchObject({ toolScope: { allow: [], deny: ["native:bash"] } });
    expect(() => store.patchBot(bot.id, { toolScope: { allow: null } } as never)).toThrow(/tool selection/i);
    store.patchBot(bot.id, { toolScope: undefined } as never);
    expect(new Store(selection).bot(bot.id)).not.toHaveProperty("toolScope");
  });

  it("narrows one conversation's tools on top of its bot's, across a restart, and never widens", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Helper host" }, { seedMessages: false });
    store.patchBot(bot.id, { toolScope: { allow: ["native:read", "mcp:host:*"] } } as never);
    const helper = store.createTask(bot.id, "Helper", false)!;
    const scope = { allow: ["mcp:host:tickets_query", "native:bash"] };
    expect(store.narrowTaskTools(bot.id, helper.threadId, scope)).toBe(true);
    for (const s of [store, new Store(selection)]) {
      const projected = s.projectBotForTask(bot.id, helper.threadId)!;
      expect(allowsTool(projected.toolScope, { kind: "mcp", server: "host", name: "tickets_query" })).toBe(true);
      // the bot never allowed it, the conversation cannot bring it
      expect(allowsTool(projected.toolScope, { kind: "native", name: "bash" })).toBe(false);
      // the bot allows it, the conversation left it out
      expect(allowsTool(projected.toolScope, { kind: "mcp", server: "host", name: "tickets_write" })).toBe(false);
      expect(allowsTool(projected.toolScope, { kind: "native", name: "read" })).toBe(false);
      // the bot's other conversations keep the bot's own selection
      expect(allowsTool(s.projectBotForTask(bot.id, bot.threadId)!.toolScope, { kind: "native", name: "read" })).toBe(true);
    }
    // a second narrowing narrows again, never widens
    store.narrowTaskTools(bot.id, helper.threadId, { allow: ["mcp:host:tickets_write"] });
    expect(allowsTool(store.projectBotForTask(bot.id, helper.threadId)!.toolScope, { kind: "mcp", server: "host", name: "tickets_write" })).toBe(false);
    // clients never see it; no such conversation: false
    expect(toWireTask(store.taskByThread(bot.id, helper.threadId)!, selection())).not.toHaveProperty("toolScope");
    expect(store.narrowTaskTools(bot.id, "no-such-thread", scope)).toBe(false);
  });

  it.each([undefined, { allow: ["native:read"] }, { deny: ["native:bash"] }])("does not activate a wider tool selection when saving %j fails", (toolScope) => {
    const store = new Store(selection);
    const bot = store.createBot();
    store.patchBot(bot.id, { toolScope: { allow: [] }, browser: true });
    const save = vi.spyOn(store as unknown as { saveBots(): void }, "saveBots")
      .mockImplementationOnce(() => { throw new Error("disk full"); });
    expect(() => store.patchBot(bot.id, { toolScope, browser: false })).toThrow("disk full");
    expect(store.bot(bot.id)).toBe(bot);
    expect(bot.toolScope).toEqual({ allow: [] });
    expect(allowsTool(bot.toolScope, { kind: "native", name: "read" })).toBe(false);
    // A failed widening must not undo a runtime revocation in the same edit.
    expect(bot.browser).toBe(false);
    expect(new Store(selection).bot(bot.id)?.toolScope).toEqual({ allow: [] });
    save.mockRestore();
    store.patchBot(bot.id, { toolScope });
    expect(allowsTool(bot.toolScope, { kind: "native", name: "read" })).toBe(true);
    expect(new Store(selection).bot(bot.id)?.toolScope).toEqual(toolScope);
  });

  it("keeps tool revocations effective in memory when persistence fails", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const save = vi.spyOn(store as unknown as { saveBots(): void }, "saveBots")
      .mockImplementationOnce(() => { throw new Error("disk full"); });
    expect(() => store.patchBot(bot.id, { toolScope: { allow: [] } })).toThrow("disk full");
    expect(allowsTool(bot.toolScope, { kind: "native", name: "read" })).toBe(false);
    save.mockRestore();
  });

  it("does not publish a new restricted bot when its first save fails", () => {
    const store = new Store(selection);
    const save = vi.spyOn(store as unknown as { saveBots(): void }, "saveBots")
      .mockImplementationOnce(() => { throw new Error("disk full"); });
    expect(() => store.createBot({ name: "Failed restricted creation", toolScope: { allow: [] } })).toThrow("disk full");
    expect(store.bots).toEqual([]);
    save.mockRestore();
    expect(new Store(selection).bots).toEqual([]);
  });

  it("rejects malformed tool selection before creating a bot", () => {
    const store = new Store(selection);
    expect(() => store.createBot({ toolScope: { allow: "all" } } as never)).toThrow(/tool selection/i);
    expect(store.bots).toEqual([]);
    expect(new Store(selection).bots).toEqual([]);
  });

  it("retains corrupt persisted tool selection as denied access instead of inheriting all tools", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Corrupt selection fixture" });
    flushOwnedFilesSync();
    const bots = JSON.parse(savedRoster(DATA_DIR));
    bots[0].toolScope = { allow: "all" };
    writeFileSync(join(DATA_DIR, "bots.json"), JSON.stringify(bots));
    const restored = new Store(selection).bot(bot.id)!;
    expect(restored).toHaveProperty("toolScope", { allow: "all" });
    expect(allowsTool((restored as unknown as { toolScope: unknown }).toolScope, { kind: "native", name: "read" })).toBe(false);
  });

  // ticket 264: a deleted bot stayed in its rooms for good — counted on the
  // Save button, refused by the roster check on every save, and still the
  // room's lead.
  it("takes a deleted bot out of every room it was in and passes its lead role on", () => {
    const store = new Store(selection);
    const [ada, ben, cleo] = [store.createBot({}), store.createBot({}), store.createBot({})];
    const room = store.createGroup("Launch team", [ada.id, ben.id, cleo.id], false);
    store.patchGroup(room.id, { defaultResponder: { kind: "member", botId: ben.id }, busyBotId: ben.id });
    const pair = store.createGroup("Ada & Ben", [ada.id, ben.id], true);
    const changes: unknown[] = [];
    store.onChange((change) => changes.push(change));

    expect(store.deleteBot(ben.id)).toBe(true);
    expect(store.group(room.id)).toMatchObject({ memberIds: [ada.id, cleo.id], defaultResponder: { kind: "member", botId: ada.id } });
    expect(store.group(room.id)?.turnStartedAt).toBeUndefined();
    expect(store.group(pair.id)?.memberIds).toEqual([ada.id, ben.id]);
    expect(changes).toContainEqual({ type: "group", groupId: room.id });
    expect(new Store(selection).group(room.id)?.memberIds).toEqual([ada.id, cleo.id]);
  });

  it("finishes bot erasure if the room registry cannot persist, then repairs it on restart", () => {
    const store = new Store(selection);
    const [ada, ben] = [store.createBot({}), store.createBot({})];
    const room = store.createGroup("Launch team", [ada.id, ben.id], false);
    const internals = store as unknown as { saveGroups: () => void };
    vi.spyOn(internals, "saveGroups").mockImplementationOnce(() => { throw new Error("fixture write failure"); });

    expect(store.deleteBot(ben.id)).toBe(true);
    expect(store.bot(ben.id)).toBeNull();
    expect(store.messagesFor(ben.threadId)).toEqual([]);
    expect(existsSync(soulFile(ben.id))).toBe(false);
    flushOwnedFilesSync();
    expect(JSON.parse(readFileSync(join(DATA_DIR, "groups.json"), "utf8"))[0].memberIds).toContain(ben.id);
    expect(new Store(selection).group(room.id)?.memberIds).toEqual([ada.id]);
  });

  it("repairs rooms that still list a deleted bot when it starts", () => {
    const store = new Store(selection);
    const [ada, cleo] = [store.createBot({}), store.createBot({})];
    const room = store.createGroup("Launch team", [ada.id, cleo.id], false);
    const groupsFile = join(DATA_DIR, "groups.json");
    flushOwnedFilesSync();
    const saved = JSON.parse(readFileSync(groupsFile, "utf8"));
    const ghost = "8a2acb50-6276-4ce2-926a-9e112b848acc";
    Object.assign(saved.find((g: { id: string }) => g.id === room.id), {
      memberIds: [ghost, ada.id, cleo.id],
      defaultResponder: { kind: "member", botId: ghost },
    });
    writeFileSync(groupsFile, JSON.stringify(saved));

    const restarted = new Store(selection);
    expect(restarted.group(room.id)).toMatchObject({ memberIds: [ada.id, cleo.id], defaultResponder: { kind: "member", botId: ada.id } });
    flushOwnedFilesSync();
    const persisted = JSON.parse(readFileSync(groupsFile, "utf8")).find((g: { id: string }) => g.id === room.id);
    expect(persisted.memberIds).toEqual([ada.id, cleo.id]);
  });

  it("never empties rooms when the bot list cannot be read", () => {
    const store = new Store(selection);
    const [ada, cleo] = [store.createBot({}), store.createBot({})];
    const room = store.createGroup("Launch team", [ada.id, cleo.id], false);
    const groupsFile = join(DATA_DIR, "groups.json");
    flushOwnedFilesSync();
    const before = readFileSync(groupsFile, "utf8");
    writeFileSync(join(DATA_DIR, "bots.json"), "{ not json");

    expect(new Store(selection).group(room.id)?.memberIds).toEqual([ada.id, cleo.id]);
    expect(JSON.parse(readFileSync(groupsFile, "utf8")).find((g: { id: string }) => g.id === room.id).memberIds)
      .toEqual(JSON.parse(before).find((g: { id: string }) => g.id === room.id).memberIds);
  });

  it("renames populated teams without changing members, conversations, grants or computer identity", () => {
    const store = new Store(selection);
    const chief = store.createBot({ section: "Delivery" });
    store.setPrimaryBot(chief.id);
    const archived = store.createBot({ section: "Delivery" });
    store.patchBot(archived.id, { hidden: true });
    const manager = store.createBot({ section: "Office", ownerUserId: "ada" });
    store.setPrimaryBot(manager.id);
    store.patchBot(manager.id, { managedSections: ["Delivery", " Delivery ", "Other"] });
    expect(canAccessTeam(manager, "Delivery")).toBe(true);
    const room = store.createGroup("Room", [chief.id], false, "Delivery");
    const message = store.appendMessage(chief.threadId, { role: "user", kind: "text", text: "Keep this conversation" });
    writeSectionContext("Delivery", "Shared team instructions");
    const computers = new TeamComputers(join(DATA_DIR, "team-computers.json"), "5c57ceec-f5aa-4d79-a9c7-0e1f93875e70");
    const computer = computers.create("Shared desktop");
    computers.assign(computer.id, "Delivery");
    expect(store.renameSection("Delivery", "Launch", computers)).toBeUndefined();
    expect(store.bot(chief.id)).toBe(chief);
    expect(chief).toMatchObject({ section: "Launch", chiefOfStaff: true });
    expect(archived).toMatchObject({ section: "Launch", hidden: true });
    expect(manager.managedSections).toEqual(["Launch", "Other"]);
    expect(canAccessTeam(manager, "Launch")).toBe(true);
    expect(room.section).toBe("Launch");
    expect(readSectionContext("Launch")?.text).toBe("Shared team instructions");
    expect(readSectionContext("Delivery")).toBeNull();
    expect(computers.forSection("Launch")?.id).toBe(computer.id);
    const restored = new Store(selection);
    expect(restored.bot(chief.id)?.section).toBe("Launch");
    expect(canAccessTeam(restored.bot(manager.id)!, "Launch")).toBe(true);
    expect(restored.group(room.id)?.section).toBe("Launch");
    expect(restored.messagesFor(chief.threadId)).toContainEqual(message);
    expect(restored.sections).not.toContain("Delivery");
    store.setBotsSection([], "Delivery");
    expect(canAccessTeam(manager, "Delivery")).toBe(false);
  });

  it("rejects rename conflicts and active work without changing teams", () => {
    const store = new Store(selection);
    const bot = store.createBot({ section: "Delivery" });
    store.setBotsSection([], "Existing");
    expect(store.renameSection("Delivery", "Existing")).toContain("already exists");
    expect(store.renameSection("Delivery", "bad\nname")).toContain("control characters");
    bot.busy = true;
    expect(store.renameSection("Delivery", "Launch")).toContain("active work");
    expect(bot.section).toBe("Delivery");
    expect(store.sections).not.toContain("Launch");
  });

  it("restores membership files when a rename cannot save the group registry", () => {
    const store = new Store(selection);
    const bot = store.createBot({ section: "Delivery" });
    const room = store.createGroup("Room", [bot.id], false, "Delivery");
    store.patchBot(bot.id, { title: "General assistant" });
    flushOwnedFilesSync();
    const disk = () => [savedRoster(DATA_DIR), ...["groups.json", "section-contexts.json"].map(name => readFileSync(join(DATA_DIR, name), "utf8"))];
    const before = disk();
    const internals = store as unknown as { saveGroups: (...args: unknown[]) => void };
    vi.spyOn(internals, "saveGroups").mockImplementationOnce(() => { throw new Error("disk unavailable"); });
    expect(() => store.renameSection("Delivery", "Launch")).toThrow("disk unavailable");
    expect(disk()).toEqual(before);
    expect(bot.section).toBe("Delivery");
    expect(room.section).toBe("Delivery");
  });

  it("deletes a populated team while preserving bots, archived members and room history across restart", () => {
    const store = new Store(selection);
    const bot = store.createBot({ section: "Studio" });
    const archived = store.createBot({ section: "Studio" });
    store.patchBot(archived.id, { hidden: true });
    const chief = store.createBot({ section: "Office" });
    store.setPrimaryBot(chief.id);
    store.patchBot(chief.id, { managedSections: ["Studio", "Other"] });
    const room = store.createGroup("Discussion", [bot.id], false, "Studio");
    store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "Keep private history" });
    store.appendMessage(room.threadId, { role: "user", kind: "text", text: "Keep shared history" });
    writeSectionContext("Studio", "Old brief");
    writeSectionContext("", "General brief");
    const before = [store.messagesFor(bot.threadId), store.messagesFor(room.threadId)];
    expect(store.deleteSection("Studio")).toBeUndefined();
    const restored = new Store(selection);
    expect(restored.sections).not.toContain("Studio");
    expect(restored.bot(bot.id)).toMatchObject({ threadId: bot.threadId, modelSelection: bot.modelSelection });
    expect(restored.bot(bot.id)?.section).toBeUndefined();
    expect(restored.bot(archived.id)?.hidden).toBe(true);
    expect(restored.bot(archived.id)?.section).toBeUndefined();
    expect(restored.group(room.id)).toMatchObject({ memberIds: [bot.id], threadId: room.threadId });
    expect(restored.group(room.id)?.section).toBeUndefined();
    expect([restored.messagesFor(bot.threadId), restored.messagesFor(room.threadId)]).toEqual(before);
    expect(restored.bot(chief.id)?.managedSections).toEqual(["Other"]);
    expect(readSectionContext("Studio")).toBeNull();
    expect(readSectionContext("")?.text).toBe("General brief");
    restored.createBot({ section: "Studio" });
    expect(restored.bot(chief.id)?.managedSections).toEqual(["Other"]);
  });

  it("refuses active work and keeps a Primary Bot when its team is deleted", () => {
    const store = new Store(selection);
    const chief = store.createBot({ section: "Studio" });
    store.setPrimaryBot(chief.id);
    store.patchBot(chief.id, { busy: true });
    expect(store.deleteSection("Studio")).toMatch(/Stop/);
    store.patchBot(chief.id, { busy: false });
    // Another person's Primary Bot in General is no conflict any more.
    const general = store.createBot({ ownerUserId: "ada" });
    store.setPrimaryBot(general.id);
    expect(store.deleteSection("missing")).toBe("No such team");
    expect(store.deleteSection("")).toBe("No such team");
    expect(store.deleteSection("Studio")).toBeUndefined();
    expect(store.bot(chief.id)).toMatchObject({ chiefOfStaff: true, section: undefined });
    expect(store.bot(general.id)?.chiefOfStaff).toBe(true);
  });

  it("restores persisted membership if deleting the team cannot finish", () => {
    const store = new Store(selection);
    const bot = store.createBot({ section: "Studio" });
    const room = store.createGroup("Discussion", [bot.id], false, "Studio");
    const write = vi.spyOn(store as any, "saveGroups").mockImplementationOnce(() => { throw new Error("disk unavailable"); });
    expect(() => store.deleteSection("Studio")).toThrow("disk unavailable");
    write.mockRestore();
    const restored = new Store(selection);
    expect(restored.bot(bot.id)?.section).toBe("Studio");
    expect(restored.group(room.id)?.section).toBe("Studio");
    expect(store.bot(bot.id)?.section).toBe("Studio");
    expect(restored.sections).toContain("Studio");
  });

  it("persists compaction records but keeps session bookkeeping off the wire", () => {
    const store = new Store(selection);
    const bot = store.createBot({}, { seedMessages: false });
    const user = store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "Original history" });
    const key = "sk-ant-" + "a".repeat(90);
    const record = store.appendMessage(bot.threadId, { role: "bot", kind: "compaction", compaction: {
      summary: `Historical data -5 != 5; ${key}`, firstKeptId: "", foldedThroughId: user.id, tokensBefore: 100, by: "person",
    } });
    const patch = { appliedCompactionId: record.id, contextFloor: 500, lastContextModel: "claude:fixture" };
    store.patchTask(bot.id, bot.threadId, patch);
    const reloaded = new Store(selection);
    expect(reloaded.taskByThread(bot.id, bot.threadId)).toMatchObject(patch);
    expect(reloaded.messagesFor(bot.threadId)).toHaveLength(2);
    expect(reloaded.messagesFor(bot.threadId)[1].compaction?.summary).toContain("-5 != 5");
    expect(JSON.stringify(reloaded.messagesFor(bot.threadId))).not.toContain(key);
    const wire = toWireTask(reloaded.taskByThread(bot.id, bot.threadId)!, selection());
    for (const field of Object.keys(patch)) expect(wire).not.toHaveProperty(field);
  });

  it("keeps a Live call row's record across a restart and scrubs a secret from its title", () => {
    const store = new Store(selection);
    const bot = store.createBot({}, { seedMessages: false });
    const key = "sk-ant-" + "c".repeat(90);
    const row = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "call",
      text: "Call with Ada · 1:42",
      call: { callId: "call-1", botId: bot.id, client: "ios", startedAt: 1_000, endedAt: 103_000, seconds: 102, endReason: "hung-up", title: `Deploy with ${key}` },
    });
    expect(row.call?.title).not.toContain(key);
    const reloaded = new Store(selection).messagesFor(bot.threadId).find((message) => message.id === row.id);
    expect(reloaded?.call).toMatchObject({ callId: "call-1", botId: bot.id, client: "ios", seconds: 102, endReason: "hung-up" });
    expect(JSON.stringify(reloaded)).not.toContain(key);
  });

  it("round-trips audio attachments with their metadata through persistence", () => {
    const store = new Store(selection);
    const bot = store.createBot({}, { seedMessages: false });
    const reply = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "text",
      text: "Voice note attached",
      attachments: [
        { kind: "image", path: "/attachments/shot.png", mime: "image/png" },
        { kind: "audio", path: "/attachments/note.mp3", mime: "audio/mpeg", durationMs: 4200 },
      ],
    });
    expect(reply.attachments?.[1]).toEqual({
      kind: "audio",
      path: "/attachments/note.mp3",
      mime: "audio/mpeg",
      durationMs: 4200,
    });
    const reloaded = new Store(selection);
    const stored = reloaded.messagesFor(bot.threadId).find((message) => message.id === reply.id);
    expect(stored?.attachments).toEqual(reply.attachments);
    const encoded = JSON.stringify(stored);
    expect(encoded).toContain('"kind":"audio"');
    expect(encoded).toContain('"durationMs":4200');
  });

  it("keeps surface pin provenance server-private and round-trips it through the registry", () => {
    const store = new Store(selection);
    const bot = store.createBot({}, { seedMessages: false });
    store.patchTask(bot.id, bot.threadId, { surface: "local", surfaceSource: "user" });
    const reloaded = new Store(selection);
    expect(reloaded.taskByThread(bot.id, bot.threadId)).toMatchObject({ surface: "local", surfaceSource: "user" });
    expect(toWireTask(reloaded.taskByThread(bot.id, bot.threadId)!, selection())).not.toHaveProperty("surfaceSource");
    const saved = JSON.parse(savedRoster(DATA_DIR)) as any[];
    expect(saved[0].tasks[0]).toMatchObject({ surface: "local", surfaceSource: "user" });
  });

  it("clears only auto surface pins that conflict with a Works on change", async () => {
    const store = new Store(selection);
    const bot = store.createBot({}, { seedMessages: false });
    const autoMismatch = store.createTask(bot.id, "Auto mismatch", false)!;
    const personMismatch = store.createTask(bot.id, "Person mismatch", false)!;
    const legacyMismatch = store.createTask(bot.id, "Legacy person mismatch", false)!;
    const autoMatch = store.createTask(bot.id, "Auto match", false)!;
    store.patchTask(bot.id, autoMismatch.threadId, { surface: "local", surfaceSource: "auto" });
    store.patchTask(bot.id, personMismatch.threadId, { surface: "local", surfaceSource: "user" });
    store.patchTask(bot.id, legacyMismatch.threadId, { surface: "local" });
    store.patchTask(bot.id, autoMatch.threadId, { surface: "vm", surfaceSource: "auto" });
    const changes = vi.fn();
    store.onChange(changes);
    expect(store.clearAutoSurfacePins(bot.id, "vm")).toBe(1);
    const cleared = store.taskByThread(bot.id, autoMismatch.threadId)!;
    expect(cleared.surface).toBeUndefined();
    expect(cleared.surfaceSource).toBeUndefined();
    expect(store.taskByThread(bot.id, personMismatch.threadId)).toMatchObject({ surface: "local", surfaceSource: "user" });
    expect(store.taskByThread(bot.id, legacyMismatch.threadId)).toMatchObject({ surface: "local" });
    expect(store.taskByThread(bot.id, autoMatch.threadId)).toMatchObject({ surface: "vm" });
    expect(changes).toHaveBeenCalledTimes(1);
    // A cleared pin leaves no residue in the durable record…
    await flushOwnedFiles();
    const saved = JSON.parse(savedRoster(DATA_DIR)) as any[];
    const savedCleared = saved[0].tasks.find((task: any) => task.threadId === autoMismatch.threadId);
    expect(savedCleared).not.toHaveProperty("surface");
    expect(savedCleared).not.toHaveProperty("surfaceSource");
    // …and a sweep with nothing conflicting is a no-op.
    expect(store.clearAutoSurfacePins(bot.id, "vm")).toBe(0);
    const reloaded = new Store(selection);
    expect(reloaded.taskByThread(bot.id, personMismatch.threadId)).toMatchObject({ surface: "local", surfaceSource: "user" });
    expect(reloaded.taskByThread(bot.id, legacyMismatch.threadId)).toMatchObject({ surface: "local" });
    expect(reloaded.taskByThread(bot.id, legacyMismatch.threadId)?.surfaceSource).toBeUndefined();
    expect(reloaded.taskByThread(bot.id, autoMatch.threadId)).toMatchObject({ surface: "vm" });
    expect(reloaded.taskByThread(bot.id, autoMismatch.threadId)!.surface).toBeUndefined();
  });

  // An organization server sweeps an Auto bot's auto pins at start (it
  // records none): Auto as the destination clears every one, never a person's.
  it("clears every auto surface pin, and only those, when the destination is Auto", () => {
    const store = new Store(selection);
    const bot = store.createBot({}, { seedMessages: false });
    const autoBrowser = store.createTask(bot.id, "Auto browser", false)!;
    const personBrowser = store.createTask(bot.id, "Person browser", false)!;
    store.patchTask(bot.id, autoBrowser.threadId, { surface: "browser", surfaceSource: "auto" });
    store.patchTask(bot.id, personBrowser.threadId, { surface: "browser", surfaceSource: "user" });
    expect(store.clearAutoSurfacePins(bot.id, undefined)).toBe(1);
    expect(store.taskByThread(bot.id, autoBrowser.threadId)?.surface).toBeUndefined();
    expect(store.taskByThread(bot.id, personBrowser.threadId)).toMatchObject({ surface: "browser", surfaceSource: "user" });
  });

  // Every turn re-saves the same resume cursor and the same context model;
  // OwnedFile skips a write whose text equals the last one written, without
  // reading the file back (#4151).
  it("leaves the registry alone when a save changes nothing, and writes the next real change", async () => {
    const store = new Store(selection);
    const bot = store.createBot({}, { seedMessages: false });
    store.setResumeCursor(bot.id, "claude", { sessionId: "s-1" }, bot.threadId);
    store.patchTask(bot.id, bot.threadId, { lastContextModel: "claude-sonnet-5" });
    await flushOwnedFiles();
    const db = new DatabaseSync(join(DATA_DIR, REGISTRY_DB));
    const version = () => db.prepare("PRAGMA data_version").get()?.data_version;
    const saved = version();
    const events: unknown[] = [];
    store.onChange((change) => events.push(change));

    // An unchanged resume cursor is dropped before any save or emit.
    store.setResumeCursor(bot.id, "claude", { sessionId: "s-1" }, bot.threadId);
    // An unchanged task field still emits, but OwnedFile skips the write.
    store.patchTask(bot.id, bot.threadId, { lastContextModel: "claude-sonnet-5" });
    await flushOwnedFiles();
    expect(version()).toBe(saved);
    expect(events).toEqual([{ type: "bot", botId: bot.id }]);

    store.setResumeCursor(bot.id, "claude", { sessionId: "s-2" }, bot.threadId);
    await flushOwnedFiles();
    expect(version()).not.toBe(saved);
    db.close();
    expect(new Store(selection).taskByThread(bot.id, bot.threadId)?.resumeCursors).toEqual({ claude: { sessionId: "s-2" } });
  });

  it("keeps a pending JSON restore separate from live registry edits", async () => {
    const file = join(DATA_DIR, "bots.json");
    const store = new Store(selection);
    const bot = store.createBot({ name: "Original" }, { seedMessages: false });
    store.setResumeCursor(bot.id, "claude", { sessionId: "s-1" }, bot.threadId);
    await flushOwnedFiles();
    const edited = JSON.parse(savedRoster(DATA_DIR));
    edited[0].name = "Edited on disk";
    writeFileSync(file, JSON.stringify(edited, null, 2));

    store.setResumeCursor(bot.id, "claude", { sessionId: "s-1" }, bot.threadId);
    expect(JSON.parse(readFileSync(file, "utf8"))[0].name).toBe("Edited on disk");
    store.setResumeCursor(bot.id, "claude", { sessionId: "s-2" }, bot.threadId);
    await flushOwnedFiles();
    expect(JSON.parse(savedRoster(DATA_DIR))[0].name).toBe("Original");
    expect(new Store(selection).bot(bot.id)?.name).toBe("Edited on disk");
  });

  it.skipIf(process.platform === "win32")("writes the bot and group registries owner-only and tightens loose ones on load", () => {
    const mode = (name: string) => statSync(join(DATA_DIR, name)).mode & 0o777;
    const store = new Store(selection);
    const bot = store.createBot({}, { seedMessages: false });
    store.createGroup("Team", [bot.id]);
    flushOwnedFilesSync();
    expect(mode(REGISTRY_DB)).toBe(0o600);
    expect(mode("groups.json")).toBe(0o600);
    // A registry left behind by an older release (or loosened by hand) is
    // tightened before anything else happens, not only on the next save.
    for (const name of [REGISTRY_DB, "groups.json"]) chmodSync(join(DATA_DIR, name), 0o644);
    const reloaded = new Store(selection);
    expect(mode(REGISTRY_DB)).toBe(0o600);
    expect(mode("groups.json")).toBe(0o600);
    expect(reloaded.bots.map((record) => record.id)).toContain(bot.id);
    // ...and a save after that keeps them owner-only.
    reloaded.createGroup("Second team", [bot.id]);
    reloaded.createBot({}, { seedMessages: false });
    expect(mode(REGISTRY_DB)).toBe(0o600);
    expect(mode("groups.json")).toBe(0o600);
  });

  it("commits receipt-backed transcript changes before publishing and replays without duplicates", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const threadId = bot.threadId;
    const before = structuredClone(store.messagesFor(threadId));
    const changes = vi.fn();
    store.onChange(changes);
    const database = new DatabaseSync(join(DATA_DIR, "messages.db"));
    const failReceipts = () => database.exec("CREATE TRIGGER reject_test_receipt BEFORE INSERT ON command_receipts BEGIN SELECT RAISE(ABORT, 'fixture receipt failure'); END");
    const allowReceipts = () => database.exec("DROP TRIGGER reject_test_receipt");
    const append = () => store.appendMessage(threadId, { role: "bot", kind: "text", text: "Recorded work" }, { kind: "test.append", key: threadId });
    try {
      failReceipts();
      expect(append).toThrow("fixture receipt failure");
      expect(store.messagesFor(threadId)).toEqual(before);
      expect(mdb.readThread(threadId, "/nonexistent").messages).toEqual(before);
      expect(changes).not.toHaveBeenCalled();
      allowReceipts();
      const message = append();
      expect(append()).toEqual(message);
      expect(store.messagesFor(threadId)).toHaveLength(before.length + 1);
      expect(changes).toHaveBeenCalledTimes(1);
      changes.mockClear();
      const patch = () => store.patchMessage(threadId, message.id, { text: "Updated evidence" }, { kind: "test.patch", key: message.id });
      failReceipts();
      expect(patch).toThrow("fixture receipt failure");
      expect(store.messagesFor(threadId).at(-1)?.text).toBe("Recorded work");
      expect(mdb.readThread(threadId, "/nonexistent").messages.at(-1)?.text).toBe("Recorded work");
      expect(changes).not.toHaveBeenCalled();
      allowReceipts();
      expect(patch()?.text).toBe("Updated evidence");
      expect(patch()?.text).toBe("Updated evidence");
      expect(changes).toHaveBeenCalledTimes(1);
    } finally { database.close(); }
  });

  it("commits a model switch once, keeping every permission level and rolling back failed writes", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    store.patchBot(bot.id, { approvalMode: "full", alwaysAllow: ["old-tool"] });
    const first = store.activeTask(bot.id)!;
    const sibling = store.createTask(bot.id)!;
    const picked = store.createTask(bot.id)!;
    const opus = { instanceId: "claude", model: "claude-opus-5" };
    store.switchTaskModel(bot.id, picked.threadId, opus, false);
    const next = { instanceId: "codex", model: "fixture-model" };
    const save = vi.spyOn(store as unknown as { saveBots(bots: BotRecord[]): void }, "saveBots");
    const { approvalMode, autoApprove, alwaysAllow } = store.projectBotForTask(bot.id, first.threadId)!;
    store.switchTaskModel(bot.id, first.threadId, next, false);
    expect(save).toHaveBeenCalledTimes(1);
    // A provider switch never touches the level or the approvals.
    expect(store.projectBotForTask(bot.id, first.threadId)).toMatchObject({ modelSelection: next, approvalMode, autoApprove, alwaysAllow });
    expect(bot).toMatchObject({ modelSelection: selection(), approvalMode: "full" });
    // #1207: a thread stores no copy of the level; it reads the bot's.
    expect(store.projectBotForTask(bot.id, sibling.threadId)).toMatchObject({ approvalMode: "full", alwaysAllow: ["old-tool"] });
    expect(sibling.modelSelection).toBeUndefined();
    delete sibling.approvalMode;
    delete sibling.autoApprove;
    delete sibling.alwaysAllow;
    save.mockImplementationOnce(() => { throw new Error("disk full"); });
    expect(() => store.switchTaskModel(bot.id, first.threadId, next, true)).toThrow("disk full");
    expect(bot).toMatchObject({ modelSelection: selection(), approvalMode: "full" });
    expect(sibling.modelSelection).toBeUndefined();
    store.switchTaskModel(bot.id, first.threadId, next, true);
    expect(bot).toMatchObject({ modelSelection: next, approvalMode: "full", alwaysAllow: ["old-tool"] });
    // Every thread follows this explicit bot-wide pick, including an old
    // thread-specific model. Permission levels and approvals stay.
    expect(first.modelSelection).toBeUndefined();
    expect(store.projectBotForTask(bot.id, sibling.threadId)).toMatchObject({ modelSelection: next, approvalMode: "full", alwaysAllow: ["old-tool"] });
    expect(picked.modelSelection).toBeUndefined();
    expect(store.projectBotForTask(bot.id, picked.threadId)).toMatchObject({ modelSelection: next, approvalMode: "full", alwaysAllow: ["old-tool"] });
    const reloaded = new Store(selection);
    expect(reloaded.bot(bot.id)).toMatchObject({ modelSelection: next, approvalMode: "full", alwaysAllow: ["old-tool"] });
    expect(reloaded.projectBotForTask(bot.id, sibling.threadId)).toMatchObject({ approvalMode: "full", alwaysAllow: ["old-tool"] });
    expect(reloaded.projectBotForTask(bot.id, picked.threadId)).toMatchObject({ modelSelection: next, approvalMode: "full" });
  });

  it("createBot seeds a greeting without promising engine-specific tools", () => {
    const store = new Store(selection);
    const bot = store.createBot();

    const messages = store.messagesFor(bot.threadId);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({
      role: "bot",
      kind: "text",
      text: `Hi, I'm ${bot.name}. What would you like me to do?`,
    });
    expect(messages[1]).toMatchObject({ role: "bot", kind: "options", card: { title: "What should we start with?" } });
    expect(bot.modelSelection).toEqual(selection());
  });

  it("seeds the operator's welcome once and keeps imported bots quiet", () => {
    const store = new Store(selection, undefined, undefined, () => "fr", false, {
      fr: { intro: ["Bienvenue!"], followup: "À toi." },
    });
    const bot = store.seedIfEmpty()!;
    expect(store.messagesTail(bot.threadId, 2).messages).toMatchObject([
      { role: "bot", kind: "text", text: "Bienvenue!", operatorWelcome: true },
      { role: "bot", kind: "options", card: { title: "Par quoi on commence?", subtitle: "À toi." } },
    ]);
    const imported = store.createBot({ name: "Juno" }, { seedMessages: false });
    expect(store.messagesFor(imported.threadId)).toEqual([]);
    expect(new Store(selection).messagesFor(bot.threadId)[0]).toMatchObject({ text: "Bienvenue!", operatorWelcome: true });
    refreshSeedGreeting(store, bot, "fr", {});
    expect(store.messagesFor(bot.threadId)[0]?.operatorWelcome).toBeUndefined();
    expect(store.messagesFor(bot.threadId)[1]?.card?.subtitle).toBe("Choisis. Ou écris ce que tu veux.");
    store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "Salut" });
    refreshSeedGreeting(store, bot, "en", { en: { intro: ["Hello"] } });
    expect(store.messagesFor(bot.threadId)[0]?.text).toContain("Bonjour");
  });

  it("greets in the language of the person who owns the new bot (#1075)", () => {
    const asked: Array<string | undefined> = [];
    const store = new Store(selection, undefined, undefined, (owner) => { asked.push(owner); return owner === "pr_fr" ? "fr" : "en"; });
    const french = store.createBot({ name: "Juno", ownerUserId: "pr_fr" });
    const english = store.createBot({ name: "Rocket", ownerUserId: "pr_en" });
    expect(store.messagesFor(french.threadId)[0]?.text).toBe("Bonjour, je suis Juno. Que puis-je faire pour toi ?");
    expect(store.messagesFor(english.threadId)[0]?.text).toBe("Hi, I'm Rocket. What would you like me to do?");
    expect(asked).toEqual(["pr_fr", "pr_en"]);
  });

  it("clears provider-owned voice ids as one durable mutation", () => {
    const store = new Store(selection);
    const first = store.createBot();
    const second = store.createBot();
    store.patchBot(first.id, { voice: "provider-a-1" });
    store.patchBot(second.id, { voice: "provider-a-2" });

    const save = vi.spyOn(store as unknown as { saveBots(bots: BotRecord[]): void }, "saveBots");
    save.mockImplementationOnce(() => { throw new Error("disk full"); });
    expect(() => store.clearVoiceSelections()).toThrow("disk full");
    expect(first.voice).toBe("provider-a-1");
    expect(second.voice).toBe("provider-a-2");

    expect(store.clearVoiceSelections().map((bot) => bot.id).sort()).toEqual([first.id, second.id].sort());
    expect(first.voice).toBeUndefined();
    expect(second.voice).toBeUndefined();
    const reloaded = new Store(selection);
    expect(reloaded.bot(first.id)?.voice).toBeUndefined();
    expect(reloaded.bot(second.id)?.voice).toBeUndefined();
  });

  it("restarts with legacy bot and group migrations despite an unreadable team registry, without permitting later team writes", () => {
    const original = new Store(selection);
    const bot = original.createBot({ name: "Legacy bot", section: "Research" });
    const group = original.createGroup("Legacy group", [bot.id], false, "Engineering");
    original.appendMessage(group.threadId, { role: "user", kind: "text", text: "Keep the group conversation" });
    const botMessages = original.messagesFor(bot.threadId);
    const groupMessages = original.messagesFor(group.threadId);
    flushOwnedFilesSync();
    const bots = JSON.parse(savedRoster(DATA_DIR));
    const groups = JSON.parse(readFileSync(join(DATA_DIR, "groups.json"), "utf8"));
    delete bots[0].tasks; delete bots[0].soulHash;
    delete groups[0].tasks; delete groups[0].defaultResponder;
    writeFileSync(join(DATA_DIR, "bots.json"), JSON.stringify(bots));
    writeFileSync(join(DATA_DIR, "groups.json"), JSON.stringify(groups));
    const malformed = '{"version":1,"contexts":';
    writeFileSync(SECTION_CONTEXTS_FILE, malformed);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const restored = new Store(selection);
      expect(restored.bot(bot.id)?.tasks?.[0].threadId).toBe(bot.threadId);
      expect(restored.group(group.id)?.tasks?.[0].threadId).toBe(group.threadId);
      expect(restored.group(group.id)?.defaultResponder).toEqual({ kind: "member", botId: bot.id });
      expect(restored.messagesFor(bot.threadId)).toEqual(botMessages);
      expect(restored.messagesFor(group.threadId)).toEqual(groupMessages);
      flushOwnedFilesSync();
      expect(JSON.parse(savedRoster(DATA_DIR))[0].tasks).toHaveLength(1);
      expect(JSON.parse(readFileSync(join(DATA_DIR, "groups.json"), "utf8"))[0].tasks).toHaveLength(1);
      expect(warning.mock.calls.some(([message]) => String(message).includes("[teams] Startup could not register"))).toBe(true);
      const beforeBots = structuredClone(restored.bots);
      const beforeGroups = structuredClone(restored.groups);
      const beforeBotsFile = savedRoster(DATA_DIR);
      const beforeGroupsFile = readFileSync(join(DATA_DIR, "groups.json"), "utf8");
      expect(() => restored.setBotsSection([bot.id], "Do not create")).toThrow(/left unchanged/);
      expect(() => restored.createBot({ name: "Must not appear", section: "Do not create" })).toThrow(/left unchanged/);
      expect(() => restored.createGroup("Must not appear", [bot.id], false, "Do not create")).toThrow(/left unchanged/);
      expect(() => restored.patchGroup(group.id, { name: "Must not rename", section: "Do not create" })).toThrow(/left unchanged/);
      expect(restored.bots).toEqual(beforeBots);
      expect(restored.groups).toEqual(beforeGroups);
      expect(savedRoster(DATA_DIR)).toBe(beforeBotsFile);
      expect(readFileSync(join(DATA_DIR, "groups.json"), "utf8")).toBe(beforeGroupsFile);
      expect(new Store(selection).messagesFor(group.threadId)).toEqual(groupMessages);
      expect(readFileSync(SECTION_CONTEXTS_FILE, "utf8")).toBe(malformed);
    } finally { warning.mockRestore(); }
  });

  it("messagesTail reads a bounded page via SQL on a fresh Store, and older messages still load in full", () => {
    const store = new Store(selection);
    const bot = store.createBot({}, { seedMessages: false });
    for (let i = 0; i < 10; i++) {
      store.appendMessage(bot.threadId, { role: "user", kind: "text", text: `message ${i}` });
    }

    // a brand-new Store: its in-memory cache has never seen this thread, so
    // this exercises the SQL LIMIT fast path, not an in-memory slice
    const reloaded = new Store(selection);
    const tail = reloaded.messagesTail(bot.threadId, 3);
    expect(tail.messages.map((m) => m.text)).toEqual(["message 7", "message 8", "message 9"]);
    expect(tail.hasMore).toBe(true);
    expect(tail.activeLeafId).toBe(tail.messages.at(-1)!.id);

    // older messages still load in full on the same (now-cached) instance
    expect(reloaded.messagesFor(bot.threadId).map((m) => m.text)).toEqual(
      Array.from({ length: 10 }, (_, i) => `message ${i}`),
    );

    // asking for at least as many messages as exist: the whole thread, hasMore false
    const whole = new Store(selection).messagesTail(bot.threadId, 100);
    expect(whole.messages).toHaveLength(10);
    expect(whole.hasMore).toBe(false);
  });

  it("caches a complete tail but never caches a zero-message page as an empty thread", () => {
    const store = new Store(selection);
    const bot = store.createBot({}, { seedMessages: false });
    store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "keep this" });
    const read = vi.spyOn(mdb, "readThread");
    try {
      const fresh = new Store(selection);
      expect(fresh.messagesTail(bot.threadId, 10)).toMatchObject({ hasMore: false });
      read.mockClear();
      expect(fresh.messagesFor(bot.threadId)).toHaveLength(1);
      expect(read).not.toHaveBeenCalled();

      const zeroPage = new Store(selection);
      expect(zeroPage.messagesTail(bot.threadId, 0)).toMatchObject({ messages: [], hasMore: true });
      expect(zeroPage.messagesFor(bot.threadId)[0]?.text).toBe("keep this");
    } finally {
      read.mockRestore();
    }
  });

  it("dismisses an open options card when the user talks, and leaves live asks", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    // The seeded intro card is dismissed by the first thing the person says.
    store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "past the intro" });
    const quiz = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "options",
      card: { title: "Quick question", subtitle: "", options: ["A", "B"] },
    });
    expect(quiz.card?.dismissed).toBeUndefined();

    store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "hi" });
    expect(store.messagesFor(bot.threadId).find((m) => m.id === quiz.id)?.card?.dismissed).toBe(true);

    const reloaded = new Store(selection);
    expect(reloaded.messagesFor(bot.threadId).find((m) => m.id === quiz.id)?.card?.dismissed).toBe(true);

    const ask = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "options",
      card: {
        title: "Approval needed",
        subtitle: "run rm",
        options: ["Allow", "Deny"],
        requestId: "req-1",
        tool: "Bash",
      },
    });
    store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "later" });
    expect(store.messagesFor(bot.threadId).find((m) => m.id === ask.id)?.card?.dismissed).toBeUndefined();
  });

  it("persists a structured question card with its origin and answer across restart", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const secret = "sk-ant-" + "b".repeat(90);
    const ask = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "options",
      card: {
        title: "Your bot has a question",
        subtitle: `Ship the release using ${secret}?`,
        options: ["Ship now", "Wait"],
        requestId: "req-q",
        questionRequest: {
          version: 1,
          origin: "output",
          questions: [{
            question: `Ship the release using ${secret}?`,
            header: "Release",
            options: [{ label: "Ship now", description: `uses ${secret}` }],
          }],
        },
      },
    });
    store.patchMessage(bot.threadId, ask.id, {
      card: {
        ...ask.card!,
        answered: "answer",
        answeredText: "The user answered your questions.\n\nQ: Ship the release?\nA: Ship now",
      },
    });

    const reloaded = new Store(selection);
    const restored = reloaded.messagesFor(bot.threadId).find((m) => m.id === ask.id)?.card;
    expect(restored?.requestId).toBe("req-q");
    expect(restored?.questionRequest?.origin).toBe("output");
    expect(restored?.questionRequest?.questions[0]?.header).toBe("Release");
    expect(restored?.answeredText).toContain("A: Ship now");
    // the question payload sits behind the same redaction boundary as the
    // subtitle: a key the model echoed into its own ask never survives disk
    expect(JSON.stringify(restored)).not.toContain(secret);
  });

  it("does not dismiss an open options card for bot-authored messages", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const quiz = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "options",
      card: { title: "Quick question", subtitle: "", options: ["A", "B"] },
    });
    store.appendMessage(bot.threadId, { role: "bot", kind: "text", text: "still here" });
    expect(store.messagesFor(bot.threadId).find((m) => m.id === quiz.id)?.card?.dismissed).toBeUndefined();
  });

  it("marks only the last assistant message from a settled provider turn as terminal", () => {
    const store = new Store(selection);
    const bot = store.createBot({}, { seedMessages: false });
    const progress = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "text",
      text: "Checking connected apps.",
      turnId: "turn-1",
    });
    const final = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "text",
      text: "Here are your tasks.",
      turnId: "turn-1",
    });

    expect(store.markTerminalAssistantMessage(bot.threadId, "turn-1")?.id).toBe(final.id);
    expect(store.messagesFor(bot.threadId).find((message) => message.id === progress.id)?.turnTerminal).toBeUndefined();
    expect(store.messagesFor(bot.threadId).find((message) => message.id === final.id)?.turnTerminal).toBe(true);
    expect(new Store(selection).messagesFor(bot.threadId).find((message) => message.id === final.id)?.turnTerminal).toBe(true);
  });

  it("createBot with seedMessages:false starts with an empty transcript", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Imported" }, { seedMessages: false });
    expect(store.messagesFor(bot.threadId)).toHaveLength(0);
  });

  it("persists request provenance, failure and cancellation without altering message identity", () => {
    const store = new Store(selection);
    const bot = store.createBot({}, { seedMessages: false });
    const source = store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "Fixture request", sendId: "fixture-send-id-1234" });
    const reply = store.appendMessage(bot.threadId, { role: "bot", kind: "text", text: "Earlier handoff", turnId: "initial-turn",
      requestMessageId: source.id, turnTerminal: true, turnSucceeded: true });
    store.appendMessage(bot.threadId, { role: "bot", kind: "activity", turnSucceeded: false, tool: { name: "error: fixture continuation failed", ok: false } });
    store.patchMessage(bot.threadId, source.id, { requestCancelled: true, requestPending: true });
    const saved = new Store(selection).messagesFor(bot.threadId);
    expect(saved[0]).toMatchObject({ id: source.id, sendId: source.sendId, requestCancelled: true, requestPending: true });
    expect(saved[1]).toMatchObject({ id: reply.id, requestMessageId: source.id, turnSucceeded: true });
    expect(saved[2].turnSucceeded).toBe(false);
  });

  it("creates tasks atomically at the bot's level, whatever level the caller names (#4200), without changing siblings", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    store.patchBot(bot.id, { approvalMode: "full", autoApprove: false, alwaysAllow: ["old-tool"] });
    const old = store.activeTask(bot.id)!;
    const before = structuredClone(old);
    const save = vi.spyOn(store as unknown as { saveBots(): void }, "saveBots");
    const ask = store.createTask(bot.id, "Explicit Ask", true, undefined, undefined, "ask")!;
    expect(save).toHaveBeenCalledTimes(1);
    expect(ask.approvalMode).toBeUndefined();
    expect(store.projectBotForTask(bot.id, ask.threadId)?.approvalMode).toBe("full");
    const handedDown = store.createTask(bot.id, "Hand-off", true, undefined, undefined, "full", undefined, undefined, false, undefined, false, "delegated")!;
    expect(handedDown).toMatchObject({ approvalMode: "full", autoApprove: false, alwaysAllow: [], approvalOwn: "delegated" });
    expect(old).toEqual(before);
    expect(bot).toMatchObject({ approvalMode: "full", autoApprove: false, alwaysAllow: ["old-tool"] });
  });

  it("addTaskUsage accumulates settled-turn totals per task and survives a restart", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    expect(store.addTaskUsage(bot.id, bot.threadId, { input: 1200, output: 300, cachedInput: 1000, costUsd: null })).toMatchObject({
      input: 1200,
      output: 300,
      cachedInput: 1000,
      costUsd: null,
      turns: 1,
    });
    // a driver that never reports the cached share leaves it unchanged
    store.addTaskUsage(bot.id, bot.threadId, { input: 800, output: 100, costUsd: null });
    store.addTaskUsage(bot.id, bot.threadId, { input: Number.NaN, output: -20, cachedInput: -5, costUsd: null });
    // Providers occasionally report a cache count larger than input; keep the
    // persisted share physically possible so percentages cannot exceed 100%.
    store.addTaskUsage(bot.id, bot.threadId, { input: 10, output: 0, cachedInput: 20, costUsd: null });
    // a different thread never inherits another task's tally
    expect(store.addTaskUsage(bot.id, "no-such-thread", { input: 5, output: 5, costUsd: null })).toBeNull();

    const reloaded = new Store(selection);
    expect(reloaded.taskByThread(bot.id, bot.threadId)?.usage).toMatchObject({
      input: 2010,
      output: 400,
      cachedInput: 1010,
      costUsd: null,
      turns: 4,
    });
    // the last turn stands on its own, and the context reading survives a turn that did not report one
    const withContext = store.addTaskUsage(bot.id, bot.threadId, { input: 300, output: 40, cachedInput: 250, costUsd: null, context: { tokens: 142_000, window: 272_000 } });
    expect(withContext).toMatchObject({ lastTurn: { input: 300, output: 40, cachedInput: 250, costUsd: null }, context: { tokens: 142_000, window: 272_000 } });
    const kept = store.addTaskUsage(bot.id, bot.threadId, { input: 5, output: 1, costUsd: null, context: { tokens: 0 } });
    expect(kept).toMatchObject({ lastTurn: { input: 5, output: 1, costUsd: null }, context: { tokens: 142_000, window: 272_000 } });
    expect(kept?.lastTurn).not.toHaveProperty("cachedInput");
  });

  it("chain-inserts a late turn artifact after its anchor without stealing the leaf", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const turnEnd = store.appendMessage(bot.threadId, { role: "bot", kind: "text", text: "done with the task" });
    // the world moves on while the settle-time capture is still in flight
    const followUp = store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "next question" });
    const patches: string[] = [];
    store.onChange((change) => {
      if (change.type === "message.patch") patches.push(change.message.id);
    });

    const artifact = store.insertMessageAfter(bot.threadId, turnEnd.id, { role: "bot", kind: "screen", png: "abc" });

    const path = store.activePath(bot.threadId).map((m) => m.id);
    // turn → artifact → follow-up: the user's message stays the last message
    expect(path.slice(-3)).toEqual([turnEnd.id, artifact.id, followUp.id]);
    expect(store.activePath(bot.threadId).at(-1)?.id).toBe(followUp.id);
    expect(artifact.parentId).toBe(turnEnd.id);
    // the re-parented child was announced so live clients converge
    expect(patches).toContain(followUp.id);
    // a restart and the uncached-thread page both start from SQLite's leaf
    expect(new Store(selection).messagesTail(bot.threadId, 2).activeLeafId).toBe(followUp.id);
    expect(new Store(selection).activePath(bot.threadId).map((m) => m.id)).toEqual(path);
  });

  it("insertMessageAfter is a plain append when the anchor is still the leaf, or unknown", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const turnEnd = store.appendMessage(bot.threadId, { role: "bot", kind: "text", text: "done" });
    const artifact = store.insertMessageAfter(bot.threadId, turnEnd.id, { role: "bot", kind: "screen", png: "abc" });
    expect(store.activePath(bot.threadId).at(-1)?.id).toBe(artifact.id); // became the leaf
    expect(new Store(selection).activePath(bot.threadId).at(-1)?.id).toBe(artifact.id); // and stays it after a reload

    const orphan = store.insertMessageAfter(bot.threadId, "no-such-message", { role: "bot", kind: "text", text: "x" });
    expect(store.activePath(bot.threadId).at(-1)?.id).toBe(orphan.id);
  });

  it("drops legacy Composio bot fields on load and remembers the bots that had grants", () => {
    const store = new Store(selection);
    const granted = store.createBot();
    const plain = store.createBot();
    // Write the legacy fields straight into bots.json, as an older release
    // would have persisted them, then reload: the Store strips them.
    flushOwnedFilesSync();
    const disk = JSON.parse(savedRoster(DATA_DIR)) as Record<string, unknown>[];
    for (const record of disk) {
      if (record.id === granted.id) {
        record.composio = true;
        record.connectorTools = { gmail: { tools: ["GMAIL_SEND_EMAIL"] } };
        record.connectorScopes = { apps: { gmail: "write" } };
      } else if (record.id === plain.id) {
        record.composio = false;
      }
    }
    writeFileSync(join(DATA_DIR, "bots.json"), JSON.stringify(disk));
    const reloaded = new Store(selection);
    for (const id of [granted.id, plain.id]) {
      const record = reloaded.bot(id) as unknown as Record<string, unknown>;
      expect("composio" in record).toBe(false);
      expect("connectorTools" in record).toBe(false);
      expect("connectorScopes" in record).toBe(false);
    }
    // Only the bot that actually had grants is flagged for the admin notice.
    expect(reloaded.legacyComposioBots).toEqual([granted.name]);
  });

  it("rotates colors across created bots", () => {
    const store = new Store(selection);
    const first = store.createBot();
    const second = store.createBot();
    expect(first.color).not.toBe(second.color);
  });

  it("defaults a room to its first member and repairs the lead when membership changes", () => {
    const store = new Store(selection);
    const first = store.createBot();
    const second = store.createBot();
    const group = store.createGroup("Team", [first.id, second.id]);

    expect(group.defaultResponder).toEqual({ kind: "member", botId: first.id });
    store.patchGroup(group.id, { memberIds: [second.id] });
    expect(group.defaultResponder).toEqual({ kind: "member", botId: second.id });

    const reloaded = new Store(selection);
    expect(reloaded.group(group.id)?.defaultResponder).toEqual({ kind: "member", botId: second.id });
  });

  it("refuses humanIds on a bot-to-bot dm and persists them on a channel", () => {
    const store = new Store(selection);
    const first = store.createBot();
    const second = store.createBot();
    const dm = store.createGroup("Pair", [first.id, second.id], true);
    expect(() => store.patchGroup(dm.id, { humanIds: ["morgan@example.test"], name: "nope" })).toThrow(/dm-has-no-humans/);
    expect(dm.humanIds).toBeUndefined();
    expect(dm.name).toBe("Pair");

    const room = store.createGroup("Channel", [first.id]);
    expect(store.patchGroup(room.id, { humanIds: ["owner", "morgan@example.test"] })?.humanIds).toEqual(["owner", "morgan@example.test"]);
    expect(new Store(selection).group(room.id)?.humanIds).toEqual(["owner", "morgan@example.test"]);
    expect(new Store(selection).group(dm.id)?.humanIds).toBeUndefined();
  });

  it("persists a channel's context when it is created", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const channel = store.createGroup("Website launch", [bot.id], false, "Work");

    expect(channel.section).toBe("Work");
    expect(new Store(selection).group(channel.id)?.section).toBe("Work");
  });

  it("persists a channel's completed setup in the same create write", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const channel = store.createGroup("Launch", [bot.id], false, "Work", {
      bulletin: "Ship carefully.",
      defaultResponder: { kind: "mentions" },
    });

    expect(channel).toMatchObject({
      bulletin: "Ship carefully.",
      defaultResponder: { kind: "mentions" },
      setupSkippedAt: null,
    });
    expect(channel.setupCompletedAt).toEqual(expect.any(Number));
    expect(new Store(selection).group(channel.id)).toMatchObject({
      bulletin: "Ship carefully.",
      defaultResponder: { kind: "mentions" },
      setupCompletedAt: channel.setupCompletedAt,
    });
  });

  it("treats a room left with setup pending as set up", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const room = store.createGroup("Pending", [bot.id]);
    expect(room.setupCompletedAt).toBe(room.createdAt);
    const file = join(DATA_DIR, "groups.json");
    flushOwnedFilesSync();
    const raw = JSON.parse(readFileSync(file, "utf8")) as Array<{ id: string; setupCompletedAt?: number | null; setupSkippedAt?: number | null }>;
    const saved = raw.find((group) => group.id === room.id)!;
    saved.setupCompletedAt = null;
    saved.setupSkippedAt = null;
    writeFileSync(file, JSON.stringify(raw));

    expect(new Store(selection).group(room.id)).toMatchObject({ setupCompletedAt: room.createdAt, setupSkippedAt: null });
  });

  it("migrates old rooms without routing to their first member", () => {
    const store = new Store(selection);
    const first = store.createBot();
    const second = store.createBot();
    const group = store.createGroup("Legacy team", [first.id, second.id]);
    const groupsFile = join(DATA_DIR, "groups.json");
    flushOwnedFilesSync();
    const saved = JSON.parse(readFileSync(groupsFile, "utf8"));
    delete saved[0].defaultResponder;
    writeFileSync(groupsFile, JSON.stringify(saved));

    const reloaded = new Store(selection);
    expect(reloaded.group(group.id)?.defaultResponder).toEqual({ kind: "member", botId: first.id });
  });

  it("persists bots and messages across a restart, resetting busy", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    store.patchBot(bot.id, { name: "Testy", busy: true });
    store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "hi there" });

    const reloaded = new Store(selection);
    const back = reloaded.bot(bot.id)!;
    expect(back.name).toBe("Testy");
    expect(back.busy).toBe(false);
    const messages = reloaded.messagesFor(bot.threadId);
    expect(messages.at(-1)).toMatchObject({ role: "user", text: "hi there" });
  });

  it("revokes an unconfirmed elevated approval grant before startup work", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    store.patchBot(bot.id, {
      approvalMode: "full",
      approvalGrant: {
        requestId: "123e4567-e89b-42d3-a456-426614174000",
        mode: "full",
        phase: "confirmed",
      },
    });

    const reloaded = new Store(selection);
    expect(reloaded.bot(bot.id)).toMatchObject({
      approvalMode: "ask",
      autoApprove: false,
    });
    expect(reloaded.bot(bot.id)).not.toHaveProperty("approvalGrant");

    flushOwnedFilesSync();

    const persisted: BotRecord[] = JSON.parse(savedRoster(DATA_DIR));
    expect(persisted.find((candidate) => candidate.id === bot.id)).toMatchObject({
      approvalMode: "ask",
      autoApprove: false,
    });
    expect(persisted.find((candidate) => candidate.id === bot.id)).not.toHaveProperty("approvalGrant");
  });

  it.each(["prepared", "confirmed", "activated", "committed"] as const)("revokes a thread-scoped grant after restart in phase %s", (phase) => {
    const store = new Store(selection);
    const bot = store.createBot();
    const target = store.createTask(bot.id, "Target")!;
    store.patchBot(bot.id, { approvalMode: "full", approvalGrant: {
      requestId: "123e4567-e89b-42d3-a456-426614174000", mode: "full", phase, threadId: target.threadId,
    } });
    // Even a crash between writing the thread and clearing the journal
    // must not leave an unacknowledged elevated conversation executable.
    store.patchTask(bot.id, target.threadId, { approvalMode: "full" });
    const reloaded = new Store(selection);
    expect(reloaded.bot(bot.id)?.approvalMode).toBe("ask");
    expect(reloaded.bot(bot.id)?.approvalGrant).toBeUndefined();
    expect(reloaded.projectBotForTask(bot.id, target.threadId)?.approvalMode).toBe("ask");
  });

  it.each(["prepared", "confirmed", "activated", "committed"] as const)("recovers a composer-only grant in phase %s without downgrading other threads", (phase) => {
    const store = new Store(selection);
    const bot = store.createBot();
    const target = store.createTask(bot.id, "Target")!;
    const sibling = store.createTask(bot.id, "Other work")!;
    store.patchBot(bot.id, { approvalMode: "full", approvalGrant: {
      requestId: "123e4567-e89b-42d3-a456-426614174000", mode: "custom", phase, threadId: target.threadId, threadOnly: true,
    } });
    store.patchTask(bot.id, target.threadId, { approvalMode: "custom" });
    store.patchTask(bot.id, sibling.threadId, { approvalMode: "full" });
    expect(store.projectBotForTask(bot.id, sibling.threadId)?.approvalGrant).toBeUndefined();
    expect(store.projectBotForTask(bot.id, target.threadId)?.approvalGrant?.phase).toBe(phase);
    const reloaded = new Store(selection);
    expect(reloaded.bot(bot.id)?.approvalMode).toBe("full");
    expect(reloaded.bot(bot.id)?.approvalGrant).toBeUndefined();
    // #4200: no conversation holds a level of its own; the unfinished grant
    // goes and both follow their bot
    expect(reloaded.projectBotForTask(bot.id, target.threadId)?.approvalMode).toBe("full");
    expect(reloaded.projectBotForTask(bot.id, sibling.threadId)?.approvalMode).toBe("full");
  });

  it("defaults a disk bot without host to the fleet and keeps a machine host", () => {
    const store = new Store(selection);
    const missing = store.createBot();
    const machine = store.createBot();
    const fleet = store.createBot();
    expect(missing.host).toEqual({ kind: "fleet" });
    flushOwnedFilesSync();
    const raw: BotRecord[] = JSON.parse(savedRoster(DATA_DIR));
    delete raw.find((bot) => bot.id === missing.id)!.host;
    raw.find((bot) => bot.id === machine.id)!.host = { kind: "machine", userId: "morgan@example.test", deviceId: "laptop" };
    raw.find((bot) => bot.id === fleet.id)!.host = { kind: "fleet" };
    writeFileSync(join(DATA_DIR, "bots.json"), JSON.stringify(raw));

    const reloaded = new Store(selection);
    expect(reloaded.bot(missing.id)?.host).toEqual({ kind: "fleet" });
    expect(reloaded.bot(machine.id)?.host).toEqual({ kind: "machine", userId: "morgan@example.test", deviceId: "laptop" });
    expect(reloaded.bot(fleet.id)?.host).toEqual({ kind: "fleet" });

    flushOwnedFilesSync();
    const saved: BotRecord[] = JSON.parse(savedRoster(DATA_DIR));
    expect(saved.find((bot) => bot.id === missing.id)?.host).toEqual({ kind: "fleet" });
    expect(saved.find((bot) => bot.id === machine.id)?.host).toEqual({ kind: "machine", userId: "morgan@example.test", deviceId: "laptop" });
    expect(saved.find((bot) => bot.id === fleet.id)?.host).toEqual({ kind: "fleet" });
  });

  it("normalizes persisted cloud backends without changing valid or absent values", () => {
    const store = new Store(selection);
    const boat = store.createBot();
    const vps = store.createBot();
    const invalid = store.createBot();
    const absent = store.createBot();
    flushOwnedFilesSync();
    const raw: BotRecord[] = JSON.parse(savedRoster(DATA_DIR));
    raw.find((bot) => bot.id === boat.id)!.cloudBackend = "box";
    raw.find((bot) => bot.id === vps.id)!.cloudBackend = "vps";
    (raw.find((bot) => bot.id === invalid.id) as unknown as { cloudBackend: string }).cloudBackend = "daytona";
    delete raw.find((bot) => bot.id === absent.id)!.cloudBackend;
    writeFileSync(join(DATA_DIR, "bots.json"), JSON.stringify(raw));

    const reloaded = new Store(selection);
    expect(reloaded.bot(boat.id)?.cloudBackend).toBe("box");
    expect(reloaded.bot(vps.id)?.cloudBackend).toBe("vps");
    expect(reloaded.bot(invalid.id)?.cloudBackend).toBeUndefined();
    expect(reloaded.bot(absent.id)?.cloudBackend).toBeUndefined();

    flushOwnedFilesSync();
    const saved: BotRecord[] = JSON.parse(savedRoster(DATA_DIR));
    expect(saved.find((bot) => bot.id === boat.id)?.cloudBackend).toBe("box");
    expect(saved.find((bot) => bot.id === vps.id)?.cloudBackend).toBe("vps");
    expect(saved.find((bot) => bot.id === invalid.id)).not.toHaveProperty("cloudBackend");
    expect(saved.find((bot) => bot.id === absent.id)).not.toHaveProperty("cloudBackend");
  });

  it("migrates legacy browser profile references without collapsing case-distinct accounts", () => {
    const store = new Store(selection);
    const first = store.createBot();
    const duplicate = store.createBot();
    const caseVariant = store.createBot();
    const configFile = join(DATA_DIR, "config.json");
    const botsFile = join(DATA_DIR, "bots.json");
    writeFileSync(configFile, JSON.stringify({
      browserProfiles: [
        { id: "Work", name: "Primary" },
        { id: "Work", name: "Duplicate" },
        { id: "work", name: "Lowercase variant" },
      ],
    }));
    flushOwnedFilesSync();
    const bots: BotRecord[] = JSON.parse(savedRoster(DATA_DIR));
    bots.find((bot) => bot.id === first.id)!.browserProfile = "Work";
    bots.find((bot) => bot.id === duplicate.id)!.browserProfile = "Work";
    bots.find((bot) => bot.id === caseVariant.id)!.browserProfile = "work";
    writeFileSync(botsFile, JSON.stringify(bots));

    const reloaded = new Store(selection);
    expect(reloaded.bot(first.id)?.browserProfile).toBe("work-2");
    expect(reloaded.bot(duplicate.id)?.browserProfile).toBe("work-2");
    expect(reloaded.bot(caseVariant.id)?.browserProfile).toBe("work");

    flushOwnedFilesSync();
    const persisted: BotRecord[] = JSON.parse(savedRoster(DATA_DIR));
    expect(persisted.find((bot) => bot.id === first.id)?.browserProfile).toBe("work-2");
    expect(persisted.find((bot) => bot.id === duplicate.id)?.browserProfile).toBe("work-2");
    expect(persisted.find((bot) => bot.id === caseVariant.id)?.browserProfile).toBe("work");

    // config.json may remain legacy until the next settings save. Repeated
    // hydration must not reinterpret the already-canonical first id.
    const reloadedAgain = new Store(selection);
    expect(reloadedAgain.bot(first.id)?.browserProfile).toBe("work-2");
    expect(reloadedAgain.bot(duplicate.id)?.browserProfile).toBe("work-2");
    expect(reloadedAgain.bot(caseVariant.id)?.browserProfile).toBe("work");
  });

  it("keeps explicit suffix browser references stable across legacy migration", () => {
    const store = new Store(selection);
    const upper = store.createBot();
    const canonical = store.createBot();
    const suffixed = store.createBot();
    const configFile = join(DATA_DIR, "config.json");
    const botsFile = join(DATA_DIR, "bots.json");
    writeFileSync(configFile, JSON.stringify({
      browserProfiles: [
        { id: "Work", name: "Uppercase" },
        { id: "work", name: "Canonical" },
        { id: "work-2", name: "Explicit suffix" },
      ],
    }));
    flushOwnedFilesSync();
    const bots: BotRecord[] = JSON.parse(savedRoster(DATA_DIR));
    bots.find((bot) => bot.id === upper.id)!.browserProfile = "Work";
    bots.find((bot) => bot.id === canonical.id)!.browserProfile = "work";
    bots.find((bot) => bot.id === suffixed.id)!.browserProfile = "work-2";
    writeFileSync(botsFile, JSON.stringify(bots));

    const reloaded = new Store(selection);
    expect(reloaded.bot(upper.id)?.browserProfile).toBe("work-3");
    expect(reloaded.bot(canonical.id)?.browserProfile).toBe("work");
    expect(reloaded.bot(suffixed.id)?.browserProfile).toBe("work-2");

    flushOwnedFilesSync();
    const persisted: BotRecord[] = JSON.parse(savedRoster(DATA_DIR));
    expect(persisted.find((bot) => bot.id === upper.id)?.browserProfile).toBe("work-3");
    expect(persisted.find((bot) => bot.id === canonical.id)?.browserProfile).toBe("work");
    expect(persisted.find((bot) => bot.id === suffixed.id)?.browserProfile).toBe("work-2");

    const reloadedAgain = new Store(selection);
    expect(reloadedAgain.bot(upper.id)?.browserProfile).toBe("work-3");
    expect(reloadedAgain.bot(canonical.id)?.browserProfile).toBe("work");
    expect(reloadedAgain.bot(suffixed.id)?.browserProfile).toBe("work-2");
  });

  it("migrates unambiguous legacy peer grants without guessing duplicate names", () => {
    const store = new Store(selection);
    const requester = store.createBot();
    const helper = store.patchBot(store.createBot().id, { name: "Helper" })!;
    store.patchBot(store.createBot().id, { name: "Twin" });
    store.patchBot(store.createBot().id, { name: "Twin" });
    store.patchBot(requester.id, {
      alwaysAllow: ["ask_bot:@Helper", "delegate_bot:@Twin", "Bash:git status"],
    });

    const reloaded = new Store(selection);
    expect(reloaded.bot(requester.id)?.alwaysAllow).toEqual([
      peerAllowKey("ask_bot", helper.id),
      "delegate_bot:@Twin",
      "Bash:git status",
    ]);

    flushOwnedFilesSync();

    const persisted: BotRecord[] = JSON.parse(savedRoster(DATA_DIR));
    expect(persisted.find((bot) => bot.id === requester.id)?.alwaysAllow).toEqual(
      reloaded.bot(requester.id)?.alwaysAllow,
    );
  });

  it("promotes task-only provider tool grants to the bot default", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const first = store.activeTask(bot.id)!;
    const second = store.createTask(bot.id)!;
    store.patchTask(bot.id, first.threadId, {
      alwaysAllow: ["provider-tool:claude:linear:list_issues:config-one", "Bash:git status"],
    });
    store.patchTask(bot.id, second.threadId, {
      alwaysAllow: ["provider-tool:claude:linear:list_comments:config-one"],
    });

    const reloaded = new Store(selection);
    expect(reloaded.bot(bot.id)?.alwaysAllow).toEqual([
      "provider-tool:claude:linear:list_comments:config-one",
      "provider-tool:claude:linear:list_issues:config-one",
    ]);
    // New threads follow the bot's standing grants live; they do not copy
    // alwaysAllow onto the task record at create time.
    expect(reloaded.createTask(bot.id)?.alwaysAllow).toBeUndefined();
    expect(reloaded.bot(bot.id)?.alwaysAllow).toEqual([
      "provider-tool:claude:linear:list_comments:config-one",
      "provider-tool:claude:linear:list_issues:config-one",
    ]);

    flushOwnedFilesSync();

    const persisted: BotRecord[] = JSON.parse(savedRoster(DATA_DIR));
    expect(persisted.find((candidate) => candidate.id === bot.id)?.alwaysAllow).toEqual(
      reloaded.bot(bot.id)?.alwaysAllow,
    );
  });

  it("persists a bot's effort level across a restart, defaulting to unset", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    expect(bot.modelSelection.effort).toBeUndefined();

    store.patchBot(bot.id, { modelSelection: { ...bot.modelSelection, effort: "high" } });

    const reloaded = new Store(selection);
    expect(reloaded.bot(bot.id)?.modelSelection.effort).toBe("high");
  });

  it("completes every new bot's selection with the workspace defaults, whichever path creates it", () => {
    const store = new Store(selection, (chosen) => ({ ...chosen, effort: "medium" }));
    const defaulted = store.createBot();
    const explicit = store.createBot({ modelSelection: { instanceId: "codex", model: "chosen" } });
    const chief = store.createBot({ name: "Chief", section: "Ops" });
    store.patchBot(chief.id, { chiefOfStaff: true });
    store.applyTeamSetup({ version: 1, requestId: "setup-effort", botId: chief.id, threadId: chief.threadId,
      reason: "Requested", createdAt: 1, requesterRevision: "fixture", newTeams: [], operations: [
        { action: "create", botId: "set-up", threadId: "set-up-thread", fields: { name: "Analyst", section: "Ops", modelSelection: selection() } },
      ] });
    expect(explicit.modelSelection).toEqual({ instanceId: "codex", model: "chosen", effort: "medium" });
    for (const bot of [defaulted, explicit, new Store(selection).bot("set-up")!]) {
      expect(bot.modelSelection.effort).toBe("medium");
      // The first thread follows the bot's completed selection.
      expect(bot.tasks?.[0].modelSelection).toBeUndefined();
    }
  });

  it("lands a created specialist in its proposed working folder, keeping the private workspace clean", () => {
    const store = new Store(selection);
    const chief = store.createBot({ name: "Chief", section: "Ops" });
    store.patchBot(chief.id, { chiefOfStaff: true });
    const folder = mkdtempSync(join(tmpdir(), "omb-store-cwd-"));
    store.applyTeamSetup({ version: 1, requestId: "setup-cwd", botId: chief.id, threadId: chief.threadId,
      reason: "Requested", createdAt: 1, requesterRevision: "fixture", newTeams: [], operations: [
        { action: "create", botId: "cwd-bot", threadId: "cwd-thread", fields: { name: "Foldered", section: "Ops", modelSelection: selection(), cwd: folder } },
        { action: "create", botId: "plain-bot", threadId: "plain-thread", fields: { name: "Plain", section: "Ops", modelSelection: selection(), cwd: "" } },
      ] });
    expect(store.bot("cwd-bot")?.cwd).toBe(folder);
    expect("cwd" in (store.bot("plain-bot") ?? {})).toBe(false);
  });

  it("keeps thread variants until the next bot-default model change", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const first = bot.threadId;
    const second = store.createTask(bot.id, "Second")!;
    const chosen = { instanceId: "opencodeGo", model: "provider/model", variant: "low" };
    store.switchTaskModel(bot.id, first, chosen, false);
    expect(store.projectBotForTask(bot.id, second.threadId)!.modelSelection).toEqual(selection());
    store.patchBot(bot.id, { modelSelection: { ...chosen, variant: "minimal" } });
    const future = store.createTask(bot.id, "Future")!;
    const reloaded = new Store(selection);
    expect(reloaded.projectBotForTask(bot.id, first)!.modelSelection).toEqual({ ...chosen, variant: "minimal" });
    expect(reloaded.projectBotForTask(bot.id, second.threadId)!.modelSelection).toEqual({ ...chosen, variant: "minimal" });
    expect(reloaded.projectBotForTask(bot.id, future.threadId)!.modelSelection).toEqual({ ...chosen, variant: "minimal" });
  });

  it("starts a task on a model it is handed, as its own copy, without moving the bot default", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const parent = { instanceId: "opencodeGo", model: "provider/model", variant: "low" };
    const handed = structuredClone(parent);
    const child = store.createTask(bot.id, "Child", false, undefined, undefined, undefined, undefined, handed)!;
    handed.model = "provider/changed-later";
    const fresh = store.createTask(bot.id, "Fresh", false)!;
    const reloaded = new Store(selection);
    expect(reloaded.projectBotForTask(bot.id, child.threadId)!.modelSelection).toEqual(parent);
    expect(reloaded.projectBotForTask(bot.id, fresh.threadId)!.modelSelection).toEqual(selection());
    expect(reloaded.bot(bot.id)!.modelSelection).toEqual(selection());
  });

  it("applies one reviewed default-model change with applyTeamSetup's task stamping", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const first = bot.threadId;
    const second = store.createTask(bot.id, "Second")!;
    const pinned = { instanceId: "claude", model: "claude-opus-4-5" };
    store.switchTaskModel(bot.id, first, pinned, false);
    // Every old conversation follows the new default silently.
    const next = { instanceId: "codex", model: "gpt-5-codex" };
    expect(store.applyModelDefault(bot.id, next)?.modelSelection).toEqual(next);
    expect(store.projectBotForTask(bot.id, first)!.modelSelection).toEqual(next);
    expect(store.projectBotForTask(bot.id, second.threadId)!.modelSelection).toEqual(next);
    const reloaded = new Store(selection);
    expect(reloaded.bot(bot.id)!.modelSelection).toEqual(next);
    expect(reloaded.projectBotForTask(bot.id, first)!.modelSelection).toEqual(next);
    expect(reloaded.projectBotForTask(bot.id, second.threadId)!.modelSelection).toEqual(next);
  });

  it("keeps one persisted Primary Bot per person and supports handoff", () => {
    const store = new Store(selection);
    const first = store.createBot({ section: "Work" });
    const personal = store.createBot({ section: "Personal" });
    const ada = store.createBot({ section: "Work", ownerUserId: "ada" });

    expect(store.setPrimaryBot(first.id)?.map((bot) => bot.id)).toEqual([first.id]);
    expect(store.bot(first.id)?.chiefOfStaff).toBe(true);
    // Another person's bot is their own Primary Bot: nothing of ours changes.
    expect(store.setPrimaryBot(ada.id)?.map((bot) => bot.id)).toEqual([ada.id]);

    // Same person, another team: the role moves, it is one per person.
    const changed = store.setPrimaryBot(personal.id)!;
    expect(changed.map((bot) => bot.id).sort()).toEqual([first.id, personal.id].sort());
    expect(store.bot(first.id)?.chiefOfStaff).toBe(false);
    expect(store.bot(personal.id)?.chiefOfStaff).toBe(true);
    expect(store.bot(ada.id)?.chiefOfStaff).toBe(true);
    expect(store.primaryBotOf("")?.id).toBe(personal.id);
    expect(store.primaryBotOf("ada")?.id).toBe(ada.id);

    const reloaded = new Store(selection);
    expect(reloaded.bots.filter((bot) => bot.chiefOfStaff).map((bot) => bot.id).sort()).toEqual([personal.id, ada.id].sort());
    expect(reloaded.setPrimaryBot("missing")).toBeNull();
  });

  it("steps one Primary Bot down without handing the role to anyone else", () => {
    const store = new Store(selection);
    const first = store.createBot({ section: "Work" });
    const ada = store.createBot({ section: "Work", ownerUserId: "ada" });
    store.setPrimaryBot(first.id);
    store.setPrimaryBot(ada.id);
    store.patchBot(first.id, { managedSections: ["Lab"] });

    const cleared = store.clearPrimaryBot(first.id);
    expect(cleared?.map((bot) => bot.id)).toEqual([first.id]);
    expect(store.bot(first.id)?.chiefOfStaff).toBe(false);
    expect(store.bot(first.id)?.managedSections).toBeUndefined();
    expect(store.bot(ada.id)?.chiefOfStaff).toBe(true);
    expect(store.clearPrimaryBot(first.id)).toEqual([]);
    expect(store.clearPrimaryBot("missing")).toBeNull();

    const reloaded = new Store(selection);
    expect(reloaded.bot(first.id)?.chiefOfStaff).toBe(false);
    expect(reloaded.bot(ada.id)?.chiefOfStaff).toBe(true);
  });

  it("migrates one Chief of Staff per section to one Primary Bot per person, once", () => {
    const store = new Store(selection);
    const work = store.createBot({ section: "Work" });
    const general = store.createBot();
    const research = store.createBot({ section: "Research" });
    const adaWork = store.createBot({ section: "Work", ownerUserId: "ada" });
    const adaOps = store.createBot({ section: "Ops", ownerUserId: "ada" });
    // An older build kept one Chief per section, for every owner.
    for (const bot of [work, general, research, adaWork, adaOps]) store.patchBot(bot.id, { chiefOfStaff: true });
    store.patchBot(research.id, { managedSections: ["Lab"] });

    const reloaded = new Store(selection);
    const demoted = reloaded.enforceOnePrimaryPerOwner();
    expect(demoted.sort()).toEqual([work.id, research.id, adaOps.id].sort());
    // General's Chief is kept; the others' teams join its reach.
    expect(reloaded.bot(general.id)).toMatchObject({ chiefOfStaff: true });
    expect(reloaded.bot(general.id)?.managedSections?.sort()).toEqual(["Lab", "Research", "Work"]);
    expect(reloaded.bot(work.id)).toMatchObject({ chiefOfStaff: false });
    expect(reloaded.bot(research.id)?.managedSections).toBeUndefined();
    // Without a General one the first is kept.
    expect(reloaded.bot(adaWork.id)).toMatchObject({ chiefOfStaff: true, managedSections: ["Ops"] });
    expect(reloaded.bot(adaOps.id)?.chiefOfStaff).toBe(false);

    // Persisted, and idempotent at the next boot.
    const again = new Store(selection);
    expect(again.enforceOnePrimaryPerOwner()).toEqual([]);
    expect(again.bots.filter((bot) => bot.chiefOfStaff).map((bot) => bot.id).sort()).toEqual([general.id, adaWork.id].sort());
  });

  it("uses the owner rule it is given, so an unrecorded owner can be the operator", () => {
    const store = new Store(selection);
    const unrecorded = store.createBot();
    const recorded = store.createBot({ ownerUserId: "operator" });
    store.botOwnerKey = (bot) => bot.ownerUserId ?? "operator";
    store.setPrimaryBot(unrecorded.id);
    store.setPrimaryBot(recorded.id);
    expect(store.bot(unrecorded.id)?.chiefOfStaff).toBe(false);
    expect(store.bot(recorded.id)?.chiefOfStaff).toBe(true);
  });

  it("gives imported leaders the role only when the person has no Primary Bot", () => {
    const store = new Store(selection);
    const mine = store.createBot({ section: "Office" });
    const leaderA = store.createBot({ section: "Imported" });
    const leaderB = store.createBot({ section: "Imported 2" });
    store.adoptImportedLeaders([leaderA.id]);
    expect(store.bot(leaderA.id)?.chiefOfStaff).toBe(true);
    store.setPrimaryBot(mine.id);
    store.adoptImportedLeaders([leaderB.id]);
    expect(store.bot(leaderB.id)?.chiefOfStaff).toBeFalsy();
    // Additive: the person's own Primary Bot is left exactly as it was.
    expect(store.bot(mine.id)?.chiefOfStaff).toBe(true);
    expect(store.bot(mine.id)?.managedSections).toBeUndefined();
  });

  it("adds and removes members together without replacing unrelated concurrent additions", () => {
    const store = new Store(selection);
    const outgoing = store.createBot({ section: "Delivery" });
    const incoming = store.createBot({ section: "Research" });
    const concurrent = store.createBot({ section: "Delivery" });
    const archived = store.createBot({ section: "Delivery" });
    store.patchBot(archived.id, { hidden: true });
    const originalThread = outgoing.threadId;
    const result = store.updateTeamMembers("Delivery", [incoming.id], [outgoing.id]);
    expect(result.ok).toBe(true);
    expect(store.bot(outgoing.id)).toMatchObject({ threadId: originalThread, section: undefined });
    expect(store.bot(incoming.id)?.section).toBe("Delivery");
    expect(store.bot(concurrent.id)?.section).toBe("Delivery");
    expect(store.bot(archived.id)?.section).toBe("Delivery");
    const restored = new Store(selection);
    expect(restored.bot(outgoing.id)?.section).toBeUndefined();
    expect(restored.bot(incoming.id)?.section).toBe("Delivery");
    expect(restored.sections).toContain("Delivery");
  });

  it("rejects stale removals without applying the additions; a Primary Bot moves freely", () => {
    const store = new Store(selection);
    const chief = store.createBot({ section: "Delivery" });
    const incoming = store.createBot({ section: "Research" });
    store.setPrimaryBot(chief.id);
    expect(store.updateTeamMembers("Delivery", [], [incoming.id])).toEqual({ ok: false, reason: "membership-changed" });
    expect(store.updateTeamMembers("Delivery", ["missing"], [])).toEqual({ ok: false, reason: "unavailable" });
    expect(store.updateTeamMembers("Delivery", [chief.id], [chief.id])).toEqual({ ok: false, reason: "membership-changed" });
    expect(store.bot(incoming.id)?.section).toBe("Research");
    expect(store.updateTeamMembers("Delivery", [incoming.id], [chief.id]).ok).toBe(true);
    expect(store.bot(chief.id)).toMatchObject({ section: undefined, chiefOfStaff: true });
  });

  it("keeps membership unchanged if the shared write fails", () => {
    const store = new Store(selection);
    const outgoing = store.createBot({ section: "Delivery" });
    const incoming = store.createBot({ section: "Research" });
    const write = vi.spyOn(store as any, "saveBots").mockImplementationOnce(() => { throw new Error("disk unavailable"); });
    expect(() => store.updateTeamMembers("Delivery", [incoming.id], [outgoing.id])).toThrow("disk unavailable");
    write.mockRestore();
    expect(store.bot(outgoing.id)?.section).toBe("Delivery");
    expect(store.bot(incoming.id)?.section).toBe("Research");
    expect(new Store(selection).bot(outgoing.id)?.section).toBe("Delivery");
  });

  it("files visible bots atomically without changing Chief roles", () => {
    const store = new Store(selection);
    const incumbent = store.createBot({ section: "Launch" });
    const incoming = store.createBot({ section: "Research" });
    const teammate = store.createBot({ section: "Personal" });
    store.setPrimaryBot(incumbent.id);

    const result = store.setBotsSection([incoming.id, teammate.id, incoming.id], "Launch");
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(`unexpected section assignment failure: ${result.reason}`);
    expect(result.bots.map((bot) => bot.id)).toEqual([incoming.id, teammate.id]);
    expect(store.bot(incumbent.id)).toMatchObject({ section: "Launch", chiefOfStaff: true });
    expect(store.bot(incoming.id)?.section).toBe("Launch");
    expect(Boolean(store.bot(incoming.id)?.chiefOfStaff)).toBe(false);
    expect(store.bot(teammate.id)?.section).toBe("Launch");
    expect(store.bots.filter((bot) => bot.section === "Launch" && bot.chiefOfStaff)).toHaveLength(1);

    const reloaded = new Store(selection);
    expect(reloaded.bot(incumbent.id)).toMatchObject({ section: "Launch", chiefOfStaff: true });
    expect(reloaded.bot(incoming.id)?.section).toBe("Launch");
    expect(Boolean(reloaded.bot(incoming.id)?.chiefOfStaff)).toBe(false);
    expect(reloaded.bot(teammate.id)?.section).toBe("Launch");
    expect(reloaded.bots.filter((bot) => bot.section === "Launch" && bot.chiefOfStaff).map((bot) => bot.id))
      .toEqual([incumbent.id]);
  });

  it.each([null, "Renamed"])("revokes exact old team grants before changing the empty team to %s", (nextName) => {
    const store = new Store(selection);
    const chief = store.createBot({ section: "Office" });
    store.setPrimaryBot(chief.id);
    store.setBotsSection([], "Delivery");
    store.setBotsSection([], "Delivery East");
    store.patchBot(chief.id, { managedSections: ["Delivery", " Delivery ", "Delivery East", ""] });
    const announcements: string[] = [];
    store.onChange(change => { if (change.type === "bot") announcements.push(change.botId); });

    expect(store.changeEmptySection("Delivery", nextName)).toBeUndefined();
    expect(chief.managedSections).toEqual(["Delivery East", ""]);
    expect(canAccessTeam(chief, "Delivery")).toBe(false);
    expect(announcements).toEqual([chief.id]);
    store.setBotsSection([], "Delivery");
    const reloaded = new Store(selection);
    expect(reloaded.sections).toContain("Delivery");
    expect(canAccessTeam(reloaded.bot(chief.id)!, "Delivery")).toBe(false);
    expect(canAccessTeam(reloaded.bot(chief.id)!, "Delivery East")).toBe(true);
    expect(canAccessTeam(reloaded.bot(chief.id)!, "")).toBe(true);
  });

  it("keeps grants when an empty-team rename is a no-op or rejected", () => {
    const store = new Store(selection);
    const chief = store.createBot({ section: "Office" });
    store.setPrimaryBot(chief.id);
    for (const name of ["Delivery", "Existing"]) store.setBotsSection([], name);
    store.patchBot(chief.id, { managedSections: ["Delivery"] });
    const changes: string[] = [];
    store.onChange(change => { changes.push(change.type); });
    expect(store.changeEmptySection("Delivery", "Delivery")).toBeUndefined();
    expect(store.changeEmptySection("Delivery", "Existing")).toContain("already exists");
    expect(changes).toEqual([]);
    expect(chief.managedSections).toEqual(["Delivery"]);
    expect(new Store(selection).bot(chief.id)?.managedSections).toEqual(["Delivery"]);
  });

  it("does not free a team name when its grant revocation cannot persist", () => {
    const store = new Store(selection);
    const chief = store.createBot({ section: "Office" });
    store.setPrimaryBot(chief.id);
    store.setBotsSection([], "Delivery");
    store.patchBot(chief.id, { managedSections: ["Delivery"] });
    (store as unknown as { saveBots: () => void }).saveBots = () => { throw new Error("disk unavailable"); };
    expect(() => store.changeEmptySection("Delivery", null)).toThrow("disk unavailable");
    expect(store.sections).toContain("Delivery");
    expect(chief.managedSections).toEqual(["Delivery"]);
    expect(new Store(selection).sections).toContain("Delivery");
  });

  it("rejects unavailable section assignments without changing bots; Primary Bots of two people may share a team", () => {
    const store = new Store(selection);
    const incumbent = store.createBot({ section: "Launch" });
    const incoming = store.createBot({ section: "Research", ownerUserId: "ada" });
    const teammate = store.createBot({ section: "Personal" });
    const hidden = store.createBot({ section: "Private" });
    store.setPrimaryBot(incumbent.id);
    store.setPrimaryBot(incoming.id);
    store.patchBot(hidden.id, { hidden: true });

    const snapshot = () => store.bots.map((bot) => ({
      id: bot.id,
      section: bot.section,
      chief: bot.chiefOfStaff,
    }));
    const before = snapshot();

    expect(store.setBotsSection([teammate.id, "missing"], "Launch"))
      .toEqual({ ok: false, reason: "unavailable" });
    expect(store.setBotsSection([teammate.id, hidden.id], "Launch"))
      .toEqual({ ok: false, reason: "unavailable" });
    expect(snapshot()).toEqual(before);
    expect(store.setBotsSection([incoming.id, teammate.id], "Launch").ok).toBe(true);

    const reloaded = new Store(selection);
    expect(reloaded.bot(incumbent.id)).toMatchObject({ section: "Launch", chiefOfStaff: true });
    expect(reloaded.bot(incoming.id)).toMatchObject({ section: "Launch", chiefOfStaff: true });
    expect(reloaded.bot(teammate.id)?.section).toBe("Launch");
    expect(Boolean(reloaded.bot(teammate.id)?.chiefOfStaff)).toBe(false);
  });

  it("does not change memory or emit section updates when the atomic write fails", () => {
    const store = new Store(selection);
    const bot = store.createBot({ section: "Original" });
    const changes: string[] = [];
    store.onChange((change) => {
      if (change.type === "bot") changes.push(change.botId);
    });
    (store as unknown as { saveBots: (bots?: BotRecord[]) => void }).saveBots = () => {
      throw new Error("disk unavailable");
    };

    expect(() => store.setBotsSection([bot.id], "Research")).toThrow("disk unavailable");
    expect(store.bot(bot.id)?.section).toBe("Original");
    expect(changes).toEqual([]);
  });

  it("patchMessage merges card patches and returns null for unknown ids", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const card = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "options",
      card: { title: "Quick question", subtitle: "", options: ["A", "B"] },
    });

    const patched = store.patchMessage(bot.threadId, card.id, {
      card: { ...card.card!, answered: "Work & projects" },
    });
    expect(patched?.card?.answered).toBe("Work & projects");
    expect(store.patchMessage(bot.threadId, "nope", {})).toBeNull();
  });

  it("keeps memory and SQLite pending when a card patch cannot persist", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const card = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "options",
      card: { title: "Quick question", subtitle: "", options: ["A", "B"] },
    });
    const update = vi.spyOn(mdb, "updateMessage").mockImplementationOnce(() => {
      throw new Error("simulated SQLite failure");
    });
    expect(() => store.patchMessage(bot.threadId, card.id, {
      card: { ...card.card!, answered: "allow" },
    })).toThrow("simulated SQLite failure");
    update.mockRestore();

    expect(store.messagesFor(bot.threadId).find((message) => message.id === card.id)?.card?.answered).toBeUndefined();
    expect(new Store(selection).messagesFor(bot.threadId).find((message) => message.id === card.id)?.card?.answered).toBeUndefined();
  });


  it("setResumeCursor persists per-instance continuations", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    store.setResumeCursor(bot.id, "claude", "sess-abc");
    store.setResumeCursor(bot.id, "codex", "thread-xyz");

    const reloaded = new Store(selection);
    expect(reloaded.bot(bot.id)?.resumeCursors).toEqual({ claude: "sess-abc", codex: "thread-xyz" });
  });

  it("seedIfEmpty creates exactly one starter bot, once", () => {
    const store = new Store(selection);
    store.seedIfEmpty();
    expect(store.bots).toHaveLength(1);
    store.seedIfEmpty();
    expect(store.bots).toHaveLength(1);

    const reloaded = new Store(selection);
    reloaded.seedIfEmpty();
    expect(reloaded.bots).toHaveLength(1);
  });

  it.each(["{truncated", "null", '{"id":"not-an-array"}'])("keeps an unreadable bots.json intact and refuses seed or writes: %s", (broken) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const original = new Store(selection);
      const bot = original.createBot({ name: "Keeper" });
      const file = join(DATA_DIR, "bots.json");
      flushOwnedFilesSync();
      const saved = savedRoster(DATA_DIR);
      writeFileSync(file, broken);
      const restored = new Store(selection);
      expect(restored.bots).toEqual([]);
      expect(restored.needsSeed()).toBe(false);
      restored.seedIfEmpty();
      expect(restored.bots).toEqual([]);
      expect(() => restored.createBot({ name: "Must not appear" })).toThrow(/Repair bots\.json/);
      expect(readFileSync(file, "utf8")).toBe(broken);
      expect(logged.mock.calls.flat().join("\n")).toMatch(/ignoring unreadable/);
      expect(logged.mock.calls.flat().join("\n")).not.toContain(broken);
      writeFileSync(file, saved);
      expect(new Store(selection).bot(bot.id)?.name).toBe("Keeper");
    } finally { logged.mockRestore(); }
  });

  it.each(["{truncated", "null", '{"id":"not-an-array"}'])("keeps an unreadable groups.json intact and refuses room writes: %s", (broken) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const original = new Store(selection);
      const bot = original.createBot({ name: "Host" });
      const room = original.createGroup("Launch", [bot.id], false);
      const file = join(DATA_DIR, "groups.json");
      flushOwnedFilesSync();
      const saved = readFileSync(file, "utf8");
      writeFileSync(file, broken);
      const restored = new Store(selection);
      expect(restored.groups).toEqual([]);
      expect(restored.bots.map((candidate) => candidate.id)).toEqual([bot.id]);
      expect(restored.bot(bot.id)?.name).toBe("Host");
      expect(() => restored.createGroup("Must not appear", [bot.id], false)).toThrow(/Repair groups\.json/);
      expect(readFileSync(file, "utf8")).toBe(broken);
      expect(logged.mock.calls.flat().join("\n")).toMatch(/ignoring unreadable/);
      expect(logged.mock.calls.flat().join("\n")).not.toContain(broken);
      writeFileSync(file, saved);
      expect(new Store(selection).group(room.id)?.name).toBe("Launch");
    } finally { logged.mockRestore(); }
  });

  it("chains appended messages and keeps the newest as active leaf", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const user = store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "hi" });

    const messages = store.messagesFor(bot.threadId);
    expect(messages).toHaveLength(3); // greeting, intro card (#1354), the user's line
    expect(user.parentId).toBe(messages[1].id); // follows the intro card
    expect(store.activeLeaf(bot.threadId)).toBe(user.id);
    expect(store.activePath(bot.threadId).map((m) => m.id)).toEqual(messages.map((m) => m.id));
  });

  it("branchMessage forks at the edited message and hides the old tail", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const original = store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "v1" });
    const reply = store.appendMessage(bot.threadId, { role: "bot", kind: "text", text: "answer to v1" });
    const events: Array<Record<string, unknown>> = [];
    store.onChange((e) => events.push(e as unknown as Record<string, unknown>));

    const edited = store.branchMessage(bot.threadId, original.id, "v2")!;
    expect(edited.parentId).toBe(original.parentId); // sibling, not child
    expect(store.activeLeaf(bot.threadId)).toBe(edited.id);
    // Clients learn the new leaf from a thread frame, right after the
    // message: a branched message does not chain onto their current leaf,
    // so without this frame the edit stays hidden until the reply's
    // snapshot lands. The order matters — the leaf must name a message
    // the client already has.
    expect(events.filter((e) => e.type === "message" || e.type === "thread")).toEqual([
      { type: "message", threadId: bot.threadId, message: edited },
      { type: "thread", threadId: bot.threadId, activeLeafId: edited.id },
    ]);

    const path = store.activePath(bot.threadId);
    expect(path.map((m) => m.text)).toContain("v2");
    expect(path.map((m) => m.text)).not.toContain("v1");
    expect(path.map((m) => m.id)).not.toContain(reply.id);
    // the abandoned branch still exists in the tree
    expect(store.messagesFor(bot.threadId).map((m) => m.id)).toContain(original.id);

    expect(store.branchMessage(bot.threadId, "nope", "x")).toBeNull();
  });

  it("branchMessage tells clients to show the fork, keeping the edit's sendId", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const original = store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "v1" });
    store.appendMessage(bot.threadId, { role: "bot", kind: "text", text: "answer to v1" });
    const changes: Array<{ type: string; activeLeafId?: string; messageId?: string }> = [];
    store.onChange((change) => {
      if (change.type === "message") changes.push({ type: "message", messageId: change.message.id });
      if (change.type === "thread") changes.push({ type: "thread", activeLeafId: change.activeLeafId });
    });

    const edited = store.branchMessage(bot.threadId, original.id, "v2", "edit-send-id", undefined, { cardId: "c_1", draftSql: "select 1" })!;
    expect(edited.sendId).toBe("edit-send-id");
    // a rerun keeps the Data context its words were sent with, as its own field
    expect(edited.dataContext).toEqual({ cardId: "c_1", draftSql: "select 1" });
    expect(edited.text).toBe("v2");
    // a fork is a sibling, not a child of the visible leaf, so the message
    // frame alone never moves a client's leaf: the thread frame must follow
    expect(changes).toEqual([
      { type: "message", messageId: edited.id },
      { type: "thread", activeLeafId: edited.id },
    ]);
  });

  it("setActiveLeaf switches branches and descends to the newest leaf", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const original = store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "v1" });
    const reply = store.appendMessage(bot.threadId, { role: "bot", kind: "text", text: "answer to v1" });
    store.branchMessage(bot.threadId, original.id, "v2");
    store.appendMessage(bot.threadId, { role: "bot", kind: "text", text: "answer to v2" });

    // back to the original branch: the leaf is v1's reply, not v1 itself
    expect(store.setActiveLeaf(bot.threadId, original.id)).toBe(reply.id);
    const path = store.activePath(bot.threadId);
    expect(path.map((m) => m.text)).toContain("v1");
    expect(path.map((m) => m.text)).not.toContain("v2");

    expect(store.setActiveLeaf(bot.threadId, "nope")).toBeNull();
  });

  it("persists the branch tree and active leaf across a restart", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const original = store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "v1" });
    const edited = store.branchMessage(bot.threadId, original.id, "v2")!;

    const reloaded = new Store(selection);
    expect(reloaded.activeLeaf(bot.threadId)).toBe(edited.id);
    expect(reloaded.messagesFor(bot.threadId).map((m) => m.text)).toContain("v1");
    expect(reloaded.activePath(bot.threadId).map((m) => m.text)).not.toContain("v1");
  });


  it("loads an empty in-memory roster from a corrupt bots.json without overwriting it", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const store = new Store(selection);
      store.createBot();
      const broken = "{not json";
      writeFileSync(join(DATA_DIR, "bots.json"), broken);

      const reloaded = new Store(selection);
      expect(reloaded.bots).toEqual([]);
      expect(reloaded.needsSeed()).toBe(false);
      expect(readFileSync(join(DATA_DIR, "bots.json"), "utf8")).toBe(broken);
      expect(logged.mock.calls.flat().join("\n")).toMatch(/ignoring unreadable/);
    } finally { logged.mockRestore(); }
  });

  it("busy is wiped even when bots.json says otherwise", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    flushOwnedFilesSync();
    const raw: BotRecord[] = JSON.parse(savedRoster(DATA_DIR));
    raw.find((b) => b.id === bot.id)!.busy = true;
    writeFileSync(join(DATA_DIR, "bots.json"), JSON.stringify(raw));

    const reloaded = new Store(selection);
    expect(reloaded.bot(bot.id)?.busy).toBe(false);
  });
  it("createBot with seedMessages:false starts with an empty transcript", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Imported" }, { seedMessages: false });
    expect(store.messagesFor(bot.threadId)).toHaveLength(0);
  });


  it("deleteBot removes the bot and its durable transcript", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const skillState = join(DATA_DIR, "skill-state", bot.id);
    mkdirSync(skillState, { recursive: true });
    writeFileSync(join(skillState, "staged.json"), '{"writes":{}}');
    // the transcript is durable — a fresh Store sees the seeded messages
    expect(new Store(selection).messagesFor(bot.threadId).length).toBeGreaterThan(0);

    expect(store.deleteBot(bot.id)).toBe(true);
    expect(store.bot(bot.id)).toBeNull();
    expect(new Store(selection).messagesFor(bot.threadId)).toHaveLength(0);
    expect(existsSync(skillState)).toBe(false);
    expect(store.deleteBot(bot.id)).toBe(false);
  });
  it("migrates a pre-branching flat transcript file", () => {
    const store = new Store(selection);
    // seedMessages:false — a legacy-era thread has its history ONLY in the
    // JSON file; any DB rows would (correctly) take precedence over it
    const bot = store.createBot({}, { seedMessages: false });
    const legacy = [
      { id: "m1", role: "bot", kind: "text", text: "hello", at: 1 },
      { id: "m2", role: "user", kind: "text", text: "hi", at: 2 },
    ];
    writeFileSync(join(DATA_DIR, `messages-${bot.threadId}.json`), JSON.stringify(legacy));

    const reloaded = new Store(selection);
    const messages = reloaded.messagesFor(bot.threadId);
    expect(messages.map((m) => m.parentId)).toEqual([null, "m1"]);
    expect(reloaded.activeLeaf(bot.threadId)).toBe("m2");
    expect(reloaded.activePath(bot.threadId).map((m) => m.id)).toEqual(["m1", "m2"]);
  });
});

describe("Store change stream", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  const record = (store: Store) => {
    const events: Array<Record<string, unknown>> = [];
    store.onChange((e) => events.push(e as unknown as Record<string, unknown>));
    return events;
  };

  it("emits once per write, after the write, with the record it wrote", () => {
    const store = new Store(selection);
    // no first-run quiz: a user append is exactly one write
    const bot = store.createBot({ name: "Quiet" }, { seedMessages: false });
    const events = record(store);
    const m = store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "hi" });
    expect(events).toEqual([{ type: "message", threadId: bot.threadId, message: m }]);
    // the emitted record is the stored one (redacted, id'd) — not the input
    expect(store.messagesFor(bot.threadId).at(-1)).toBe(m);
  });

  it("emits a card patch after a user message hides an open options card", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    // The seeded intro card (#1354) is dismissed by the first thing the person says.
    store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "past the intro" });
    const quiz = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "options",
      card: { title: "Quick question", subtitle: "", options: ["A", "B"] },
    });
    const events = record(store);
    const m = store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "hi" });
    expect(events.map((event) => event.type)).toEqual(["message", "message.patch"]);
    expect(events[0]).toEqual({ type: "message", threadId: bot.threadId, message: m });
    expect(events[1]).toMatchObject({
      type: "message.patch",
      threadId: bot.threadId,
      message: { id: quiz.id, card: { dismissed: true } },
    });
  });

  it("announces a new bot before its greeting", () => {
    const store = new Store(selection);
    const events = record(store);
    const bot = store.createBot();
    // the greeting, then the intro card (#1354)
    expect(events.map((event) => event.type)).toEqual(["bot", "message", "message"]);
    expect(events[0]).toEqual({ type: "bot", botId: bot.id });
    expect(events.slice(1).every((event) => event.threadId === bot.threadId)).toBe(true);
  });

  it("every message-tree write emits a message or thread event", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const first = store.appendMessage(bot.threadId, { role: "user", kind: "text", text: "a" });
    const events = record(store);
    store.patchMessage(bot.threadId, first.id, { text: "a2" });
    store.branchMessage(bot.threadId, first.id, "b");
    store.setActiveLeaf(bot.threadId, first.id);
    store.reactToMessage(bot.threadId, first.id, "👍", { id: "user", kind: "person", name: "" });
    // branchMessage emits message THEN thread (the fork moves the leaf to the
    // new message); setActiveLeaf emits thread naming the version switched to;
    // a reaction is a patch. Both leaf ids are asserted exactly: a frame that
    // merely carries "some leaf" is what let the old branch keep rendering.
    expect(events.map((e) => e.type)).toEqual(["message.patch", "message", "thread", "thread", "message.patch"]);
    expect(events[2]).toMatchObject({ type: "thread", threadId: bot.threadId, activeLeafId: (events[1] as any).message.id });
    expect(events[3]).toMatchObject({ type: "thread", threadId: bot.threadId, activeLeafId: first.id });
  });

  it("announces screen frames whose pixels are pruned", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const first = store.appendMessage(bot.threadId, { role: "bot", kind: "screen", png: "frame-1" });
    for (let i = 2; i <= 4; i += 1) {
      store.appendMessage(bot.threadId, { role: "bot", kind: "screen", png: `frame-${i}` });
    }
    const events = record(store);
    const newest = store.appendMessage(bot.threadId, { role: "bot", kind: "screen", png: "frame-5" });
    expect(events).toEqual([
      { type: "message.patch", threadId: bot.threadId, message: { ...first, png: undefined } },
      { type: "message", threadId: bot.threadId, message: newest },
    ]);
  });

  it("never lets final-capture rows take an asked screenshot's pixels", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const asked = store.appendMessage(bot.threadId, { role: "bot", kind: "screen", requested: true, png: "asked" });
    const rows = [1, 2, 3, 4, 5].map((i) => store.appendMessage(bot.threadId, { role: "bot", kind: "screen", finalCapture: true, png: `final-${i}` }));
    const kept = new Map(new Store(selection).messagesFor(bot.threadId).map((m) => [m.id, m.png]));
    expect(kept.get(asked.id)).toBe("asked");
    // the rows still have a limit of their own
    expect(rows.map((row) => kept.get(row.id))).toEqual([undefined, "final-2", "final-3", "final-4", "final-5"]);
  });

  it("createTask records which bot opened a thread, and the record survives a reload", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const opener = store.createBot();
    const own = store.createTask(bot.id, "By a person")!;
    expect(own).not.toHaveProperty("openedBy");
    const opened = store.createTask(bot.id, "By a bot", false, undefined, { botId: opener.id, name: opener.name, at: 7 })!;
    expect(opened.openedBy).toEqual({ botId: opener.id, name: opener.name, at: 7 });
    // a bot must never move what the person is looking at
    expect(store.bot(bot.id)!.threadId).toBe(own.threadId);
    // the handoff id arrives after the thread exists (it needs the thread id)
    expect(store.setTaskOpenedBy(bot.id, opened.threadId, { botId: opener.id, name: opener.name, delegationId: "d-1", at: 7 })!.openedBy)
      .toEqual({ botId: opener.id, name: opener.name, delegationId: "d-1", at: 7 });
    expect(store.setTaskOpenedBy(bot.id, "no-such-thread", { botId: opener.id, name: opener.name, at: 7 })).toBeNull();
    const reloaded = new Store(selection);
    expect(reloaded.taskByThread(bot.id, opened.threadId)?.openedBy).toEqual({ botId: opener.id, name: opener.name, delegationId: "d-1", at: 7 });
    expect(reloaded.taskByThread(bot.id, own.threadId)).not.toHaveProperty("openedBy");
  });

  it("first-message titling preserves peer provenance and a person's rename", () => {
    const store = new Store(selection);
    const recipient = store.createBot({ name: "Scout" });
    const sender = store.createBot({ name: "Clive" });
    const brief = "Verify the export";
    const row = store.createTask(recipient.id, undefined, false, undefined, { botId: sender.id, name: sender.name, kind: "work", at: 10 })!;
    store.appendMessage(row.threadId, { role: "bot", kind: "text", text: `@Scout ${brief}`, at: 1_000 });
    const titled = store.titleTaskFromFirstMessage(recipient.id, `@Scout ${brief}`, row.threadId);
    expect(titled?.title).toBe(`@Scout ${brief}`);
    expect(titled?.openedBy?.botId).toBe(sender.id);
    store.renameTask(recipient.id, row.threadId, "Export verification");
    expect(store.retitleTask(recipient.id, row.threadId, `@Scout ${brief}`, "Late title")).toBeNull();
  });

  it("channel first-message titling reports the row it named, and a late retitle cannot undo a rename", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Scout" });
    const group = store.createGroup("Ops", [bot.id])!;
    const task = store.activeGroupTask(group.id)!;
    const titled = store.titleGroupTaskFromFirstMessage(group.id, "Audit the payroll", task.threadId);
    expect(titled?.threadId).toBe(task.threadId);
    expect(titled?.title).toBe("Audit the payroll");
    // a person's rename wins over anything generated later
    store.renameGroupTask(group.id, task.threadId, "Payroll audit");
    expect(store.retitleGroupTask(group.id, task.threadId, "Audit the payroll", "Payroll checks")).toBeNull();
    expect(store.activeGroupTask(group.id)!.title).toBe("Payroll audit");
    // and where nothing intervened, the generated title lands once — a
    // second answer aimed at the same snippet finds nothing to replace
    const fresh = store.createGroupTask(group.id)!.threadId;
    const freshSnippet = store.titleGroupTaskFromFirstMessage(group.id, "Draft the announcement", fresh)!.title;
    expect(store.retitleGroupTask(group.id, fresh, freshSnippet, "Draft announcement")).toMatchObject({ threadId: fresh });
    expect(store.retitleGroupTask(group.id, fresh, freshSnippet, "A second opinion")).toBeNull();
    expect(store.groupTaskByThread(group.id, fresh)!.title).toBe("Draft announcement");
  });

  it("loading collapses the duplicate live pair rows an older server minted, and a second load changes nothing", () => {
    const store = new Store(selection);
    const recipient = store.createBot({ name: "Scout" });
    const sender = store.createBot({ name: "Clive" });
    const older = store.createTask(recipient.id, "@Clive", false, undefined, { botId: sender.id, name: "Clive", kind: "pair", at: 1_000 })!;
    const olderAt = older.openedBy!.at;
    store.appendMessage(older.threadId, { role: "bot", kind: "text", text: "the predecessor's job", at: 1_000 });
    store.deleteBot(sender.id);
    const recreated = store.createBot({ name: "Clive" });
    // what a pre-fix server left behind: a second live pair row for the
    // new id while the predecessor's dangles live beside it
    const newer = store.createTask(recipient.id, "@Clive", false, undefined, { botId: recreated.id, name: "Clive", kind: "pair", at: 2_000 })!;
    const reloaded = new Store(selection);
    const kept = reloaded.taskByThread(recipient.id, newer.threadId)!;
    // the row the resolver favors survives; the twin is demoted to a
    // closed plain thread — history kept, never deleted, never re-adopted
    expect(kept.threadId).toBe(newer.threadId);
    const demoted = reloaded.taskByThread(recipient.id, older.threadId)!;
    expect(demoted.openedBy).toEqual({ botId: sender.id, name: "Clive", at: olderAt });
    expect(demoted.closedBy).toMatchObject({ botId: recreated.id, name: "Clive" });
    expect(reloaded.messagesFor(older.threadId).at(-1)?.text).toBe("the predecessor's job");
    expect(reloaded.tasks(recipient.id).filter((task) => task.openedBy?.kind === "pair")).toHaveLength(1);
    // idempotent: with the invariant restored, a second load touches nothing
    const again = new Store(selection);
    expect(again.taskByThread(recipient.id, older.threadId)).toEqual(demoted);
    expect(again.taskByThread(recipient.id, newer.threadId)!.openedBy).toEqual({ botId: recreated.id, name: "Clive", kind: "pair", at: 2_000 });
    expect(again.tasks(recipient.id).filter((task) => task.openedBy?.kind === "pair")).toHaveLength(1);
  });

  it("setTaskClosedBy stamps who closed a thread, survives a reload, and null reopens it", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const closer = store.createBot();
    const task = store.createTask(bot.id, "Helper")!;
    expect(task).not.toHaveProperty("closedBy");
    store.setTaskActivity(bot.id, task.threadId, "working");
    expect(store.bot(bot.id)?.busy).toBe(true);
    expect(store.setTaskClosedBy(bot.id, task.threadId, { botId: closer.id, name: closer.name, at: 9 })!.closedBy)
      .toEqual({ botId: closer.id, name: closer.name, at: 9 });
    // #5011: closing clears the activity that the working indicator reads.
    expect(store.taskByThread(bot.id, task.threadId)).toMatchObject({ activity: "idle", busy: false });
    expect(store.bot(bot.id)?.activity).toBe("idle");
    expect(store.bot(bot.id)?.busy).toBe(false);
    expect(store.setTaskClosedBy(bot.id, "no-such-thread", { botId: closer.id, name: closer.name, at: 9 })).toBeNull();
    expect(new Store(selection).taskByThread(bot.id, task.threadId)?.closedBy).toEqual({ botId: closer.id, name: closer.name, at: 9 });
    // the person picking the thread back up clears the stamp entirely
    expect(store.setTaskClosedBy(bot.id, task.threadId, null)).not.toHaveProperty("closedBy");
    expect(new Store(selection).taskByThread(bot.id, task.threadId)).not.toHaveProperty("closedBy");
    // the HTTP task PATCH cannot forge or clear it
    expect(store.patchTask(bot.id, task.threadId, { closedBy: { botId: closer.id, name: closer.name, at: 1 } } as never)).not.toHaveProperty("closedBy");
  });

  it("every bot write emits a bot event carrying only the id (the wire shape is the caller's)", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const events = record(store);
    store.patchBot(bot.id, { name: "Zed" });
    store.createTask(bot.id, "t2");
    store.switchTask(bot.id, bot.threadId);
    store.renameTask(bot.id, bot.threadId, "renamed");
    store.setResumeCursor(bot.id, "claude", "s1", bot.threadId);
    store.pinTaskCwd(bot.id, bot.threadId, "/private/workspace");
    store.addTaskUsage(bot.id, bot.threadId, { input: 10, output: 5, costUsd: null });
    expect(events.every((e) => e.type === "bot" && e.botId === bot.id)).toBe(true);
    expect(events).toHaveLength(7);
    store.deleteBot(bot.id);
    expect(events).toContainEqual({ type: "thread.deleted", threadId: bot.threadId });
    expect(events[7]).toEqual({ type: "bot.deleted", botId: bot.id });
    expect(events.at(-1)).toEqual({ type: "bot.erased", botId: bot.id });
  });

  it("group writes emit group events; a listener that throws never breaks the write", () => {
    const store = new Store(selection);
    const a = store.createBot();
    const b = store.createBot();
    const events = record(store);
    store.onChange(() => {
      throw new Error("bad listener");
    });
    const g = store.createGroup("ops", [a.id, b.id]);
    store.patchGroup(g.id, { unread: true });
    expect(events.map((e) => e.type)).toEqual(["group", "group"]);
    expect(store.group(g.id)?.unread).toBe(true);
    store.deleteGroup(g.id);
    expect(events).toContainEqual({ type: "thread.deleted", threadId: g.threadId });
    expect(events.at(-1)).toEqual({ type: "group.deleted", groupId: g.id });
  });

  it("delivers each change to the listener snapshot captured before emission", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const seen: string[] = [];
    let removeSecond = () => {};
    store.onChange(() => {
      seen.push("first");
      removeSecond();
      store.onChange(() => seen.push("late"));
    });
    removeSecond = store.onChange(() => seen.push("second"));

    store.patchBot(bot.id, { name: "Snapshot" });

    expect(seen).toEqual(["first", "second"]);
  });

  it("unsubscribe stops delivery", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const seen: unknown[] = [];
    const off = store.onChange((e) => seen.push(e));
    off();
    store.patchBot(bot.id, { name: "x" });
    expect(seen).toEqual([]);
  });
});

describe("Store bot activity state", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it("derives busy from activity, so every existing busy reader keeps working", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    expect(bot.activity ?? "idle").toBe("idle");
    expect(Boolean(bot.busy)).toBe(false);
    for (const [state, busy] of [
      ["working", true],
      ["waiting-on-you", true],
      ["no-signal", true],
      ["idle", false],
      ["dead", false],
    ] as const) {
      store.setActivity(bot.id, state);
      expect(store.bot(bot.id)?.activity).toBe(state);
      expect(Boolean(store.bot(bot.id)?.busy)).toBe(busy);
    }
  });

  it("emits a bot change per transition and skips a no-op", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const seen: string[] = [];
    store.onChange((c) => seen.push(c.type));
    store.setActivity(bot.id, "working");
    store.setActivity(bot.id, "working");
    store.setActivity(bot.id, "idle");
    expect(seen).toEqual(["bot", "bot"]);
  });

  it("neither activity nor busy survives a restart", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    store.setActivity(bot.id, "waiting-on-you");
    const again = new Store(selection);
    expect(again.bot(bot.id)?.activity).toBe("idle");
    expect(Boolean(again.bot(bot.id)?.busy)).toBe(false);
  });
});

describe("Store redacts bot-authored secrets on write", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it("masks a key in bot text, tools and cards — but never in what the user typed", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const key = `sk-ant-api03-${"abcdefghijklmnopqrstuvwxyz0123456789"}`;
    const reply = store.appendMessage(bot.threadId, { role: "bot", kind: "text", text: `Your key is ${key}` });
    expect(reply.text).not.toContain(key);
    expect(reply.text).toContain("«redacted");
    const chip = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "activity",
      tool: { name: `Bash: export TOKEN=${key}`, ok: true, summary: `export TOKEN=${key}` },
      dataResult: { botId: bot.id, cardId: "c_1", title: `Revenue ${key}`, kind: "table", sql: `SELECT '${key}' AS token` },
    });
    expect(chip.tool?.name).not.toContain(key);
    expect(chip.tool?.summary).not.toContain(key);
    expect(chip.tool?.summary).toContain("«redacted");
    expect(chip.dataResult?.title).not.toContain(key);
    expect(chip.dataResult?.title).toContain("«redacted");
    expect(chip.dataResult?.sql).not.toContain(key);
    expect(chip.dataResult?.sql).toContain("«redacted");
    const card = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "options",
      card: { title: "Run this?", summary: `curl -H "Authorization: Bearer ${key}"`, held: `Blocked ${key}`, options: [], requestId: "r1", tool: "Bash" } as never,
    });
    expect((card.card as { summary?: string }).summary).not.toContain(key);
    expect(card.card?.held).not.toContain(key);
    const routineCard = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "options",
      card: {
        title: "Confirm routine",
        subtitle: "Every morning",
        options: ["Confirm", "Cancel"],
        requestId: "routine-request",
        tool: "schedule_routine",
        routineRequest: {
          version: 1,
          requestId: "routine-request",
          botId: bot.id,
          threadId: bot.threadId,
          createdAt: 1,
          operation: {
            action: "create",
            routine: {
              name: `Use ${key}`,
              instructions: `Send a request with ${key}`,
              schedule: { type: "daily", time: "09:00", weekdays: [1] },
              runOn: "maus",
              durationMinutes: 30,
            },
          },
        },
      },
    });
    expect(routineCard.card?.routineRequest?.operation.action).toBe("create");
    if (routineCard.card?.routineRequest?.operation.action !== "create") throw new Error("missing routine payload");
    expect(routineCard.card.routineRequest.operation.routine.name).not.toContain(key);
    expect(routineCard.card.routineRequest.operation.routine.instructions).not.toContain(key);
    const profileCard = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "options",
      card: {
        title: "Update profile?",
        subtitle: "Why: because you asked",
        options: ["Confirm", "Cancel"],
        requestId: "profile-request",
        tool: "update_profile",
        profileRequest: {
          version: 1,
          requestId: "profile-request",
          botId: bot.id,
          threadId: bot.threadId,
          targetBotId: bot.id,
          targetName: `Scout ${key}`,
          createdAt: 1,
          reason: `because you asked about ${key}`,
          changes: { name: "Kiwi" },
          before: { name: "Scout", soul: `token ${key}` },
          expectedRevision: "r",
        },
      },
    });
    expect(profileCard.card?.profileRequest?.targetName).not.toContain(key);
    expect(profileCard.card?.profileRequest?.reason).not.toContain(key);
    expect(profileCard.card?.profileRequest?.before.soul).not.toContain(key);
    const skillCard = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "options",
      card: {
        title: "Enable learned skill?",
        subtitle: "Review it first",
        options: ["Enable", "Dismiss"],
        requestId: "skill-request",
        tool: "stage_skill",
        skillRequest: {
          version: 1,
          requestId: "skill-request",
          botId: bot.id,
          threadId: bot.threadId,
          stagedId: "staged-1",
          action: "create",
          name: "safe-skill",
          gist: `Uses ${key}`,
          source: `learn:${key}`,
          preview: `---\nname: safe-skill\ndescription: Uses ${key}.\n---\n`,
          sha256: "0".repeat(64),
          warnings: [`Found ${key}`],
          createdAt: 1,
        },
      },
    });
    expect(skillCard.card?.skillRequest?.gist).not.toContain(key);
    expect(skillCard.card?.skillRequest?.source).not.toContain(key);
    expect(skillCard.card?.skillRequest?.preview).not.toContain(key);
    expect(skillCard.card?.skillRequest?.sha256).toBeUndefined();
    expect(skillCard.card?.skillRequest?.warnings.join(" ")).not.toContain(key);

    const reviewedPreview = "---\nname: reviewed-skill\ndescription: Already scrubbed.\n---\n";
    const reviewedSha256 = createHash("sha256").update(reviewedPreview).digest("hex");
    const reviewedSkillCard = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "options",
      card: {
        title: "Enable reviewed skill?",
        subtitle: "Review it first",
        options: ["Enable", "Deny"],
        requestId: "reviewed-skill-request",
        tool: "stage_skill",
        skillRequest: {
          version: 1,
          requestId: "reviewed-skill-request",
          botId: bot.id,
          threadId: bot.threadId,
          stagedId: "staged-2",
          action: "create",
          name: "reviewed-skill",
          gist: "Already scrubbed.",
          source: "learn:reviewed-skill",
          preview: reviewedPreview,
          sha256: reviewedSha256,
          warnings: [],
          createdAt: 2,
        },
      },
    });
    expect(reviewedSkillCard.card?.skillRequest?.preview).toBe(reviewedPreview);
    expect(reviewedSkillCard.card?.skillRequest?.sha256).toBe(reviewedSha256);
    const runCard = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "routine.run",
      text: `Routine ${key} completed`,
      routineRun: {
        runId: "run-1",
        routineId: "routine-1",
        routineName: `Report ${key}`,
        status: "completed",
        executionThreadId: "execution-1",
        summary: `Finished with ${key}`,
        error: `Ignored ${key}`,
      },
    });
    expect(runCard.routineRun?.routineName).not.toContain(key);
    expect(runCard.routineRun?.summary).not.toContain(key);
    expect(runCard.routineRun?.error).not.toContain(key);
    const secretCard = store.appendMessage(bot.threadId, {
      role: "bot",
      kind: "secret",
      secret: {
        target: "xaiApiKey",
        label: "xAI API key",
        description: `The agent accidentally included ${key}`,
        placeholder: "xai-…",
        helpUrl: "https://console.x.ai/",
        requestKey: "credential-request",
      },
    });
    expect(secretCard.secret?.description).not.toContain(key);
    // the user's own words are theirs
    const mine = store.appendMessage(bot.threadId, { role: "user", kind: "text", text: `use ${key} for the api` });
    expect(mine.text).toContain(key);
    // and the stored copy is what was masked, not just the returned one
    const again = new Store(selection);
    expect(again.messagesFor(bot.threadId).find((m) => m.id === reply.id)?.text).not.toContain(key);
  });
});

describe("Store task usage", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it("banks each turn's tokens and cost on the task, counting turns", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    expect(store.addTaskUsage(bot.id, bot.threadId, { input: 100, output: 20, costUsd: 0.01 })).toMatchObject({
      input: 100,
      output: 20,
      costUsd: 0.01,
      turns: 1,
    });
    expect(store.addTaskUsage(bot.id, bot.threadId, { input: 50, output: 5, costUsd: 0.005 })).toMatchObject({
      input: 150,
      output: 25,
      costUsd: 0.015,
      turns: 2,
    });
    expect(store.taskByThread(bot.id, bot.threadId)?.usage).toMatchObject({ input: 150, output: 25, costUsd: 0.015, turns: 2 });
  });

  it("keeps cost null until some turn reports one, then sums only reported costs", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    expect(store.addTaskUsage(bot.id, bot.threadId, { input: 10, output: 1, costUsd: null })?.costUsd).toBeNull();
    expect(store.addTaskUsage(bot.id, bot.threadId, { input: 10, output: 1, costUsd: 0.02 })?.costUsd).toBe(0.02);
    expect(store.addTaskUsage(bot.id, bot.threadId, { input: 10, output: 1, costUsd: null })?.costUsd).toBe(0.02);
  });

  it("counts a turn that reported no tokens at all", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    expect(store.addTaskUsage(bot.id, bot.threadId, { costUsd: null })).toMatchObject({ input: 0, output: 0, costUsd: null, turns: 1 });
  });

  it("ignores an unknown task", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    expect(store.addTaskUsage(bot.id, "nope", { input: 1, output: 1, costUsd: null })).toBeNull();
  });
});

describe("Store askedAt from before builds kept it", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  // Builds before askedAt kept where a person wrote only in transcripts.
  it("fills a thread's askedAt from the newest line a person sent there, once per data directory", () => {
    const store = new Store(selection);
    const bot = store.createBot({ name: "Upgraded" });
    const first = bot.threadId;
    const later = store.createTask(bot.id, "Later")!.threadId;
    const run = store.createTask(bot.id, "Run")!.threadId;
    store.patchTask(bot.id, run, { routineRunId: "run-1" });
    const asked = store.appendMessage(first, { role: "user", kind: "text", text: "Good morning.", sendId: "send-1" });
    store.appendMessage(first, { role: "bot", kind: "text", text: "Morning!" });
    // A routine's prompt, and a hidden run's lines, are no one's words here.
    store.appendMessage(later, { role: "user", kind: "text", text: "Report this run's state." });
    store.appendMessage(run, { role: "user", kind: "text", text: "Go.", sendId: "send-2" });
    expect(existsSync(join(DATA_DIR, "asked-at-filled"))).toBe(true);
    rmSync(join(DATA_DIR, "asked-at-filled"));
    const upgraded = new Store(selection);
    expect(upgraded.taskByThread(bot.id, first)?.askedAt).toBe(asked.at);
    expect(upgraded.taskByThread(bot.id, later)).not.toHaveProperty("askedAt");
    expect(upgraded.taskByThread(bot.id, run)).not.toHaveProperty("askedAt");
    expect(toWireTask(upgraded.taskByThread(bot.id, first)!, selection())).not.toHaveProperty("askedAt");
    // Once: since then every person's line stamps its thread as it is
    // written (index.ts startTurn), so no later start reads a transcript.
    upgraded.appendMessage(later, { role: "user", kind: "text", text: "Hello.", sendId: "send-3" });
    expect(new Store(selection).taskByThread(bot.id, later)).not.toHaveProperty("askedAt");
  });
});

describe("Store task working folder", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it("follows the bot folder when the pinned folder is gone, and leaves a private conversation on its pin", () => {
    const root = mkdtempSync(join(tmpdir(), "task-pin-"));
    const first = join(root, "first");
    const next = join(root, "next");
    const own = join(root, "own");
    mkdirSync(first);
    mkdirSync(next);
    mkdirSync(own);
    try {
      const store = new Store(selection);
      const bot = store.createBot();
      store.patchBot(bot.id, { cwd: first });
      expect(store.pinTaskCwd(bot.id, bot.threadId)).toBe(first);
      rmSync(first, { recursive: true });
      store.patchBot(bot.id, { cwd: next });
      expect(store.pinTaskCwd(bot.id, bot.threadId)).toBe(next);
      const guest = store.createTask(bot.id, "guest")!;
      expect(store.pinTaskCwd(bot.id, guest.threadId, own, { privateOnly: true })).toBe(own);
      rmSync(own, { recursive: true });
      expect(store.pinTaskCwd(bot.id, guest.threadId, own, { privateOnly: true })).toBe(own);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("pins the bot's folder onto a task on its first turn, and never again", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    store.patchBot(bot.id, { cwd: "/tmp/project-a" });

    // first turn: nothing pinned yet → takes the bot's folder
    expect(store.pinTaskCwd(bot.id, bot.threadId)).toBe("/tmp/project-a");
    expect(store.taskByThread(bot.id, bot.threadId)?.cwd).toBe("/tmp/project-a");

    // the bot's folder moves on; this task stays where its session started
    store.patchBot(bot.id, { cwd: "/tmp/project-b" });
    expect(store.pinTaskCwd(bot.id, bot.threadId)).toBe("/tmp/project-a");

    // a new task starts in the bot's current folder
    const next = store.createTask(bot.id, "second")!;
    expect(store.pinTaskCwd(bot.id, next.threadId)).toBe("/tmp/project-b");
  });

  it("keeps a folder of the bot's connected computer beside the folder a turn runs in, never as it", () => {
    const store = new Store(selection);
    const bot = store.createBot({ cwd: "/tmp/on-this-server" });
    const shown = (threadId: string) => toWireTask(store.taskByThread(bot.id, threadId)!, bot.modelSelection).cwd;
    // one folder per bot: the computer's replaces this server's, and back
    store.patchBot(bot.id, { cwd: undefined, remoteCwd: "/home/ada/site" });
    const first = store.createTask(bot.id, "On the computer")!;
    expect(store.pinTaskCwd(bot.id, first.threadId, "/private/one")).toBe("/private/one");
    expect(store.taskByThread(bot.id, first.threadId)).toMatchObject({ cwd: "/private/one", remoteCwd: "/home/ada/site" });
    expect(shown(first.threadId)).toBe("/home/ada/site");
    store.patchBotProfile(bot.id, { cwd: "/tmp/on-this-server" });
    expect(bot.remoteCwd).toBeUndefined();
    // the conversation that started keeps its own, a new one takes the bot's
    expect(store.pinTaskCwd(bot.id, first.threadId, "/private/one")).toBe("/private/one");
    const second = store.createTask(bot.id, "Here")!;
    expect(store.pinTaskCwd(bot.id, second.threadId, "/private/two")).toBe("/tmp/on-this-server");
    expect(shown(second.threadId)).toBe("/tmp/on-this-server");
    // a conversation's own, chosen when it opens
    const own = store.createTask(bot.id, "Chosen", false, undefined, undefined, undefined, undefined, undefined, false, undefined, false, undefined, undefined, "C:\\work")!;
    expect(own.cwd).toBeUndefined();
    expect(shown(own.threadId)).toBe("C:\\work");
    expect(store.pinTaskCwd(bot.id, own.threadId, "/private/three")).toBe("/tmp/on-this-server");
    expect(shown(own.threadId)).toBe("C:\\work");
    // a confidential conversation works in its own folder only
    store.patchBot(bot.id, { cwd: undefined, remoteCwd: "/home/ada/site" });
    const secret = store.createTask(bot.id, "Private")!;
    expect(store.pinTaskCwd(bot.id, secret.threadId, "/private/four", { privateOnly: true })).toBe("/private/four");
    expect(store.taskByThread(bot.id, secret.threadId)?.remoteCwd).toBeUndefined();
  });

  it("persists a new task's explicit folder before its first turn without changing the bot default", () => {
    const store = new Store(selection);
    const bot = store.createBot({ cwd: "/tmp/default-project" });
    const task = store.createTask(bot.id, "Explicit project", true, undefined, undefined, undefined, undefined, undefined, false, "/tmp/chosen-project")!;
    expect(task.cwd).toBe("/tmp/chosen-project");
    expect(bot.cwd).toBe("/tmp/default-project");
    const reloaded = new Store(selection);
    reloaded.patchBot(bot.id, { cwd: "/tmp/later-project" });
    expect(reloaded.pinTaskCwd(bot.id, task.threadId)).toBe("/tmp/chosen-project");
    expect(reloaded.createTask(bot.id)?.cwd).toBeUndefined();
  });

  it("pins a private-only conversation to its own folder when it first runs, and never moves one that already ran elsewhere", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    store.patchBot(bot.id, { cwd: "/tmp/project-a" });
    const ran = bot.threadId;
    expect(store.pinTaskCwd(bot.id, ran, "/tmp/private-old")).toBe("/tmp/project-a");
    const fresh = store.createTask(bot.id, "fresh")!;
    expect(store.pinTaskCwd(bot.id, fresh.threadId, "/tmp/private-fresh", { privateOnly: true })).toBe("/tmp/private-fresh");
    // A conversation that already ran in the project folder stays there.
    expect(store.pinTaskCwd(bot.id, ran, "/tmp/private-old", { privateOnly: true })).toBe("/tmp/project-a");
    expect(store.taskByThread(bot.id, ran)?.cwd).toBe("/tmp/project-a");
  });

  it("pins the default (null) when the bot has no folder, so a later folder can't move a live session", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    expect(store.pinTaskCwd(bot.id, bot.threadId)).toBeNull();
    store.patchBot(bot.id, { cwd: "/tmp/project-a" });
    expect(store.pinTaskCwd(bot.id, bot.threadId)).toBeNull();
    expect(store.taskByThread(bot.id, bot.threadId)?.cwd).toBeNull();
  });

  it("pins a supplied private workspace when the bot has no custom folder", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    expect(store.pinTaskCwd(bot.id, bot.threadId, "/private/bot-workspace")).toBe("/private/bot-workspace");
    expect(store.taskByThread(bot.id, bot.threadId)?.cwd).toBe("/private/bot-workspace");
  });

  it("a legacy task that already has a session pins to the default, not the bot's new folder", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    // an older build ran turns here before folders existed
    store.setResumeCursor(bot.id, "claude", "sess-1", bot.threadId);
    store.patchBot(bot.id, { cwd: "/tmp/project-a" });
    expect(store.pinTaskCwd(bot.id, bot.threadId)).toBeNull();
  });
});

describe("Store room working folder", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it("pins the room's folder on its first turn, and never again", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const group = store.createGroup("Team", [bot.id]);
    store.patchGroup(group.id, { cwd: "/tmp/project-a" });

    // first turn: nothing pinned yet → takes the room's folder
    expect(store.pinGroupCwd(group.id)).toBe("/tmp/project-a");
    expect(store.group(group.id)?.pinnedCwd).toBe("/tmp/project-a");

    // the room's folder moves on; the thread stays where it started working
    store.patchGroup(group.id, { cwd: "/tmp/project-b" });
    expect(store.pinGroupCwd(group.id)).toBe("/tmp/project-a");

    // the pin is durable — a restart must not re-pin from the new folder
    const reloaded = new Store(selection);
    expect(reloaded.pinGroupCwd(group.id)).toBe("/tmp/project-a");
  });

  it("pins the default (null) when the room has no folder, so a later folder can't move a running room", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const group = store.createGroup("Team", [bot.id]);
    expect(store.pinGroupCwd(group.id)).toBeNull();
    store.patchGroup(group.id, { cwd: "/tmp/project-a" });
    expect(store.pinGroupCwd(group.id)).toBeNull();
    expect(store.group(group.id)?.pinnedCwd).toBeNull();
  });
});

describe("Store task working folder — cloud runs", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
  });
  it("a cloud run pins the default so the bot's host folder never shows for that task", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    store.patchBot(bot.id, { cwd: "/tmp/project-a" });
    expect(store.pinTaskCwd(bot.id, bot.threadId)).toBe("/tmp/project-a");
    expect(store.pinTaskCwd(bot.id, bot.threadId, undefined, { none: true })).toBeNull();
    expect(store.taskByThread(bot.id, bot.threadId)?.cwd).toBeNull();
    // and it stays pinned even if a host run follows
    expect(store.pinTaskCwd(bot.id, bot.threadId)).toBeNull();
  });
});

describe("soul", () => {
  beforeEach(() => {
    rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it("seeds an empty soul with its hash and writes the SOUL.md mirror on create", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    expect(bot.soul).toBe("");
    expect(bot.soulHash).toBe(soulHash(""));
    expect(readFileSync(soulFile(bot.id), "utf8")).toBe("");
  });

  it("setSoul rewrites the record, the hash, the mirror, and clears drift", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    store.patchBot(bot.id, { soulDrift: true });
    const updated = store.setSoul(bot.id, "Be brief.");
    expect(updated?.soul).toBe("Be brief.");
    expect(updated?.soulHash).toBe(soulHash("Be brief."));
    expect(updated?.soulDrift).toBe(false);
    expect(readFileSync(soulFile(bot.id), "utf8")).toBe("Be brief.");
    expect(store.setSoul("nope", "x")).toBeNull();
  });

  it("backfills old bots' mirrors before the first non-soul history change", async () => {
    const store = new Store(selection);
    const bot = store.createBot();
    flushOwnedFilesSync();
    const raw = JSON.parse(savedRoster(DATA_DIR)) as Record<string, unknown>[];
    for (const record of raw) {
      delete record.soul;
      delete record.soulHash;
    }
    writeFileSync(join(DATA_DIR, "bots.json"), JSON.stringify(raw));
    rmSync(join(DATA_DIR, "bots", bot.id), { recursive: true, force: true });
    const reloaded = new Store(selection);
    expect(reloaded.bot(bot.id)?.soul).toBe("");
    expect(reloaded.bot(bot.id)?.soulHash).toBe(soulHash(""));
    expect(readFileSync(soulFile(bot.id), "utf8")).toBe("");
    reloaded.patchBot(bot.id, { title: "Tracker" });
    recordProfileChange(bot.id, "user", "api", { title: "" }, { title: "Tracker" });
    await flushProfileHistory(bot.id);
    expect(readHistory(bot.id)).toMatchObject([{ field: "title", after: "Tracker" }]);
  });

  it("preserves externally edited mirrors on reload", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    store.setSoul(bot.id, "canonical");
    writeFileSync(soulFile(bot.id), "user edit");
    const reloaded = new Store(selection);
    expect(reloaded.bot(bot.id)?.soul).toBe("canonical");
    expect(readFileSync(soulFile(bot.id), "utf8")).toBe("user edit");
  });

  it("keeps all profile fields, the receipt and mirror unchanged when persistence fails", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const before = JSON.parse(JSON.stringify(bot));
    const save = vi.spyOn(store as unknown as { saveBots(bots: BotRecord[]): void }, "saveBots")
      .mockImplementationOnce(() => { throw new Error("disk full"); });
    expect(() => store.patchBotProfile(bot.id, { name: "Kiwi", soul: "new", lastProfileRequestId: "card" })).toThrow("disk full");
    expect(bot).toEqual(before);
    expect(readFileSync(soulFile(bot.id), "utf8")).toBe("");
    flushOwnedFilesSync();
    expect(JSON.parse(savedRoster(DATA_DIR))[0].name).toBe(before.name);
    save.mockRestore();
    const emit = vi.fn();
    store.onChange(emit);
    store.patchBotProfile(bot.id, { name: "Kiwi", soul: "new", lastProfileRequestId: "card" });
    expect(emit).toHaveBeenCalledTimes(1);
    expect(new Store(selection).bot(bot.id)).toMatchObject({ name: "Kiwi", soul: "new", lastProfileRequestId: "card" });
  });

  it("keeps runtime revocations effective in memory even when persistence fails", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    store.patchBot(bot.id, { browser: true });
    const save = vi.spyOn(store as unknown as { saveBots(bots: BotRecord[]): void }, "saveBots")
      .mockImplementationOnce(() => { throw new Error("disk full"); });
    expect(() => store.patchBot(bot.id, { browser: false })).toThrow("disk full");
    expect(bot.browser).toBe(false);
    save.mockRestore();
  });

  it("gives a teammate a restricted Chief's reviewed setup creates the Chief's own audience", () => {
    const store = new Store(selection);
    const chief = store.createBot({ name: "Board", section: "People", visibility: { people: ["hr@example.test"] } });
    store.patchBot(chief.id, { chiefOfStaff: true });
    const request: TeamSetupRequest = { version: 1, requestId: "setup-restricted", botId: chief.id, threadId: chief.threadId,
      reason: "Requested", createdAt: 1, requesterRevision: "fixture", newTeams: [], operations: [
        { action: "create", botId: "created-by-chief", threadId: "created-by-chief-thread", fields: { name: "Layoff Modeler", section: "People", modelSelection: selection() } },
      ] };
    store.applyTeamSetup(request);
    expect(new Store(selection).bot("created-by-chief")?.visibility).toEqual({ people: ["hr@example.test"] });
    expect(new Store(selection).bot("created-by-chief")).toMatchObject({ approvePeerComms: false });
    const open = new Store(selection);
    const everyoneChief = open.createBot({ name: "Ops", section: "Ops" });
    open.patchBot(everyoneChief.id, { chiefOfStaff: true });
    open.applyTeamSetup({ ...request, requestId: "setup-open", botId: everyoneChief.id, threadId: everyoneChief.threadId, operations: [
      { action: "create", botId: "created-open", threadId: "created-open-thread", fields: { name: "Helper", section: "Ops", modelSelection: selection() } },
    ] });
    expect(open.bot("created-open")?.visibility).toBeUndefined();
  });

  it("deleteBot removes the bot folder with the workspace", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    expect(existsSync(soulFile(bot.id))).toBe(true);
    store.deleteBot(bot.id);
    expect(existsSync(join(DATA_DIR, "bots", bot.id))).toBe(false);
  });

  it("deleteBot removes the memory journal, the memory index, and the in-memory baseline", async () => {
    resetMemoryJournalState();
    const store = new Store(selection);
    const bot = store.createBot();
    const other = store.createBot();
    journalMemoryWrite(bot.id, "memory/notes.md", "vendor list\n", { actor: "person", via: "ui" });
    journalMemoryWrite(other.id, "memory/notes.md", "other notes\n", { actor: "person", via: "ui" });
    await flushMemoryJournal(bot.id);
    await flushMemoryJournal(other.id);
    mdb.indexMemoryFile(bot.id, "memory/notes.md", "vendor list\n", { mtimeMs: 1, bytes: 12 });
    mdb.indexMemoryFile(other.id, "memory/notes.md", "other notes\n", { mtimeMs: 2, bytes: 12 });
    beginMemoryTurn(bot.id, bot.threadId);
    expect(endMemoryTurn(bot.threadId)).toEqual([]);
    expect(existsSync(journalFile(bot.id))).toBe(true);
    expect(mdb.indexedMemoryFiles(bot.id).map((file) => file.path)).toContain("memory/notes.md");

    expect(store.deleteBot(bot.id)).toBe(true);

    expect(existsSync(journalFile(bot.id))).toBe(false);
    expect(mdb.indexedMemoryFiles(bot.id)).toEqual([]);
    expect(mdb.recallMemory("vendor", bot.id)).toEqual([]);
    expect(existsSync(journalFile(other.id))).toBe(true);
    expect(mdb.indexedMemoryFiles(other.id).map((file) => file.path)).toEqual(["memory/notes.md"]);
    expect(mdb.recallMemory("notes", other.id).map((hit) => hit.file)).toEqual(["memory/notes.md"]);
    // a baseline left behind would journal the deleted files the next time a turn looked
    beginMemoryTurn(bot.id, "after-delete");
    expect(endMemoryTurn("after-delete")).toEqual([]);
    expect(existsSync(journalFile(bot.id))).toBe(false);

    mdb.closeMessageDb();
    const raw = new DatabaseSync(join(DATA_DIR, "messages.db"));
    try {
      expect(() => raw.exec("INSERT INTO memory_fts(memory_fts) VALUES('integrity-check')")).not.toThrow();
      const gone = raw.prepare("SELECT COUNT(*) AS n FROM memory_files WHERE bot_id = ?").get(bot.id) as { n: number };
      const kept = raw.prepare("SELECT COUNT(*) AS n FROM memory_files WHERE bot_id = ?").get(other.id) as { n: number };
      expect(gone.n).toBe(0);
      expect(kept.n).toBe(1);
    } finally {
      raw.close();
    }
  });

  it("reviewed setup freezes legacy thread settings and persists valid team grants and its receipt on reload", () => {
    const store = new Store(selection);
    const chief = store.createBot({ name: "Clive", section: "Operations" });
    const bot = store.createBot({ name: "Patch", section: "Operations" });
    store.patchBot(chief.id, { chiefOfStaff: true, managedSections: Array.from({ length: 99 }, (_, i) => `Team ${i}`) });
    store.patchBot(bot.id, { approvalMode: "edits", autoApprove: false, alwaysAllow: ["Read"] });
    const task = bot.tasks![0];
    delete task.modelSelection; delete task.approvalMode; delete task.autoApprove; delete task.alwaysAllow;
    const name = "T".repeat(60);
    const request: TeamSetupRequest = { version: 1, requestId: "setup-reload", botId: chief.id, threadId: chief.threadId,
      reason: "Requested", createdAt: 1, requesterRevision: "fixture", newTeams: [name], operations: [
        { action: "update", botId: bot.id, fields: { section: name, modelSelection: { instanceId: "codex", model: "fixture" } } },
      ] };
    const original = structuredClone(store.bots);
    const save = vi.spyOn(store as unknown as { saveBots(bots: BotRecord[]): void }, "saveBots")
      .mockImplementationOnce(() => { throw new Error("disk full"); });
    expect(() => store.applyTeamSetup(request)).toThrow("disk full");
    expect(store.bots).toEqual(original); save.mockRestore();
    const result = store.applyTeamSetup(request);
    expect(store.applyTeamSetup(request)).toEqual(result);
    const reloaded = new Store(selection);
    expect(reloaded.bot(chief.id)?.managedSections).toHaveLength(100);
    expect(reloaded.bot(chief.id)?.managedSections).toContain(name);
    expect(reloaded.bot(chief.id)?.lastTeamSetupReceipt?.requestId).toBe(request.requestId);
    expect(reloaded.bot(bot.id)).toMatchObject({ section: name, modelSelection: { instanceId: "codex", model: "fixture" } });
    // The legacy thread follows the bot onto Codex and keeps the bot's
    // level and approvals (#1207: read from the bot, never a stored copy):
    // a model switch never resets permissions.
    expect(reloaded.projectBotForTask(bot.id, bot.threadId)).toMatchObject({ approvalMode: "edits", autoApprove: false, alwaysAllow: ["Read"] });
    expect(reloaded.bot(bot.id)?.tasks?.[0].modelSelection).toBeUndefined();
    expect(reloaded.projectBotForTask(bot.id, bot.threadId)?.modelSelection).toEqual({ instanceId: "codex", model: "fixture" });
    expect(() => reloaded.applyTeamSetup({ ...request, requestId: "too-many", newTeams: ["Overflow"] })).toThrow(/scope/);
    expect(() => reloaded.applyTeamSetup({ ...request, requestId: "too-long", newTeams: ["X".repeat(61)] })).toThrow(/scope/);
    expect(reloaded.bot(chief.id)?.managedSections).toHaveLength(100);
  });

  it("persists reviewed Chief replacement atomically and revokes the outgoing Chief's grants", () => {
    const store = new Store(selection);
    const chief = store.createBot({ name: "Outgoing", section: "Operations" });
    const successor = store.createBot({ name: "Successor", section: "Operations" });
    store.patchBot(chief.id, { chiefOfStaff: true, managedSections: ["Engineering"] });
    const request: TeamSetupRequest = { version: 1, requestId: "leadership-reload", botId: chief.id, threadId: chief.threadId,
      reason: "Requested succession", createdAt: 1, requesterRevision: "fixture", newTeams: [], operations: [
        { action: "update", botId: successor.id, fields: { chiefOfStaff: true } },
        { action: "update", botId: chief.id, fields: { chiefOfStaff: false } },
      ] };
    const before = structuredClone(store.bots);
    const save = vi.spyOn(store as unknown as { saveBots(bots: BotRecord[]): void }, "saveBots")
      .mockImplementationOnce(() => { throw new Error("disk full"); });
    expect(() => store.applyTeamSetup(request)).toThrow("disk full");
    expect(store.bots).toEqual(before); save.mockRestore();
    const result = store.applyTeamSetup(request);
    expect(result.bots.map(bot => bot.chiefOfStaff)).toEqual([true, false]);
    const reloaded = new Store(selection);
    expect(reloaded.bot(chief.id)?.chiefOfStaff).toBe(false);
    expect(reloaded.bot(chief.id)?.managedSections).toBeUndefined();
    expect(reloaded.bot(successor.id)?.chiefOfStaff).toBe(true);
    expect(reloaded.bot(successor.id)?.managedSections).toBeUndefined();
    expect(reloaded.bot(successor.id)?.tasks).toEqual(successor.tasks);
    expect(reloaded.applyTeamSetup(request)).toEqual(result);
  });

  it("reviewed deletion saves its receipt with removal before deleting any bot files", () => {
    const store = new Store(selection); const chief = store.createBot(); const bot = store.createBot();
    const request: TeamSetupRequest = { version: 1, requestId: "delete-reload", botId: chief.id, threadId: chief.threadId,
      reason: "Requested", createdAt: 1, requesterRevision: "fixture", newTeams: [], operations: [],
      deletion: { botId: bot.id, name: bot.name, expectedRevision: "fixture" } };
    const save = vi.spyOn(store as unknown as { saveBots(bots: BotRecord[]): void }, "saveBots")
      .mockImplementationOnce(() => { throw new Error("disk full"); });
    expect(() => store.deleteBot(bot.id, request)).toThrow("disk full");
    expect(store.bot(bot.id)).toBe(bot); expect(store.bot(chief.id)?.lastTeamSetupReceipt).toBeUndefined();
    expect(existsSync(soulFile(bot.id))).toBe(true); expect(store.messagesFor(bot.threadId)).toHaveLength(2); // greeting and intro card (#1354)
    save.mockRestore(); expect(store.deleteBot(bot.id, request)).toBe(true);
    const reloaded = new Store(selection);
    expect(reloaded.bot(bot.id)).toBeNull();
    expect(reloaded.bot(chief.id)?.lastTeamSetupReceipt).toMatchObject({ requestId: request.requestId, result: { state: "applied" } });
  });

  it("setSoul still returns the updated record when the mirror write fails", () => {
    const store = new Store(selection);
    const bot = store.createBot();
    const folder = join(DATA_DIR, "bots", bot.id);
    // Make the bot's folder path unwritable by putting a *file* there:
    // writeSoulMirror's mkdirSync(folder) then fails with ENOTDIR.
    rmSync(folder, { recursive: true, force: true });
    writeFileSync(folder, "not a directory");
    try {
      const call = () => store.setSoul(bot.id, "Be brief.");
      expect(call).not.toThrow();
      const updated = call();
      expect(updated?.soul).toBe("Be brief.");
      expect(updated?.soulHash).toBe(soulHash("Be brief."));
    } finally {
      rmSync(folder, { force: true });
    }
  });

  it("a room led by the retired Primary Bot keeps its leadBotId and is handed to the new one", () => {
    const store = new Store(selection);
    const chief = store.createBot({ name: "Chief" });
    store.setPrimaryBot(chief.id);
    // A room opened with the role lands: its lead is recorded on the room,
    // not read back from the responder, so a room whose lead stepped down
    // still names them.
    const room = store.createGroup("Ops room", [chief.id], false, "Ops",
      { defaultResponder: { kind: "member", botId: chief.id }, leadBotId: chief.id });
    const autoRoom = store.createGroup("Ops auto", [chief.id], false, "Ops",
      { defaultResponder: { kind: "auto", fallbackBotId: chief.id }, leadBotId: chief.id });

    const successor = store.createBot({ name: "Successor" });
    store.setPrimaryBot(successor.id);

    // The new Primary Bot leads the rooms the retired one led: added once as
    // a member, made lead in both routing kinds.
    expect(store.group(room.id)?.leadBotId).toBe(successor.id);
    expect(store.group(room.id)?.defaultResponder).toEqual({ kind: "member", botId: successor.id });
    expect(store.group(room.id)?.memberIds).toEqual([chief.id, successor.id]);
    expect(store.group(autoRoom.id)?.leadBotId).toBe(successor.id);
    // An Auto room keeps Auto, with the new one as its fallback, as "Make
    // lead" does on an Auto room (leadResponder, src/lib/group-panel.ts).
    expect(store.group(autoRoom.id)?.defaultResponder).toEqual({ kind: "auto", fallbackBotId: successor.id });
    expect(store.group(autoRoom.id)?.memberIds).toEqual([chief.id, successor.id]);

    // The record survives a restart.
    const reloaded = new Store(selection);
    expect(reloaded.group(room.id)?.leadBotId).toBe(successor.id);
    expect(reloaded.group(autoRoom.id)?.leadBotId).toBe(successor.id);
  });

  it("the lead of a room follows the responder and the record when the lead steps down", () => {
    const store = new Store(selection);
    const chief = store.createBot({ name: "Chief" });
    store.setPrimaryBot(chief.id);
    const room = store.createGroup("Wide room", [chief.id], false, undefined,
      { defaultResponder: { kind: "member", botId: chief.id }, leadBotId: chief.id });
    // "Make lead" and opening a bot's room send the record with the responder.
    store.patchGroup(room.id, { defaultResponder: { kind: "everyone" }, leadBotId: chief.id });
    expect(store.group(room.id)?.leadBotId).toBe(chief.id);
    expect(store.group(room.id)?.defaultResponder).toEqual({ kind: "everyone" });

    // A room set to everyone keeps that routing; its new lead is recorded,
    // so it no longer reads as a room with no lead.
    const second = store.createBot({ name: "Second" });
    store.setPrimaryBot(second.id);
    expect(store.group(room.id)?.leadBotId).toBe(second.id);
    expect(store.group(room.id)?.defaultResponder).toEqual({ kind: "everyone" });
    expect(store.group(room.id)?.memberIds).toEqual([chief.id, second.id]);
  });

  it("a change of Primary Bot never touches another person's rooms (#5898)", () => {
    const store = new Store(selection);
    const adaChief = store.createBot({ name: "Ada chief", ownerUserId: "ada" });
    const adaNext = store.createBot({ name: "Ada next", ownerUserId: "ada" });
    const benChief = store.createBot({ name: "Ben chief", ownerUserId: "ben" });
    store.setPrimaryBot(adaChief.id);
    store.setPrimaryBot(benChief.id);
    const ben = { createdBy: "ben" };
    // Ben's rooms from before the record: everyone, mentions, Auto with no
    // fallback, and one Ben routed to Ada's bot (it is in his room).
    const benEveryone = store.createGroup("Ben everyone", [benChief.id, adaChief.id], false, undefined, { defaultResponder: { kind: "everyone" } }, undefined, ben);
    const benMentions = store.createGroup("Ben mentions", [benChief.id], false, undefined, { defaultResponder: { kind: "mentions" } }, undefined, ben);
    const benAuto = store.createGroup("Ben auto", [benChief.id], false, undefined, { defaultResponder: { kind: "auto" } }, undefined, ben);
    const benRoutedToAda = store.createGroup("Ben routed", [benChief.id, adaChief.id], false, undefined, { defaultResponder: { kind: "member", botId: adaChief.id } }, undefined, ben);
    const benRooms = [benEveryone, benMentions, benAuto, benRoutedToAda].map((room) => structuredClone(store.group(room.id)));
    // Ada's own room, led by her Primary Bot.
    const adaRoom = store.createGroup("Ada room", [adaChief.id], false, undefined,
      { defaultResponder: { kind: "member", botId: adaChief.id }, leadBotId: adaChief.id }, undefined, { createdBy: "ada" });

    store.setPrimaryBot(adaNext.id);

    // Ben's rooms are exactly as they were: no member added, no routing or
    // lead changed.
    for (const before of benRooms) {
      const after = store.group(before!.id)!;
      expect({ memberIds: after.memberIds, defaultResponder: after.defaultResponder, leadBotId: after.leadBotId })
        .toEqual({ memberIds: before!.memberIds, defaultResponder: before!.defaultResponder, leadBotId: before!.leadBotId });
    }
    expect(store.bot(benChief.id)?.chiefOfStaff).toBe(true);
    // Ada's room follows her new Primary Bot.
    expect(store.group(adaRoom.id)?.memberIds).toEqual([adaChief.id, adaNext.id]);
    expect(store.group(adaRoom.id)?.defaultResponder).toEqual({ kind: "member", botId: adaNext.id });
    expect(store.group(adaRoom.id)?.leadBotId).toBe(adaNext.id);
  });

  it("a room follows a change of Primary Bot only while the retired one is its lead and still in it (#5898)", () => {
    const store = new Store(selection);
    const chief = store.createBot({ name: "Chief" });
    const other = store.createBot({ name: "Other" });
    const bens = store.createBot({ name: "Ben's", ownerUserId: "ben" });
    store.setPrimaryBot(chief.id);
    // Routed to the chief, no record (a room from before the field).
    const routed = store.createGroup("Routed", [chief.id, other.id], false, undefined, { defaultResponder: { kind: "member", botId: chief.id } });
    // The chief led it and left: the record stays, the room is not handed on.
    const left = store.createGroup("Left", [chief.id, other.id], false, undefined, { defaultResponder: { kind: "everyone" }, leadBotId: chief.id });
    store.patchGroup(left.id, { memberIds: [other.id] });
    // Led by another bot, the chief only a member.
    const otherLed = store.createGroup("Other led", [other.id, chief.id], false, undefined, { defaultResponder: { kind: "member", botId: other.id }, leadBotId: other.id });
    // An everyone room that never named a lead.
    const unled = store.createGroup("Unled", [chief.id, other.id], false, undefined, { defaultResponder: { kind: "everyone" } });
    // No person behind it, and a bot of someone else in it: not only theirs.
    const mixed = store.createGroup("Mixed", [chief.id, bens.id], false, undefined, { defaultResponder: { kind: "member", botId: chief.id } });

    const successor = store.createBot({ name: "Successor" });
    store.setPrimaryBot(successor.id);

    expect(store.group(routed.id)?.memberIds).toEqual([chief.id, other.id, successor.id]);
    expect(store.group(routed.id)?.defaultResponder).toEqual({ kind: "member", botId: successor.id });
    expect(store.group(routed.id)?.leadBotId).toBe(successor.id);
    expect(store.group(left.id)?.memberIds).toEqual([other.id]);
    expect(store.group(left.id)?.leadBotId).toBe(chief.id);
    expect(store.group(otherLed.id)?.memberIds).toEqual([other.id, chief.id]);
    expect(store.group(otherLed.id)?.leadBotId).toBe(other.id);
    expect(store.group(unled.id)?.memberIds).toEqual([chief.id, other.id]);
    expect(store.group(unled.id)?.leadBotId).toBeUndefined();
    expect(store.group(mixed.id)?.memberIds).toEqual([chief.id, bens.id]);
    expect(store.group(mixed.id)?.defaultResponder).toEqual({ kind: "member", botId: chief.id });
  });

  it("a change of Primary Bot sends a bot event for the bot that gave the role up too (#5898)", () => {
    const store = new Store(selection);
    const chief = store.createBot({ name: "Chief" });
    store.setPrimaryBot(chief.id);
    store.createGroup("Ops", [chief.id], false, undefined, { defaultResponder: { kind: "member", botId: chief.id }, leadBotId: chief.id });
    const successor = store.createBot({ name: "Successor" });
    const seen: string[] = [];
    store.onChange((change) => { if (change.type === "bot") seen.push(change.botId); });

    store.setPrimaryBot(successor.id);

    expect(seen.sort()).toEqual([chief.id, successor.id].sort());
  });

  it("a room's record keeps a lead who left, names a routed lead who left, and drops one who comes back (#5898)", () => {
    const store = new Store(selection);
    const chief = store.createBot({ name: "Chief" });
    const other = store.createBot({ name: "Other" });
    const recorded = store.createGroup("Recorded", [chief.id, other.id], false, undefined, { defaultResponder: { kind: "member", botId: chief.id }, leadBotId: chief.id });
    const routed = store.createGroup("Routed", [chief.id, other.id], false, undefined, { defaultResponder: { kind: "member", botId: chief.id } });
    const wide = store.createGroup("Wide", [chief.id, other.id], false, undefined, { defaultResponder: { kind: "everyone" } });

    store.patchGroup(recorded.id, { memberIds: [other.id] });
    store.patchGroup(routed.id, { memberIds: [other.id] });
    store.patchGroup(wide.id, { memberIds: [other.id] });
    // The lead who left stays named (the roster's banner reads it), recorded
    // or routed; an everyone room had no lead to lose.
    expect(store.group(recorded.id)?.leadBotId).toBe(chief.id);
    expect(store.group(routed.id)?.leadBotId).toBe(chief.id);
    expect(store.group(wide.id)?.leadBotId).toBeUndefined();
    expect(new Store(selection).group(recorded.id)?.leadBotId).toBe(chief.id);

    // Back in the room: the routing speaks for the lead again.
    store.patchGroup(recorded.id, { memberIds: [other.id, chief.id] });
    expect(store.group(recorded.id)?.leadBotId).toBeUndefined();
    // A patch that names the record as undefined clears it.
    store.patchGroup(routed.id, { leadBotId: undefined });
    expect(store.group(routed.id) && "leadBotId" in store.group(routed.id)!).toBe(false);
  });

  it("a Primary Bot that steps down stays the lead of the rooms it is in (#5898)", () => {
    const store = new Store(selection);
    const chief = store.createBot({ name: "Chief" });
    store.setPrimaryBot(chief.id);
    const room = store.createGroup("Ops", [chief.id], false, undefined, { defaultResponder: { kind: "member", botId: chief.id }, leadBotId: chief.id });

    store.clearPrimaryBot(chief.id);

    // It still answers there, so the room still has its lead (no banner).
    expect(store.group(room.id)?.leadBotId).toBe(chief.id);
    expect(store.group(room.id)?.defaultResponder).toEqual({ kind: "member", botId: chief.id });
  });
});
