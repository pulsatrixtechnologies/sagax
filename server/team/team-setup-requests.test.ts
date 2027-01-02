import { describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import en from "../../src/locales/en.json" with { type: "json" };
import fr from "../../src/locales/fr.json" with { type: "json" };
import { PERSONAL_SECTIONS_KEY } from "../../shared/personal-sections.ts";
import { SECTION_PARENTS_KEY } from "../../shared/section-tree.ts";
import { SIDEBAR_COLLAPSED_SECTIONS_KEY, SIDEBAR_SECTION_ORDER_KEY } from "../../shared/user-preferences.ts";
import { createDepartmentAdapter } from "./department-adapter.ts";
import { TeamSetupError, TeamSetupRequestService, teamSetupDirectApply, teamSetupRuleCandidate } from "./team-setup-requests.ts";
import { canAccessTeam } from "../peers/peer-roster.ts";
import type { BotRecord, OptionCardData } from "../store.ts";
import type { TeamSetupRequest, TeamSetupResult } from "../../shared/team-setup.ts";
import { anyWorkingFolder } from "../testing/any-working-folder.ts";

function harness(caps?: Record<string, { driverKind: string; agentsMcp: boolean }>, extra: Record<string, unknown> = {}) {
  const bots: BotRecord[] = [];
  const messages: Array<{ id: string; card?: OptionCardData }> = [];
  const teams = ["", "Work", "Engineering", "Private"];
  const catalog: Record<string, string[]> = { claude: ["sonnet", "opus"], codex: ["gpt-fixture"] };
  const bot = (id: string, overrides: Partial<BotRecord> = {}) => {
    const value: BotRecord = { id, threadId: `${id}-thread`, name: id, title: "", description: "", soul: "", section: "Work",
      notifications: true, color: "blue", unread: false, createdAt: 1, resumeCursors: {}, modelSelection: { instanceId: "claude", model: "sonnet" },
      ...overrides };
    bots.push(value); return value;
  };
  const chief = bot("Clive", { chiefOfStaff: true, managedSections: ["Engineering"] });
  const peer = bot("Ada");
  const apply = vi.fn((request: TeamSetupRequest, undo?: import("./department-plan.ts").DepartmentUndo): TeamSetupResult => {
    const result: TeamSetupResult = { state: "applied", newTeams: request.newTeams, bots: request.operations.map((op) => {
      const target = bots.find((item) => item.id === op.botId) ?? bot(op.botId);
      Object.assign(target, op.fields);
      return { id: target.id, name: target.name, action: op.action === "create" ? "created" : "updated" };
    }) };
    chief.lastTeamSetupReceipt = { requestId: request.requestId, result, undo }; return result;
  });
  const store = { bots, bot: (id: string) => bots.find((item) => item.id === id), messagesFor: () => messages,
    appendMessage: (_thread: string, input: { card: OptionCardData }) => { const message = { id: `message-${messages.length}`, card: input.card }; messages.push(message); return message; },
    patchMessage: (_thread: string, id: string, patch: { card: OptionCardData }) => { const message = messages.find((item) => item.id === id); if (!message) return null; Object.assign(message, patch); return message; },
    applyTeamSetup: apply,
  };
  let sourceExists = true;
  const deleteBot = vi.fn(async (id: string, revalidate: () => void, request: TeamSetupRequest) => {
    revalidate();
    const target = bots.find((item) => item.id === id)!;
    chief.lastTeamSetupReceipt = { requestId: request.requestId, result: { state: "applied", bots: [{ id, name: target.name, action: "deleted" }], newTeams: [] } };
    bots.splice(bots.indexOf(target), 1);
  });
  const autoApply = vi.fn(() => false);
  const targetBusy = vi.fn((id: string, _sourceThreadId?: string) => Boolean(store.bot(id)?.busy));
  const validateChange = vi.fn();
  const canPersist = vi.fn((): { ok: true } | { ok: false; status: number; error: string } => ({ ok: true }));
  const service = new TeamSetupRequestService({ checkFolder: anyWorkingFolder.forBot, store, teams: (_owner) => teams, maxBots: 100, canAccessTeam,
    canPersist, ownsThread: () => sourceExists, targetBusy, deleteBot, autoApply, validateChange,
    validateModel: (selection, current) => {
      if (!(catalog[selection.instanceId]?.includes(selection.model))) return "Model is not in the current catalog";
      return current?.approvalMode === "full" && selection.instanceId !== current.modelSelection.instanceId ? "Existing permissions are incompatible" : null;
    },
    ...(caps ? { driverCapabilities: (instanceId: string) => caps[instanceId] } : {}),
    ...extra,
  });
  const propose = (operations: unknown[], newTeams: string[] = []) => service.propose({ botId: chief.id, threadId: chief.threadId, plan: { reason: "Requested specialist setup", operations, newTeams } });
  const submit = (operations: unknown[], newTeams: string[] = []) => service.submit({ botId: chief.id, threadId: chief.threadId, plan: { reason: "Requested specialist setup", operations, newTeams } });
  const resolve = (requestId: string, behavior = "allow") => service.resolve({ botId: chief.id, threadId: chief.threadId, requestId, behavior });
  return { service, store, chief, peer, bot, teams, catalog, propose, submit, resolve, apply, deleteBot, messages, autoApply, targetBusy, validateChange, canPersist, removeSource: () => { sourceExists = false; } };
}
const specialist = (key: string, section: string, modelSelection = { instanceId: "claude", model: "sonnet" }) => ({ action: "create", key,
  fields: { name: key, title: "Specialist", soul: "Finish the assigned work.", section, modelSelection } });

describe("a specialist the Chief suggests", () => {
  const suggest = (h: ReturnType<typeof harness>, name: string) => h.service.suggest({ botId: h.chief.id, threadId: h.chief.threadId, suggestion: true,
    plan: { reason: "The work needs a checker", operations: [specialist(name, "Work")] } });

  it("always waits on a card with Add bot and Not now, even at Full Access", async () => {
    const h = harness(); h.autoApply.mockReturnValue(true);
    const card = suggest(h, "Theo");
    expect(card).toMatchObject({ state: "pending", applied: false, title: "Add @Theo to the team?" });
    expect(card.detail).toContain("@Clive is suggesting this. You did not ask for it.");
    expect(h.messages.at(-1)?.card).toMatchObject({ options: ["Add bot", "Not now"], teamSetupRequest: { suggestion: true } });
    expect(h.apply).not.toHaveBeenCalled();
    expect((await h.resolve(card.requestId))?.result.state).toBe("applied");
    expect(h.store.bot(h.apply.mock.calls[0]![0].operations[0]!.botId)).toMatchObject({ name: "Theo" });
  });

  it("keeps one suggestion open per conversation and remembers Not now", async () => {
    const h = harness();
    const first = suggest(h, "Theo");
    expect(() => suggest(h, "Una")).toThrow(/already waiting/);
    // A plain create the user asked for is not a suggestion and still works.
    expect((await h.submit([specialist("Asked", "Work")])).state).toBe("pending");
    expect((await h.resolve(first.requestId, "deny"))?.result.state).toBe("denied");
    expect(() => suggest(h, "Una")).toThrow(/not now/);
    expect(h.apply).not.toHaveBeenCalled();
  });

  it("lets a new suggestion follow one the user applied", async () => {
    const h = harness();
    const first = suggest(h, "Theo");
    await h.resolve(first.requestId);
    expect(suggest(h, "Una").title).toBe("Add @Una to the team?");
  });
});

describe("reviewed Chief team setup", () => {
  it("keeps two waiting setups side by side and applies each on its own card (#1059)", async () => {
    const h = harness();
    const first = h.propose([specialist("Mira", "Work"), specialist("Noor", "Work")]);
    const second = h.propose([specialist("Otto", "Work")]);
    expect(h.messages.filter((message) => message.card?.teamSetupRequest && !message.card.answered && !message.card.dismissed && !message.card.expired)).toHaveLength(2);
    expect((await h.resolve(second.requestId))?.result.state).toBe("applied");
    expect((await h.resolve(first.requestId))?.result.state).toBe("applied");
    expect(h.store.bots.map((bot) => bot.name)).toEqual(expect.arrayContaining(["Mira", "Noor", "Otto"]));
  });
  it("reviews promotion in an authorized team without changing anything on denial", async () => {
    const h = harness(); h.peer.section = "Engineering";
    const before = structuredClone(h.store.bots);
    const request = h.propose([{ action: "update", botId: h.peer.id, fields: { chiefOfStaff: true } }, { action: "update", botId: h.chief.id, fields: { chiefOfStaff: false } }]);
    expect(request.detail).toContain("Primary Bot: No → Yes");
    expect(request.detail).toContain("May coordinate and configure bots in this team");
    expect(h.store.bots).toEqual(before);
    expect((await h.resolve(request.requestId, "deny"))?.result.state).toBe("denied");
    expect(h.store.bots).toEqual(before);
  });
  it("warns what an engine switch gains and loses beyond the label", () => {
    const h = harness({
      claude: { driverKind: "claudeAgent", agentsMcp: true },
      codex: { driverKind: "codex", agentsMcp: false },
    });
    const card = h.propose([{ action: "update", botId: h.peer.id, fields: { modelSelection: { instanceId: "codex", model: "gpt-fixture" } } }]);
    expect(card.detail).toContain("Default engine/model");
    expect(card.detail).toContain("Loses peer coordination and every team tool");
    expect(card.detail).toContain("coordinate_bots");
    expect(card.detail).toContain("Loses approval levels: edits.");
    expect(card.detail).toContain("Gains approval levels: custom.");
  });
  it("creates specialists on Auto when the Primary Bot is on Auto, and lets a plan set Auto", async () => {
    const h = harness();
    h.chief.modelSelection = { instanceId: "claude", model: "opus", auto: true };
    const card = h.propose([specialist("Mira", "Engineering")]);
    expect(card.detail).toContain("Auto, on claude/sonnet");
    expect((await h.resolve(card.requestId))?.result.state).toBe("applied");
    expect(h.store.bots.find((bot) => bot.name === "Mira")?.modelSelection).toEqual({ instanceId: "claude", model: "sonnet", auto: true });

    const pinned = harness();
    const plain = pinned.propose([specialist("Noor", "Engineering")]);
    expect(plain.detail).not.toContain("Auto");
    const asked = pinned.propose([{ action: "update", botId: pinned.peer.id, fields: { modelSelection: { instanceId: "claude", model: "sonnet", auto: true } } }]);
    expect(asked.detail).toContain("Auto, on claude/sonnet");
    const off = pinned.propose([{ action: "update", botId: pinned.peer.id, fields: { modelSelection: { instanceId: "claude", model: "opus", auto: false } } }]);
    expect(off.detail).not.toContain("Auto,");
  });
  it("renders nothing extra for a model-only change on the same engine", () => {
    const h = harness({ claude: { driverKind: "claudeAgent", agentsMcp: true } });
    const card = h.propose([{ action: "update", botId: h.peer.id, fields: { modelSelection: { instanceId: "claude", model: "opus" } } }]);
    expect(card.detail).toContain("Default engine/model");
    expect(card.detail).not.toContain("peer coordination");
    expect(card.detail).not.toContain("approval levels");
  });
  it("hands the Primary Bot role over only with the current one's step-down, in any order", async () => {
    const h = harness();
    const next = specialist("Mira", "Research");
    expect(() => h.propose([{ ...next, fields: { ...next.fields, chiefOfStaff: true } }], ["Research"])).toThrow(/one Primary Bot/);
    expect(() => h.propose([{ action: "update", botId: h.peer.id, fields: { chiefOfStaff: true } }])).toThrow(/one Primary Bot/);
    const replace = h.propose([
      { action: "update", botId: h.peer.id, fields: { chiefOfStaff: true } },
      { action: "update", botId: h.chief.id, fields: { chiefOfStaff: false } },
    ]);
    expect(replace.detail).toContain("Additional managed-team access is removed");
    expect((await h.resolve(replace.requestId))?.result.state).toBe("applied");
    expect(h.chief.chiefOfStaff).toBe(false);
    expect(h.peer.chiefOfStaff).toBe(true);
    expect((await h.resolve(replace.requestId))?.duplicate).toBe(true);
  });
  it("keeps one Primary Bot per person, not per team: another person's Primary Bot is no conflict", async () => {
    const h = harness();
    h.bot("Other", { section: "Engineering", chiefOfStaff: true, ownerUserId: "someone-else" });
    const card = h.propose([{ action: "update", botId: h.peer.id, fields: { chiefOfStaff: true } }, { action: "update", botId: h.chief.id, fields: { chiefOfStaff: false } }]);
    expect((await h.resolve(card.requestId))?.result.state).toBe("applied");
    expect(h.peer.chiefOfStaff).toBe(true);
  });
  it.each(["conflict", "scope", "busy", "peer", "revision"])("cancels promotion after a %s change without partial mutation", async change => {
    const h = harness(); h.peer.section = "Engineering";
    const card = h.propose([{ action: "update", botId: h.peer.id, fields: { chiefOfStaff: true } }, { action: "update", botId: h.chief.id, fields: { chiefOfStaff: false } }]);
    if (change === "conflict") h.bot("New Chief", { section: "Engineering", chiefOfStaff: true });
    if (change === "scope") h.chief.managedSections = [];
    if (change === "busy") h.peer.busy = true;
    if (change === "peer") h.chief.peers = [];
    if (change === "revision") h.peer.chiefOfStaff = true;
    const before = structuredClone(h.store.bots);
    expect((await h.resolve(card.requestId))?.result.state).toBe("cancelled");
    expect(h.store.bots).toEqual(before);
    expect(h.apply).not.toHaveBeenCalled();
  });
  it("rejects malformed leadership and promotion outside team or peer scope", () => {
    const h = harness();
    expect(() => h.propose([{ action: "update", botId: h.peer.id, fields: { chiefOfStaff: "true" } }])).toThrow();
    h.peer.section = "Private";
    expect(() => h.propose([{ action: "update", botId: h.peer.id, fields: { chiefOfStaff: true } }])).toThrow(/authorized/);
    h.peer.section = "Engineering"; h.chief.peers = [];
    expect(() => h.propose([{ action: "update", botId: h.peer.id, fields: { chiefOfStaff: true } }])).toThrow(/peer scope/);
    h.chief.chiefOfStaff = false;
    expect(() => h.propose([{ action: "update", botId: h.chief.id, fields: { chiefOfStaff: true } }])).toThrow(/Only an active Primary Bot/);
    expect(h.messages).toHaveLength(0);
  });
  it("does not advertise new team access for a Chief being demoted in the same plan", () => {
    const h = harness();
    const card = h.propose([specialist("Mira", "Research"), { action: "update", botId: h.chief.id, fields: { chiefOfStaff: false } }], ["Research"]);
    expect(card.detail).toContain('Create teams: "Research"');
    expect(card.detail).not.toContain("Authorize @Clive");
  });

  it("lets two people create the same team name; only the owner's own name blocks (#2045)", () => {
    const alice = "pr_00000000-0000-4000-8000-0000000000a1";
    const bob = "pr_00000000-0000-4000-8000-0000000000b2";
    const bots: BotRecord[] = [];
    const add = (id: string, ownerUserId: string, overrides: Partial<BotRecord> = {}) => {
      const value: BotRecord = {
        id, threadId: `${id}-thread`, name: id, title: "", description: "", soul: "", section: "Work",
        notifications: true, color: "blue", unread: false, createdAt: 1, resumeCursors: {},
        modelSelection: { instanceId: "claude", model: "sonnet" }, ownerUserId, ...overrides,
      };
      bots.push(value);
      return value;
    };
    const chief = add("BobLead", bob, { chiefOfStaff: true, section: "Home" });
    add("AliceOps", alice, { section: "Ops" }); // another person's Ops must not block Bob
    const messages: Array<{ id: string; card?: OptionCardData }> = [];
    const owned = (owner: string) => [...new Set(["", ...bots.filter((bot) => (bot.ownerUserId ?? "").toLowerCase() === owner).map((bot) => bot.section?.trim() || "").filter(Boolean)])];
    const service = new TeamSetupRequestService({ checkFolder: anyWorkingFolder.forBot,
      store: {
        bots,
        bot: (id: string) => bots.find((item) => item.id === id),
        botOwnerKey: (bot: BotRecord) => (bot.ownerUserId ?? "").trim().toLowerCase(),
        messagesFor: () => messages,
        appendMessage: (_thread: string, input: { card: OptionCardData }) => {
          const message = { id: `message-${messages.length}`, card: input.card };
          messages.push(message);
          return message;
        },
        patchMessage: () => null,
        applyTeamSetup: () => ({ state: "applied" as const, newTeams: [], bots: [] }),
      },
      teams: (ownerKey) => owned(ownerKey),
      maxBots: 100,
      canAccessTeam,
      sameOwner: (from, target) => (from.ownerUserId ?? "").toLowerCase() === (target.ownerUserId ?? "").toLowerCase(),
      canPersist: () => ({ ok: true }),
      ownsThread: () => true,
      targetBusy: () => false,
      deleteBot: async () => {},
      autoApply: () => false,
      validateModel: () => null,
    });
    // Bob may create Ops even though Alice already holds that display name.
    expect(() => service.propose({
      botId: chief.id, threadId: chief.threadId,
      plan: { reason: "Open Ops", newTeams: ["Ops"], operations: [specialist("Bea", "Ops")] },
    })).not.toThrow();
    // Bob creating a second Home (his own existing team) is refused.
    expect(() => service.propose({
      botId: chief.id, threadId: chief.threadId,
      plan: { reason: "Duplicate Home", newTeams: ["Home"], operations: [specialist("Bea", "Home")] },
    })).toThrow(/now exists/);
  });
  it("shows what stays owner-owned after creation on create cards, and keeps update cards lean", () => {
    const h = harness();
    const create = h.propose([specialist("Mira", "Work")]);
    expect(create.detail).toContain("New bots stay owner-owned after creation: connected apps off, approvals at Ask, a private workspace by default, avatar untouched.");
    expect(create.detail).toContain("Existing execution permissions are unchanged.");
    const update = h.propose([{ action: "update", botId: h.peer.id, fields: { title: "Research lead" } }]);
    expect(update.detail).not.toContain("owner-owned");
    expect(update.detail).toContain("Existing execution permissions are unchanged.");
  });
  it("accepts a working folder on create only, with the profile path's exact validation copy", () => {
    const h = harness();
    const mira = specialist("Mira", "Work");
    const folder = mkdtempSync(join(tmpdir(), "omb-team-cwd-"));
    const withFolder = h.propose([{ ...mira, fields: { ...mira.fields, cwd: folder } }]);
    expect(withFolder.detail).toContain(`Working folder: "${folder}"`);
    expect(() => h.propose([{ ...mira, fields: { ...mira.fields, cwd: "relative/path" } }]))
      .toThrow("working folder must be an absolute path");
    expect(() => h.propose([{ ...mira, fields: { ...mira.fields, cwd: join(folder, "missing") } }]))
      .toThrow(`that folder doesn't exist: ${join(folder, "missing")}`);
    expect(() => h.propose([{ action: "update", botId: h.peer.id, fields: { cwd: folder } }]))
      .toThrow("A working folder can only be chosen when creating a bot; propose_profile changes it later");
  });
  it("carries a model variant through the plan instead of dropping it", () => {
    const h = harness();
    const card = h.propose([{ action: "update", botId: h.peer.id, fields: { modelSelection: { instanceId: "claude", model: "sonnet", variant: "stable" } } }]);
    expect(card.detail).toContain("Default engine/model:");
    // A variant-only change must render as a real before-and-after, never
    // an identical pair with the variant silently stripped.
    expect(card.detail).toContain("claude/sonnet (no variant) → claude/sonnet (variant stable)");
  });
  it("coalesces each bot's fields into one review and applies once with a durable receipt", async () => {
    const h = harness();
    const request = h.propose([
      { action: "update", botId: h.peer.id, fields: { title: "Research lead" } },
      { action: "update", botId: h.peer.id, fields: { soul: "Verify sources.", modelSelection: { instanceId: "codex", model: "gpt-fixture" } } },
    ]);
    expect(h.messages).toHaveLength(1);
    expect(request.title).toBe("Apply setup for 1 bot?");
    expect(h.messages[0].card?.teamSetupRequest?.operations).toHaveLength(1);
    expect(request.detail).toContain("Existing permissions stay unchanged");
    expect(h.peer.title).toBe("");
    expect((await h.resolve(request.requestId))?.result.state).toBe("applied");
    expect(h.peer).toMatchObject({ title: "Research lead", soul: "Verify sources.", modelSelection: { instanceId: "codex", model: "gpt-fixture" } });
    expect((await h.resolve(request.requestId))?.duplicate).toBe(true);
    expect(h.apply).toHaveBeenCalledTimes(1);
  });
  it("reviews Research, Engineering and Growth with multiple providers and explicit new-team access", async () => {
    const h = harness();
    const request = h.propose([specialist("Mira", "Research"), specialist("Patch", "Engineering", { instanceId: "codex", model: "gpt-fixture" }), specialist("Quill", "Growth")], ["Research", "Growth"]);
    expect(request.detail).toContain('Create teams: "Research", "Growth"');
    expect(request.detail).toContain("Authorize @Clive");
    expect(h.store.bots).toHaveLength(2);
    expect((await h.resolve(request.requestId))?.result.bots).toHaveLength(3);
  });
  it("denial leaves all bots and scopes unchanged and closes the card", async () => {
    const h = harness(); const before = structuredClone(h.store.bots);
    const request = h.propose([specialist("Mira", "Research")], ["Research"]);
    expect((await h.resolve(request.requestId, "deny"))?.result.state).toBe("denied");
    expect(h.store.bots).toEqual(before); expect(h.apply).not.toHaveBeenCalled();
    expect((await h.resolve(request.requestId))?.result.state).toBe("denied");
  });
  it.each(["approvalMode", "autoApprove", "managedSections", "peers", "composio", "cwd"])("rejects injected %s with no card", (field) => {
    const h = harness();
    expect(() => h.propose([{ action: "update", botId: h.peer.id, fields: { [field]: true } }])).toThrow();
    expect(h.messages).toHaveLength(0);
  });
  it("names where a plan is wrong and which keys that part takes", () => {
    const h = harness();
    expect(() => h.service.propose({ botId: h.chief.id, threadId: h.chief.threadId, plan: { reason: "Requested", operations: [{ action: "update", botId: h.peer.id, fields: { title: "Lead" } }], teams: [] } }))
      .toThrow(/^Unrecognized key: "teams"\. It takes reason, newTeams, renameTeams, deleteEmptyTeams, sectionOrder, undoDepartments, operations\.$/);
    expect(() => h.propose([{ kind: "move", botId: h.peer.id, team: "Engineering" }]))
      .toThrow(/^operations\.0\.action: .+\. It takes action, key \(create\) or botId \(update\), fields\.$/);
    expect(() => h.propose([{ action: "update", botId: h.peer.id }]))
      .toThrow(/^operations\.0\.fields: .+\. It takes chiefOfStaff, name, title, description, soul, soulAppend, cwd, section, modelSelection, fallback\.$/);
    expect(() => h.propose([{ action: "update", botId: h.peer.id, fields: { modelSelection: { instanceId: "codex" } } }]))
      .toThrow(/^operations\.0\.fields\.modelSelection\.model: .+\. It takes instanceId, model, effort, variant, auto\.$/);
    expect(() => h.service.propose({ botId: h.chief.id, threadId: h.chief.threadId, plan: { operations: [{ action: "update", botId: h.peer.id, fields: { title: "Lead" } }] } }))
      .toThrow(/^reason: .+\. It takes reason, newTeams, renameTeams, deleteEmptyTeams, sectionOrder, undoDepartments, operations\.$/);
    expect(() => h.propose([{ action: "update", botId: h.peer.id, fields: { section: "x".repeat(61) } }]))
      .toThrow(/^operations\.0\.fields\.section: [^.]+$/);
  });
  it("checks ordered backups against the target's permissions and cancels stale edits", async () => {
    const h = harness();
    const first = { instanceId: "codex", model: "gpt-fixture" };
    const second = { instanceId: "claude", model: "opus" };
    const update = (fallback: typeof first[]) => h.propose([{ action: "update", botId: h.peer.id, fields: { fallback } }]);
    h.peer.approvalMode = "full";
    expect(() => update([first])).toThrow(/@Ada: .*incompatible/);
    h.peer.approvalMode = "ask";
    expect(() => update([second, second])).toThrow(/duplicate/i);
    expect(() => update([second, { ...first, model: "missing" }])).toThrow(/@Ada: .*catalog/);
    const card = update([first, second]);
    expect(card.detail).toContain("codex/gpt-fixture, then claude/opus");
    h.peer.fallback = [second];
    expect((await h.resolve(card.requestId))?.result.state).toBe("cancelled");
    expect(h.apply).not.toHaveBeenCalled();
    const clear = update([]);
    expect(clear.detail).toContain("claude/opus → none");
    expect((await h.resolve(clear.requestId))?.result.state).toBe("applied");
  });
  it("lists every refused model or effort of a plan together, each with its bot, before anything is written", async () => {
    const h = harness(); h.autoApply.mockReturnValue(true);
    const outsider = h.bot("Otis", { section: "Private" });
    const plan = [
      specialist("Mira", "Work", { instanceId: "claude", model: "made-up" }),
      specialist("Noor", "Work"),
      { action: "update", botId: h.peer.id, fields: { modelSelection: { instanceId: "codex", model: "also-made-up" } } },
      // A bot this Primary Bot may not change is named by the id the plan gave, never by what the server holds on it.
      { action: "update", botId: outsider.id, fields: { modelSelection: { instanceId: "codex", model: "made-up-too" } } },
    ];
    const all = 'New bot "Mira": Model is not in the current catalog\n@Ada: Model is not in the current catalog\nBot Otis: Model is not in the current catalog';
    expect(() => h.propose(plan)).toThrow(all);
    await expect(h.submit(plan)).rejects.toThrow(all);
    expect(h.messages).toHaveLength(0); expect(h.apply).not.toHaveBeenCalled();
    // One refusal alone names its bot too.
    expect(() => h.propose(plan.slice(0, 2))).toThrow('New bot "Mira": Model is not in the current catalog');
    // A card waiting while two of its models left the catalog: confirming it lists both, and writes nothing.
    const moves = [h.peer, h.bot("Bea")].map((bot) => ({ action: "update", botId: bot.id, fields: { modelSelection: { instanceId: "claude", model: "opus" } } }));
    h.autoApply.mockReturnValue(false);
    const card = await h.submit(moves);
    h.catalog.claude = ["sonnet"];
    const settled = await h.resolve(card.requestId);
    expect(settled?.result.state).not.toBe("applied");
    expect(settled?.result.error).toBe("@Ada: Model is not in the current catalog; @Bea: Model is not in the current catalog");
    expect(h.apply).not.toHaveBeenCalled();
  });
  it("rejects unknown models, foreign teams, missing specialists and duplicate names", () => {
    const h = harness();
    expect(() => h.propose([specialist("Mira", "Engineering", { instanceId: "codex", model: "made-up" })])).toThrow(/catalog/);
    expect(() => h.propose([specialist("Mira", "Private")])).toThrow(/authorized/);
    expect(() => h.propose([specialist("Mira", "Private")], ["Private"])).toThrow(/exists/);
    expect(() => h.propose([specialist("Mira", "Engineering")], ["Growth"])).toThrow(/needs a specialist/);
    expect(() => h.propose([specialist("Ada", "Work")])).toThrow(/already exists/);
    expect(h.apply).not.toHaveBeenCalled();
  });
  it.each(["target", "chief", "team", "scope", "busy", "source"])("cancels a %s change while the review was open, without any batch mutation", async (change) => {
    const h = harness();
    const request = h.propose([{ action: "update", botId: h.peer.id, fields: { title: "Researcher", section: "Engineering" } }, specialist("Mira", "Research")], ["Research"]);
    // A touched field: scoped revision (#1791) ignores drift on untouched fields.
    if (change === "target") h.peer.title = "newer user edit";
    if (change === "chief") h.chief.chiefOfStaff = false;
    if (change === "team") h.teams.push("Research");
    if (change === "scope") h.chief.managedSections = [];
    if (change === "busy") h.peer.busy = true;
    if (change === "source") h.removeSource();
    const before = structuredClone(h.store.bots);
    expect((await h.resolve(request.requestId))?.result.state).toBe("cancelled");
    expect(h.store.bots).toEqual(before); expect(h.apply).not.toHaveBeenCalled();
    // The card settles as expired, not as a denial nobody made: options
    // gone, one held line explaining that the setup must be re-proposed.
    expect(h.messages[0].card?.expired).toBe(true);
    expect(h.messages[0].card?.options).toEqual([]);
    expect(h.messages[0].card?.answered).toBeUndefined();
    expect(h.messages[0].card?.held).toBeTruthy();
  });
  it("applies a one-field plan despite unrelated drift on the target and the Chief", async () => {
    const h = harness();
    const card = h.propose([{ action: "update", botId: h.peer.id, fields: { modelSelection: { instanceId: "codex", model: "gpt-fixture" } } }]);
    h.peer.soul = "newer user edit";
    h.peer.description = "also newer";
    h.chief.title = "Renamed meanwhile";
    expect((await h.resolve(card.requestId))?.result.state).toBe("applied");
    expect(h.peer.modelSelection).toEqual({ instanceId: "codex", model: "gpt-fixture" });
    expect(h.peer.soul).toBe("newer user edit");
    expect(h.chief.title).toBe("Renamed meanwhile");
  });
  it("still cancels when a field the plan touches drifts, on the target and on the Chief", async () => {
    const h = harness();
    const target = h.propose([{ action: "update", botId: h.peer.id, fields: { modelSelection: { instanceId: "codex", model: "gpt-fixture" } } }]);
    h.peer.modelSelection = { instanceId: "claude", model: "opus" };
    expect((await h.resolve(target.requestId))?.result).toMatchObject({ state: "cancelled", error: "@Ada changed. This setup was cancelled; review a new proposal." });
    const chief = h.propose([{ action: "update", botId: h.chief.id, fields: { title: "Chief of Staff" } }]);
    h.chief.title = "Owner renamed the Chief";
    expect((await h.resolve(chief.requestId))?.result).toMatchObject({ state: "cancelled", error: "The Primary Bot's settings changed. This setup was cancelled; review a new proposal." });
    expect(h.apply).not.toHaveBeenCalled();
  });
  it("keeps a plan that never touches the Chief valid across the Chief's own drift", async () => {
    const h = harness();
    const card = h.propose([{ action: "update", botId: h.peer.id, fields: { title: "Researcher" } }]);
    h.chief.soul = "Chief drifted elsewhere";
    h.chief.modelSelection = { instanceId: "codex", model: "gpt-fixture" };
    expect((await h.resolve(card.requestId))?.result.state).toBe("applied");
    expect(h.peer.title).toBe("Researcher");
  });
  it("cancels when the section a card displayed moves, even though the plan did not change it", async () => {
    const h = harness();
    const card = h.propose([{ action: "update", botId: h.peer.id, fields: { title: "Researcher" } }]);
    h.peer.section = "Engineering";
    expect((await h.resolve(card.requestId))?.result).toMatchObject({ state: "cancelled", error: "@Ada changed. This setup was cancelled; review a new proposal." });
    expect(h.apply).not.toHaveBeenCalled();
  });
  it("preserves existing elevated permissions and peer allowlists", () => {
    const h = harness(); h.peer.approvalMode = "full";
    expect(() => h.propose([{ action: "update", botId: h.peer.id, fields: { modelSelection: { instanceId: "codex", model: "gpt-fixture" } } }])).toThrow(/incompatible/);
    h.chief.peers = [];
    expect(() => h.propose([{ action: "update", botId: h.peer.id, fields: { title: "X" } }])).toThrow(/peer scope/);
  });
  it("does not name a same-team bot left off the Primary Bot's peers, nor an archived one, when a model is refused", async () => {
    const refusedModel = { instanceId: "codex", model: "made-up" };
    const messageOf = (run: () => unknown) => {
      try { run(); return ""; }
      catch (error) { return error instanceof Error ? error.message : String(error); }
    };
    const h = harness();
    const aside = h.bot("bot-aside", { name: "Quill", section: "Work" });
    h.chief.peers = [];
    const plan = [{ action: "update", botId: aside.id, fields: { modelSelection: refusedModel } }];
    const peerRefusal = messageOf(() => h.propose(plan));
    expect(peerRefusal).toBe(`Bot ${aside.id}: Model is not in the current catalog`);
    expect(peerRefusal).not.toContain("Quill");
    await expect(h.submit(plan)).rejects.toThrow(peerRefusal);

    const archived = harness();
    const old = archived.bot("bot-archived", {
      name: "Archie", section: "Work",
      temporary: {
        via: "mcp", createdAt: 1, ownerPrincipalId: null,
        createdBy: { kind: "person", principalId: "pr_00000000-0000-4000-8000-00000000a9c1" },
        idleHours: 24, lastActiveAt: 1,
        archived: { at: 1, by: { kind: "system" }, reason: "expired", purgeAt: 2 },
      },
    });
    const archivedPlan = [{ action: "update", botId: old.id, fields: { modelSelection: refusedModel } }];
    const archivedRefusal = messageOf(() => archived.propose(archivedPlan));
    expect(archivedRefusal).toBe(`Bot ${old.id}: Model is not in the current catalog`);
    expect(archivedRefusal).not.toContain("Archie");
    await expect(archived.submit(archivedPlan)).rejects.toThrow(archivedRefusal);
  });
  it("routes separately confirmed deletion through lifecycle guards once and never permits self-deletion", async () => {
    const h = harness();
    expect(() => h.service.proposeDeletion({ botId: h.chief.id, threadId: h.chief.threadId, targetBotId: h.chief.id, reason: "remove" })).toThrow(/authorized/);
    const request = h.service.proposeDeletion({ botId: h.chief.id, threadId: h.chief.threadId, targetBotId: h.peer.id, reason: "User asked to remove Ada" });
    expect(request.detail).toContain("Permanently removes this bot");
    expect(h.deleteBot).not.toHaveBeenCalled();
    expect((await h.resolve(request.requestId))?.result.bots).toEqual([{ id: h.peer.id, name: "Ada", action: "deleted" }]);
    await h.resolve(request.requestId); expect(h.deleteBot).toHaveBeenCalledTimes(1);
  });
  it("reports storage failure without claiming application", async () => {
    const h = harness(); h.apply.mockImplementation(() => { throw new Error("fixture disk full"); });
    const request = h.propose([specialist("Mira", "Work")]);
    expect((await h.resolve(request.requestId))?.result).toMatchObject({ state: "failed", bots: [], error: "fixture disk full" });
    expect(h.store.bots).toHaveLength(2);
  });
  it("enforces the persisted 60-character team and 100-grant boundaries", async () => {
    const h = harness(); const name = "T".repeat(60);
    expect(() => h.propose([specialist("Mira", name + "x")], [name + "x"])).toThrow();
    h.chief.managedSections = Array.from({ length: 99 }, (_, i) => `Team ${i}`);
    const card = h.propose([specialist("Mira", name)], [name]);
    expect((await h.resolve(card.requestId))?.result.state).toBe("applied");
    h.chief.managedSections.push("Last allowed team");
    expect(() => h.propose([specialist("Patch", "One too many")], ["One too many"])).toThrow(/100 additional/);
  });
  it("does not apply or resurrect a review closed by Stop", async () => {
    const h = harness(); const card = h.propose([specialist("Mira", "Work")]);
    Object.assign(h.messages[0].card!, { answered: "unavailable", dismissed: true });
    expect(await h.resolve(card.requestId)).toMatchObject({ result: { state: "cancelled" }, duplicate: true });
    expect(h.apply).not.toHaveBeenCalled();
  });
  it("renders a soul-only update as a SOUL.md line diff, not a JSON blob", () => {
    const h = harness(); h.peer.soul = "Verify sources.\nCheck citations.";
    const card = h.propose([{ action: "update", botId: h.peer.id, fields: { soul: "Verify sources.\nCheck citations and dates." } }]);
    expect(card.detail).toContain("SOUL.md (");
    expect(card.detail).toContain(" Verify sources.");
    expect(card.detail).toContain("-Check citations.");
    expect(card.detail).toContain("+Check citations and dates.");
    expect(card.detail).not.toContain('"soul":');
  });
  it("labels team-setup field changes with before and after like the profile card", () => {
    const h = harness(); h.peer.title = "Researcher";
    const card = h.propose([{ action: "update", botId: h.peer.id, fields: {
      title: "Research lead", section: "Engineering", modelSelection: { instanceId: "codex", model: "gpt-fixture" },
    } }]);
    expect(card.detail).toContain('Title: "Researcher" → "Research lead"');
    expect(card.detail).toContain('Section: "Work" → "Engineering"');
    expect(card.detail).toContain("Default engine/model: claude/sonnet (no variant) → codex/gpt-fixture (no variant)");
  });
  it("shows the model variant on the current selection and its absence on the proposed one", () => {
    const h = harness();
    h.peer.modelSelection = { instanceId: "claude", model: "sonnet", variant: "high" };
    const card = h.propose([{ action: "update", botId: h.peer.id, fields: {
      modelSelection: { instanceId: "codex", model: "gpt-fixture" },
    } }]);
    expect(card.detail).toContain("Default engine/model: claude/sonnet (variant high) → codex/gpt-fixture (no variant)");
  });
});

describe("Full Access team setup", () => {
  it("applies authorized leadership under Full Access with an explicit receipt", async () => {
    const h = harness(); h.autoApply.mockReturnValue(true); h.peer.section = "Engineering";
    const response = await h.submit([{ action: "update", botId: h.peer.id, fields: { chiefOfStaff: true } }, { action: "update", botId: h.chief.id, fields: { chiefOfStaff: false } }]);
    expect(response).toMatchObject({ applied: true, state: "applied" });
    expect(response.detail).toContain("Primary Bot: No → Yes");
    expect(h.peer.chiefOfStaff).toBe(true);
    expect(h.peer.managedSections).toBeUndefined();
  });
  it("creates and updates immediately with one settled receipt and an explicit result", async () => {
    const h = harness(); h.autoApply.mockReturnValue(true);
    const append = vi.spyOn(h.store, "appendMessage");
    const response = await h.submit([specialist("Mira", "Research"), { action: "update", botId: h.peer.id, fields: { title: "Research lead" } }], ["Research"]);
    expect(response).toMatchObject({ applied: true, state: "applied", result: { state: "applied", newTeams: ["Research"], bots: [
      { name: "Mira", action: "created" }, { name: "Ada", action: "updated" },
    ] } });
    expect(h.autoApply).toHaveBeenCalledWith(h.chief.id, h.chief.threadId, expect.objectContaining({ botId: h.chief.id, newTeams: ["Research"] }));
    expect(h.peer.title).toBe("Research lead");
    expect(h.apply).toHaveBeenCalledTimes(1);
    expect(h.messages).toHaveLength(1);
    expect(append.mock.calls[0][1].card).toMatchObject({ answered: "allow", options: [], teamSetupRequest: { resumed: true, result: { state: "applied" } } });
    expect(h.messages.some(({ card }) => card && !card.answered && !card.dismissed)).toBe(false);
    expect(await h.resolve(response.requestId)).toMatchObject({ duplicate: true, result: { state: "applied" } });
    expect(h.apply).toHaveBeenCalledTimes(1);
  });

  it("keeps Ask pending even when the bot default is Full, and applies only after approval", async () => {
    const h = harness(); h.chief.approvalMode = "full";
    const response = await h.submit([specialist("Mira", "Work")]);
    expect(response).toMatchObject({ applied: false, state: "pending" });
    expect(h.apply).not.toHaveBeenCalled();
    expect(h.messages[0].card?.answered).toBeUndefined();
    expect(h.messages[0].card?.options).toEqual(["Apply setup", "Cancel"]);
    expect(await h.resolve(response.requestId)).toMatchObject({ duplicate: false, result: { state: "applied" } });
    expect(await h.resolve(response.requestId)).toMatchObject({ duplicate: true, result: { state: "applied" } });
    expect(h.apply).toHaveBeenCalledTimes(1);
  });

  it("deletes through the same guarded lifecycle without publishing a pending confirmation", async () => {
    const h = harness(); h.autoApply.mockReturnValue(true);
    const response = await h.service.submitDeletion({ botId: h.chief.id, threadId: h.chief.threadId, targetBotId: h.peer.id, reason: "User requested deletion" });
    expect(response).toMatchObject({ state: "applied", applied: true, result: { bots: [{ id: h.peer.id, name: "Ada", action: "deleted" }] } });
    expect(h.store.bot(h.peer.id)).toBeUndefined();
    expect(h.messages[0].card).toMatchObject({ answered: "allow", options: [], teamSetupRequest: { resumed: true } });
    expect(await h.resolve(response.requestId)).toMatchObject({ duplicate: true, result: { state: "applied" } });
    expect(h.deleteBot).toHaveBeenCalledTimes(1);
  });

  it("does not apply setup or start deletion with an expired invocation", async () => {
    const h = harness(); h.autoApply.mockReturnValue(true);
    const canCommit = vi.fn(() => false);
    const source = { botId: h.chief.id, threadId: h.chief.threadId, canCommit };
    expect(await h.service.submit({ ...source, plan: { reason: "Requested setup", operations: [specialist("Mira", "Work")] } }))
      .toMatchObject({ state: "cancelled", applied: false, result: { error: expect.stringContaining("turn has expired") } });
    expect(await h.service.submitDeletion({ ...source, targetBotId: h.peer.id, reason: "remove" }))
      .toMatchObject({ state: "cancelled", applied: false, result: { error: expect.stringContaining("turn has expired") } });
    expect(h.apply).not.toHaveBeenCalled(); expect(h.deleteBot).not.toHaveBeenCalled();
    expect(h.store.bots).toHaveLength(2);
    expect(h.messages.every(({ card }) => card?.expired === true && card.options.length === 0)).toBe(true);
    expect(h.messages.every(({ card }) => !("canCommit" in card!.teamSetupRequest!))).toBe(true);
  });

  it.each(["stopped", "replaced"])("cancels deletion when its invocation is %s during lifecycle checks", async (change) => {
    const h = harness(); h.autoApply.mockReturnValue(true);
    let generation: string | undefined = "original";
    let resume!: () => void;
    const inventory = new Promise<void>((resolve) => { resume = resolve; });
    const remove = h.deleteBot.getMockImplementation()!;
    h.deleteBot.mockImplementation(async (...parameters) => {
      parameters[1]();
      await inventory;
      await remove(...parameters);
    });
    const pending = h.service.submitDeletion({ botId: h.chief.id, threadId: h.chief.threadId,
      targetBotId: h.peer.id, reason: "remove", canCommit: () => generation === "original" });
    expect(h.deleteBot).toHaveBeenCalledTimes(1);
    expect(h.store.bot(h.peer.id)).toBe(h.peer);
    generation = change === "stopped" ? undefined : "replacement";
    resume();
    const response = await pending;
    expect(response).toMatchObject({ state: "cancelled", applied: false, result: { error: expect.stringContaining("turn has expired") } });
    expect(h.store.bot(h.peer.id)).toBe(h.peer);
    expect(h.chief.lastTeamSetupReceipt).toBeUndefined();
    expect(await h.resolve(response.requestId)).toMatchObject({ duplicate: true, result: { state: "cancelled" } });
    expect(h.deleteBot).toHaveBeenCalledTimes(1);
  });

  it("preserves saved deletion when its invocation expires during post-commit cleanup", async () => {
    const h = harness(); h.autoApply.mockReturnValue(true);
    let active = true;
    let resume!: () => void;
    const cleanup = new Promise<void>((resolve) => { resume = resolve; });
    const remove = h.deleteBot.getMockImplementation()!;
    h.deleteBot.mockImplementation(async (...parameters) => {
      await remove(...parameters);
      await cleanup;
      parameters[1]();
    });
    const pending = h.service.submitDeletion({ botId: h.chief.id, threadId: h.chief.threadId,
      targetBotId: h.peer.id, reason: "remove", canCommit: () => active });
    expect(h.store.bot(h.peer.id)).toBeUndefined();
    active = false;
    resume();
    const response = await pending;
    expect(response).toMatchObject({ state: "applied", applied: true, result: {
      bots: [{ id: h.peer.id, action: "deleted" }], error: expect.stringContaining("changes were saved"),
    } });
    expect(await h.resolve(response.requestId)).toMatchObject({ duplicate: true, result: { state: "applied" } });
    expect(h.deleteBot).toHaveBeenCalledTimes(1);
  });

  it("does not retain the invocation lease on an Ask card awaiting a human", async () => {
    const h = harness(); let active = true;
    const response = await h.service.submitDeletion({ botId: h.chief.id, threadId: h.chief.threadId,
      targetBotId: h.peer.id, reason: "remove", canCommit: () => active });
    expect(response.state).toBe("pending");
    expect(h.messages[0].card?.teamSetupRequest).not.toHaveProperty("canCommit");
    active = false;
    expect(await h.resolve(response.requestId)).toMatchObject({ result: { state: "applied" } });
    expect(h.deleteBot).toHaveBeenCalledTimes(1);
  });

  it("exempts only the requesting self-update turn, not siblings or other bots", async () => {
    const h = harness(); h.autoApply.mockReturnValue(true); h.chief.busy = true;
    h.targetBusy.mockImplementation((id, sourceThreadId) => Boolean(h.store.bot(id)?.busy) && sourceThreadId !== h.chief.threadId);
    expect(await h.submit([{ action: "update", botId: h.chief.id, fields: { title: "Updated Chief" } }])).toMatchObject({ state: "applied" });
    expect(h.targetBusy).toHaveBeenCalledWith(h.chief.id, h.chief.threadId);
    h.targetBusy.mockReturnValue(true); // Sibling work remains busy after excluding the source.
    expect(await h.submit([{ action: "update", botId: h.chief.id, fields: { title: "Must not apply" } }])).toMatchObject({ state: "cancelled", applied: false });
    expect(h.chief.title).toBe("Updated Chief");
    h.peer.busy = true;
    await expect(h.submit([{ action: "update", botId: h.peer.id, fields: { title: "Must not apply" } }])).rejects.toThrow(/Stop @Ada/);
    expect(h.targetBusy).toHaveBeenCalledWith(h.peer.id, undefined);
    expect(h.apply).toHaveBeenCalledTimes(1);
  });

  it("retains model, scope, source, permission-field and deletion safety checks", async () => {
    const h = harness(); h.autoApply.mockReturnValue(true);
    await expect(h.submit([specialist("Mira", "Private")])).rejects.toThrow(/authorized/);
    await expect(h.submit([specialist("Mira", "Work", { instanceId: "claude", model: "unknown" })])).rejects.toThrow(/catalog/);
    await expect(h.submit([{ action: "update", botId: h.peer.id, fields: { approvalMode: "full" } }])).rejects.toThrow();
    await expect(h.service.submitDeletion({ botId: h.chief.id, threadId: h.chief.threadId, targetBotId: h.chief.id, reason: "remove" })).rejects.toThrow(/authorized/);
    h.peer.busy = true;
    await expect(h.service.submitDeletion({ botId: h.chief.id, threadId: h.chief.threadId, targetBotId: h.peer.id, reason: "remove" })).rejects.toThrow(/working/);
    h.removeSource();
    await expect(h.submit([specialist("Mira", "Work")])).rejects.toThrow(/conversation/);
    expect(h.messages).toHaveLength(0); expect(h.apply).not.toHaveBeenCalled(); expect(h.deleteBot).not.toHaveBeenCalled();
  });

  it("keeps shared-computer change guards and rechecks the direct apply before mutation", async () => {
    const h = harness(); h.autoApply.mockReturnValue(true);
    h.validateChange.mockImplementation(() => { throw new TeamSetupError("Team computer is in use", 409); });
    expect(await h.submit([{ action: "update", botId: h.peer.id, fields: { section: "Engineering" } }])).toMatchObject({ state: "cancelled", applied: false, result: { error: "Team computer is in use" } });
    expect(h.validateChange).toHaveBeenCalledWith(h.peer, expect.objectContaining({ section: "Engineering" }));
    h.autoApply.mockReset().mockReturnValueOnce(true).mockReturnValue(false);
    expect(await h.submit([specialist("Mira", "Work")])).toMatchObject({ state: "cancelled", applied: false, result: { error: expect.stringContaining("no longer applies this setup directly") } });
    expect(h.apply).not.toHaveBeenCalled();
  });

  it("returns failure without an approval card or success claim when storage fails", async () => {
    const h = harness(); h.autoApply.mockReturnValue(true);
    h.apply.mockImplementation(() => { throw new Error("fixture disk full"); });
    const response = await h.submit([specialist("Mira", "Work")]);
    expect(response).toMatchObject({ state: "failed", applied: false, result: { state: "failed", bots: [], error: "fixture disk full" } });
    expect(h.store.bots).toHaveLength(2);
    expect(h.messages[0].card).toMatchObject({ expired: true, options: [], teamSetupRequest: { resumed: true } });
    expect(await h.resolve(response.requestId)).toMatchObject({ duplicate: true, result: { state: "failed" } });
    expect(h.apply).toHaveBeenCalledTimes(1);
  });

  it("distinguishes an unapplied deletion failure from saved deletion with cleanup failure", async () => {
    const h = harness(); h.autoApply.mockReturnValue(true);
    const args = { botId: h.chief.id, threadId: h.chief.threadId, targetBotId: h.peer.id, reason: "remove" };
    const remove = h.deleteBot.getMockImplementation()!;
    h.deleteBot.mockImplementation(async () => { throw new Error("fixture write failed"); });
    expect(await h.service.submitDeletion(args)).toMatchObject({ state: "failed", applied: false });
    expect(h.store.bot(h.peer.id)).toBe(h.peer);
    h.deleteBot.mockImplementation(async (...parameters) => { await remove(...parameters); throw new Error("fixture cleanup failed"); });
    expect(await h.service.submitDeletion(args)).toMatchObject({ state: "applied", applied: true, result: { error: expect.stringContaining("cleanup needs attention") } });
    expect(h.store.bot(h.peer.id)).toBeUndefined();
  });

  it("preserves an applied result when only writing its settled chat receipt fails", async () => {
    const h = harness(); h.autoApply.mockReturnValue(true);
    vi.spyOn(h.store, "appendMessage").mockImplementation(() => { throw new Error("fixture transcript write failed"); });
    expect(await h.submit([specialist("Mira", "Work")])).toMatchObject({ state: "applied", applied: true, result: { error: expect.stringContaining("could not be added") } });
    expect(h.chief.lastTeamSetupReceipt?.result.state).toBe("applied");
    expect(h.apply).toHaveBeenCalledTimes(1);
    expect(h.messages).toHaveLength(0);
  });
});

describe("one new bot asked for by a bot that is not a Primary Bot (2026-10-17)", () => {
  function creatorHarness(mayCreateBots: boolean) {
    const bots: BotRecord[] = [];
    const messages: Array<{ id: string; card?: OptionCardData }> = [];
    const add = (id: string, overrides: Partial<BotRecord> = {}) => {
      const value: BotRecord = { id, threadId: `${id}-thread`, name: id, title: "", description: "", soul: "", section: "Work",
        notifications: true, color: "blue", unread: false, createdAt: 1, resumeCursors: {}, modelSelection: { instanceId: "claude", model: "sonnet" }, ...overrides };
      bots.push(value); return value;
    };
    add("Clive", { chiefOfStaff: true });
    const maker = add("Ada");
    const applied: TeamSetupRequest[] = [];
    const store = { bots, bot: (id: string) => bots.find((item) => item.id === id), messagesFor: () => messages,
      appendMessage: (_thread: string, input: { card: OptionCardData }) => { const message = { id: `message-${messages.length}`, card: input.card }; messages.push(message); return message; },
      patchMessage: (_thread: string, id: string, patch: { card: OptionCardData }) => { const message = messages.find((item) => item.id === id); if (!message) return null; Object.assign(message, patch); return message; },
      applyTeamSetup: (request: TeamSetupRequest): TeamSetupResult => {
        applied.push(request);
        return { state: "applied", newTeams: [], bots: request.operations.map((op) => ({ id: op.botId, name: op.fields.name ?? "", action: "created" as const })) };
      },
    };
    const service = new TeamSetupRequestService({ checkFolder: anyWorkingFolder.forBot, store, teams: (_owner) => ["", "Work", "Engineering"], maxBots: 100, canAccessTeam,
      canPersist: () => ({ ok: true }), ownsThread: () => true, targetBusy: () => false, deleteBot: async () => {}, autoApply: () => false,
      validateModel: () => null, mayCreateBots: (bot) => mayCreateBots && !bot.chiefOfStaff });
    const submit = (operations: unknown[], extra: Record<string, unknown> = {}) => service.submit({ botId: maker.id, threadId: maker.threadId,
      plan: { reason: "Add a checker", operations, ...extra } });
    return { service, maker, applied, messages, submit };
  }

  it("shows one card for one bot in its own team and applies it on Allow", async () => {
    const h = creatorHarness(true);
    const card = await h.submit([specialist("Theo", "Work")]);
    expect(card).toMatchObject({ state: "pending", applied: false });
    expect(card.detail).toContain("After this decision @Ada continues once with the result.");
    const resolved = await h.service.resolve({ botId: h.maker.id, threadId: h.maker.threadId, requestId: card.requestId, behavior: "allow" });
    expect(resolved?.result.state).toBe("applied");
    expect(h.applied).toHaveLength(1);
  });

  it("refuses anything beyond one new bot in its own team", async () => {
    const h = creatorHarness(true);
    const refused = async (operations: unknown[], extra: Record<string, unknown> = {}) => {
      await expect(h.submit(operations, extra)).rejects.toMatchObject({ status: 403 });
    };
    await refused([specialist("Theo", "Engineering")]);
    await refused([specialist("Theo", "Work"), specialist("Uma", "Work")]);
    await refused([{ ...specialist("Theo", "Work"), fields: { ...specialist("Theo", "Work").fields, chiefOfStaff: true } }]);
    await refused([{ action: "update", botId: "Clive", fields: { title: "Boss" } }]);
    await refused([specialist("Theo", "Fresh")], { newTeams: ["Fresh"] });
    await expect(h.service.submitDeletion({ botId: h.maker.id, threadId: h.maker.threadId, targetBotId: "Clive", reason: "no" })).rejects.toBeInstanceOf(TeamSetupError);
    expect(h.applied).toHaveLength(0);
  });

  it("refuses a bot the server does not let create bots", async () => {
    const h = creatorHarness(false);
    await expect(h.submit([specialist("Theo", "Work")])).rejects.toMatchObject({ status: 403 });
  });
});

describe("team setup on Approve for me (2026-10-26, the person's own environment)", () => {
  const owners: Record<string, string> = { alice1: "alice@example.test", alice2: "alice@example.test", bob1: "bob@example.test" };
  const base = { fullAccess: false, blocked: false, mode: "auto", ownerTurn: true, orgServer: true, requesterOwner: "alice@example.test",
    ownerOf: (id: string) => owners[id] ?? null };
  const create = { action: "create" as const, botId: "new", fields: { name: "Mira" } };
  const update = (botId: string) => ({ action: "update" as const, botId, fields: { title: "Lead" } });
  const plan = (operations: any[], extra: Record<string, unknown> = {}) => ({ operations, newTeams: [], ...extra }) as any;

  it("applies the person's own create, update and deletion on their own turn", () => {
    expect(teamSetupDirectApply({ ...base, request: plan([create]) })).toBe("owner-auto");
    expect(teamSetupDirectApply({ ...base, request: plan([create, update("alice2")]) })).toBe("owner-auto");
    expect(teamSetupDirectApply({ ...base, request: plan([], { deletion: { botId: "alice2", name: "alice2", expectedRevision: "r" } }) })).toBe("owner-auto");
    // a solo server: new teams are the operator's own too
    expect(teamSetupDirectApply({ ...base, orgServer: false, request: plan([create], { newTeams: ["Research"] }) })).toBe("owner-auto");
    expect(teamSetupDirectApply({ ...base, mode: "ask", fullAccess: true, request: plan([update("bob1")]) })).toBe("full-access");
  });

  it("keeps the card for someone else's bot, a suggestion, another level, a turn that is not theirs, and a new organization team", () => {
    expect(teamSetupDirectApply({ ...base, request: plan([update("bob1")]) })).toBeNull();
    expect(teamSetupDirectApply({ ...base, request: plan([create, update("bob1")]) })).toBeNull();
    expect(teamSetupDirectApply({ ...base, request: plan([], { deletion: { botId: "bob1", name: "bob1", expectedRevision: "r" } }) })).toBeNull();
    expect(teamSetupDirectApply({ ...base, request: plan([update("gone")]) })).toBeNull();
    expect(teamSetupDirectApply({ ...base, fullAccess: true, request: plan([create], { suggestion: true }) })).toBeNull();
    expect(teamSetupDirectApply({ ...base, request: plan([create], { suggestion: true }) })).toBeNull();
    for (const mode of ["ask", "edits", "custom"]) expect(teamSetupDirectApply({ ...base, mode, request: plan([create]) }), mode).toBeNull();
    expect(teamSetupDirectApply({ ...base, ownerTurn: false, request: plan([create]) })).toBeNull();
    expect(teamSetupDirectApply({ ...base, blocked: true, request: plan([create]) })).toBeNull();
    expect(teamSetupDirectApply({ ...base, request: plan([create], { newTeams: ["Research"] }) })).toBeNull();
    expect(teamSetupDirectApply({ ...base, requesterOwner: "", ownerOf: () => "", request: plan([update("alice2")]) })).toBeNull();
  });

  it("re-checks the prepared request at apply time and never auto-applies a suggestion through submit", async () => {
    const h = harness(); h.autoApply.mockImplementation(((_bot: string, _thread: string, request: TeamSetupRequest) => !request.operations.some((op) => op.botId === h.peer.id)) as any);
    const own = await h.submit([specialist("Mira", "Work")]);
    expect(own).toMatchObject({ applied: true, state: "applied" });
    const other = await h.submit([{ action: "update", botId: h.peer.id, fields: { title: "Research lead" } }]);
    expect(other).toMatchObject({ applied: false, state: "pending" });
    const suggested = await h.service.submit({ botId: h.chief.id, threadId: h.chief.threadId, suggestion: true, plan: { reason: "Maybe", operations: [specialist("Theo", "Work")] } });
    expect(suggested).toMatchObject({ applied: false, state: "pending" });
  });
});

// #2669: the Primary Bot imports a plugin as a team for its person.
describe("import_plugin_team", () => {
  const plugin = { marketplace: "pulsatrix", plugin: "pulsatrix-dev", team: "Architects", bots: [{ name: "px-architect", model: "claude-fable-5-1", tools: ["Read", "Grep"] }] };
  const importPlugin = vi.fn(async (request: TeamSetupRequest): Promise<TeamSetupResult> => ({ state: "applied", newTeams: [request.pluginImport!.team], bots: [{ id: "new-1", name: "px-architect", action: "created" }] }));

  it("waits on one card with the bots, their model and tools, and an Always allow rule", async () => {
    const h = harness(undefined, { importPlugin });
    const response = await h.service.submitPluginImport({ botId: h.chief.id, threadId: h.chief.threadId, reason: "", plugin });
    expect(response).toMatchObject({ applied: false, state: "pending" });
    const card = h.messages[0]!.card!;
    expect(card.title).toBe("Import pulsatrix-dev as the team Architects?");
    expect(card.options).toEqual(["Import team", "Cancel"]);
    expect(JSON.stringify(card)).toContain("claude-fable-5-1");
    expect(card.ownerRule).toBeTruthy();
    expect(teamSetupRuleCandidate({ pluginImport: plugin })).toMatchObject({ tool: "sagax:team_setup", scope: { action: "import_plugin" } });
    expect(importPlugin).not.toHaveBeenCalled();
    expect((await h.resolve(response.requestId))?.result).toMatchObject({ state: "applied", newTeams: ["Architects"] });
    expect(importPlugin).toHaveBeenCalledTimes(1);
  });

  it("imports at once under a kept Always allow rule", async () => {
    const h = harness(undefined, { importPlugin, keptRule: () => ({ id: "rule-1", behavior: "allow", description: "Import plugin teams" }) });
    importPlugin.mockClear();
    const response = await h.service.submitPluginImport({ botId: h.chief.id, threadId: h.chief.threadId, reason: "", plugin });
    expect(response).toMatchObject({ applied: true, state: "applied" });
    expect(importPlugin).toHaveBeenCalledTimes(1);
  });

  it("is the Primary Bot's tool only", async () => {
    const h = harness(undefined, { importPlugin });
    await expect(h.service.submitPluginImport({ botId: h.peer.id, threadId: h.peer.threadId, reason: "", plugin })).rejects.toThrow(/Primary Bot/);
  });
});

describe("bulk team setup (40 bots) and soulAppend", () => {
  it("switches the model of 40 existing bots in one setup, while still reviewing at most eight new bots", async () => {
    const h = harness();
    const team = Array.from({ length: 39 }, (_, index) => h.bot(`Worker${index}`));
    const switchModel = (bot: BotRecord) => ({ action: "update", botId: bot.id, fields: { modelSelection: { instanceId: "claude", model: "opus" } } });
    const card = h.propose([h.peer, ...team].map(switchModel));
    expect(card.title).toBe("Apply setup for 40 bots?");
    expect((await h.resolve(card.requestId))?.result.state).toBe("applied");
    expect([h.peer, ...team].every((bot) => bot.modelSelection.model === "opus")).toBe(true);
    expect(() => h.propose([h.peer, ...team, h.bot("Extra")].map(switchModel))).toThrow(/at most 40 bots/);
    expect(() => h.propose(Array.from({ length: 9 }, (_, index) => specialist(`New${index}`, "Work")))).toThrow(/at most 8 new bots/);
  });

  it("adds a rule to the end of each bot's instructions without restating them", async () => {
    const h = harness(); h.autoApply.mockReturnValue(true);
    h.peer.soul = "Verify sources.\n"; const blank = h.bot("Blank");
    const add = (bot: BotRecord) => ({ action: "update", botId: bot.id, fields: { soulAppend: "Reply in English." } });
    const preview = h.propose([add(h.peer), add(blank)]);
    expect(preview.detail).toContain(" Verify sources.");
    expect(preview.detail).toContain("+Reply in English.");
    const response = await h.submit([add(h.peer), add(blank)]);
    expect(response).toMatchObject({ state: "applied", applied: true });
    expect(h.peer.soul).toBe("Verify sources.\n\nReply in English.");
    expect(blank.soul).toBe("Reply in English.");
    const twice = h.propose([{ action: "update", botId: blank.id, fields: { soulAppend: "Be brief." } }, { action: "update", botId: blank.id, fields: { soulAppend: "Cite sources." } }]);
    expect(twice.detail).toContain("+Be brief.");
    expect(twice.detail).toContain("+Cite sources.");
  });

  it("refuses an added rule on a new bot, beside replacement instructions, or where re-saving would redact existing text", () => {
    const h = harness();
    expect(() => h.propose([{ action: "update", botId: h.peer.id, fields: { soul: "New.", soulAppend: "More." } }])).toThrow(/either soul or soulAppend/);
    expect(() => h.propose([{ ...specialist("Mira", "Work"), fields: { ...specialist("Mira", "Work").fields, soul: undefined, soulAppend: "More." } }])).toThrow(/soulAppend only adds to an existing bot/);
    const outsider = h.bot("Outsider", { section: "Private", soul: `Use key sk-${"b".repeat(24)} for the API.` });
    expect(() => h.propose([{ action: "update", botId: outsider.id, fields: { soulAppend: "More." } }])).toThrow(/Private|authorized/);
    h.peer.soul = `Use key sk-${"a".repeat(23)}1 for the API.`;
    expect(() => h.propose([{ action: "update", botId: h.peer.id, fields: { soulAppend: "More." } }])).toThrow(/credential-like text/);
    h.peer.soul = "Paste keys after -----BEGIN RSA PRIVATE KEY----- and keep them out of chat.";
    expect(() => h.propose([{ action: "update", botId: h.peer.id, fields: { soulAppend: "Stop at -----END RSA PRIVATE KEY-----." } }])).toThrow(/credential-like text/);
  });
});

describe("department review", () => {
  const plan = { reason: "Tidy", renameTeams: [{ from: "Work", to: "Studio" }], deleteEmptyTeams: ["Empty"], sectionOrder: ["Design", "Studio"] };
  function setup(french = false, liveTurn = () => "first") {
    let rows = [{ name: "Work", items: ["bot:Ada"] }, { name: "Empty", items: [] }, { name: "Design", items: [] }];
    const departments = {
      read: () => ({ rows }),
      write: vi.fn((_chief: BotRecord, next: { rows: typeof rows }, _renames?: unknown, _proposing?: unknown, _french?: boolean) => { rows = next.rows; }),
    };
    const h = harness(undefined, { departments, french: () => french, liveTurn });
    const propose = (input: unknown = plan) => h.service.propose({ botId: h.chief.id, threadId: h.chief.threadId, plan: input });
    return { ...h, departments, propose, rows: () => rows };
  }
  it.each([false, true])("warns about a shared rename only for teams with members (French %s)", french => {
    const h = setup(french);
    const note = french ? "Les membres de l’équipe verront son nouveau nom." : "Team members will see the new team name.";
    expect(h.propose().detail).not.toContain(note);
    const shared = setup(french);
    Object.assign(shared.departments, { hasOtherMembers: () => true });
    expect(shared.propose().detail).toContain(note);
  });
  it("keeps the immediate receipt in French", async () => {
    const h = setup(true);
    h.autoApply.mockReturnValue(true);
    await h.service.submit({ botId: h.chief.id, threadId: h.chief.threadId, plan });
    expect(h.messages[0].card?.title).toBe("Départements réorganisés");
    expect(h.departments.write.mock.lastCall?.[4]).toBe(true);
  });
  it("reviews all three edits once and restores the original departments on undo", async () => {
    const h = setup();
    const before = structuredClone(h.rows());
    const card = h.propose();
    // The review card exposes the full plan only after a paragraph break.
    expect(card.detail).toContain("Why: Tidy\n\nRename department");
    expect(card.detail).toContain("Studio");
    expect(card.detail).toContain("Empty");
    expect(h.departments.write).not.toHaveBeenCalled();
    expect((await h.resolve(card.requestId))?.result.state).toBe("applied");
    expect(h.rows()).toEqual([{ name: "Design", items: [] }, { name: "Studio", items: ["bot:Ada"] }]);
    const undo = h.propose({ reason: "Restore", undoDepartments: true });
    expect((await h.resolve(undo.requestId))?.result.state).toBe("applied");
    expect(h.rows()).toEqual(before);
  });
  it.each([
    ["rename", { reason: "Rename", renameTeams: plan.renameTeams }],
    ["order only", { reason: "Sort", sectionOrder: ["Design", "Work", "Empty"] }],
  ] as const)("restores a released %s receipt when another folder now exposes its team", async (_, change) => {
    const h = setup();
    const original = structuredClone(h.rows());
    expect((await h.resolve(h.propose(change).requestId))?.result.state).toBe("applied");
    const undoRecord = h.chief.lastTeamSetupReceipt!.undo!;
    undoRecord.revision = undoRecord.revision.replace(/^v2:/, "");
    // The released adapter read just the folders. After restart it also sees team ids.
    Object.assign(h.rows().find(row => row.name === "Design")!, { teamId: "design" });
    const undo = h.propose({ reason: "Restore", undoDepartments: true });
    expect((await h.resolve(undo.requestId))?.result.state).toBe("applied");
    expect(h.rows()).toEqual(original);
  });
  it("rejects a pending rename when a team appears behind a folder", async () => {
    const h = setup();
    const card = h.propose();
    Object.assign(h.rows()[0]!, { teamId: "new" });
    expect((await h.resolve(card.requestId))?.result.state).toBe("cancelled");
    expect(h.departments.write).not.toHaveBeenCalled();
  });
  it("rejects undo when a team appears after a folder-only edit", async () => {
    const h = setup();
    await h.resolve(h.propose().requestId);
    Object.assign(h.rows()[1]!, { teamId: "new" });
    expect(() => h.propose({ reason: "Restore", undoDepartments: true })).toThrow("No unchanged department plan to undo");
  });
  it("rejects a current undo after a team is replaced under the same name", async () => {
    const h = setup();
    Object.assign(h.rows()[2]!, { teamId: "original" });
    await h.resolve(h.propose().requestId);
    Object.assign(h.rows()[0]!, { teamId: "replacement" });
    expect(() => h.propose({ reason: "Restore", undoDepartments: true })).toThrow("No unchanged department plan to undo");
  });
  it.each([false, true])("checks a pending card across an update (folder edited %s)", async edited => {
    const h = setup();
    const card = h.propose();
    const saved = h.messages[0]!.card!.teamSetupRequest!.departments!;
    saved.revision = saved.revision.replace(/^v2:/, "");
    Object.assign(h.rows()[2]!, { teamId: "design" });
    if (edited) h.rows()[2]!.items.push("bot:New");
    expect((await h.resolve(card.requestId))?.result.state).toBe(edited ? "cancelled" : "applied");
  });
  it("says on the undo card which departments come back, without a second Cancel", async () => {
    for (const french of [false, true]) {
      const h = setup(french);
      await h.resolve(h.propose().requestId);
      const undo = h.propose({ reason: "Restore", undoDepartments: true });
      const card = h.messages.at(-1)!.card!;
      expect(undo.title).toBe(french ? "Rétablir les départements d'avant ?" : "Restore previous departments?");
      expect(card.options).toEqual(french ? ["Rétablir", "Annuler"] : ["Restore", "Cancel"]);
      expect(undo.detail.split("\n").filter(line => line.includes("Empty") && !line.includes("→")))
        .toEqual([french ? "Recréer le département «\u00a0Empty\u00a0»" : 'Recreate department "Empty"']);
    }
  });
  it.each([
    ["folding", { [SIDEBAR_COLLAPSED_SECTIONS_KEY]: ["section:Design"] }, true],
    ["reordering", { [SIDEBAR_SECTION_ORDER_KEY]: ["section:Studio", "section:Design"] }, false],
    ["nesting", { [SECTION_PARENTS_KEY]: { parents: { Studio: "Design" } } }, false],
    ["renaming", { [PERSONAL_SECTIONS_KEY]: { sections: [{ name: "Design", items: [] }, { name: "Atelier", items: ["bot:Ada"] }] } }, false],
    ["creating", { [PERSONAL_SECTIONS_KEY]: { sections: [{ name: "Design", items: [] }, { name: "Studio", items: ["bot:Ada"] }, { name: "Mine", items: [] }] } }, false],
  ] as const)("on an organization server, %s by hand after a plan", async (_name, edit, undoable) => {
    const text = (values: object) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, JSON.stringify(value)]));
    let preferences: Record<string, string> = text({
      [PERSONAL_SECTIONS_KEY]: { sections: [{ name: "Work", items: ["bot:Ada"] }, { name: "Empty", items: [] }, { name: "Design", items: [] }] },
      [SECTION_PARENTS_KEY]: { parents: {} },
      [SIDEBAR_SECTION_ORDER_KEY]: ["section:Work", "section:Empty", "section:Design"],
      [SIDEBAR_COLLAPSED_SECTIONS_KEY]: ["section:Work", "section:Empty"],
    });
    const departments = createDepartmentAdapter({
      store: { bots: [], groups: [], bot: () => ({}), group: () => ({}) } as never, computers: {} as never, owner: () => "ada", teams: () => [], settled: vi.fn(),
      preferences: { get: () => ({ preferences }) as never, merge: (_owner, patch) => { preferences = { ...preferences, ...patch as Record<string, string> }; return {} as never; } },
    });
    const h = harness(undefined, { departments });
    const propose = (input: unknown) => h.service.propose({ botId: h.chief.id, threadId: h.chief.threadId, plan: input });
    await h.resolve(propose(plan).requestId);
    const waiting = propose({ reason: "Restore", undoDepartments: true });
    preferences = { ...preferences, ...text(edit) };
    const mine = preferences;
    const result = (await h.resolve(waiting.requestId))?.result;
    if (!undoable) {
      expect(result).toMatchObject({ state: "cancelled", error: "Departments changed. Review a new plan." });
      expect(preferences).toEqual(mine);
      expect(() => propose({ reason: "Restore", undoDepartments: true })).toThrow("No unchanged department plan to undo");
      return;
    }
    expect(result?.state).toBe("applied");
    expect(JSON.parse(preferences[SIDEBAR_SECTION_ORDER_KEY]!)).toEqual(["section:Work", "section:Empty", "section:Design"]);
    // Design as folded by hand, Work as unfolded, Empty as it was when removed.
    expect(JSON.parse(preferences[SIDEBAR_COLLAPSED_SECTIONS_KEY]!)).toEqual(["section:Design", "section:Empty"]);
  });
  it("closes the card's text in the person's language", async () => {
    const h = setup(true);
    expect(h.propose().detail.split("\n").at(-1)).toBe("Le bot principal reprendra après ta décision.");
    h.autoApply.mockReturnValue(true);
    expect((await h.service.submit({ botId: h.chief.id, threadId: h.chief.threadId, plan })).detail.split("\n").at(-1)).toBe("Le niveau d'approbation permet ce changement immédiat.");
  });
  it("titles an immediate undo as a restore", async () => {
    const h = setup(true);
    h.autoApply.mockReturnValue(true);
    const submit = (input: unknown) => h.service.submit({ botId: h.chief.id, threadId: h.chief.threadId, plan: input });
    await submit(plan);
    await submit({ reason: "Restore", undoDepartments: true });
    expect(h.messages.at(-1)?.card?.title).toBe("Départements rétablis");
  });
  it("gives the stale-plan reason a code the card can translate", async () => {
    const h = setup(true);
    const card = h.propose();
    h.rows()[2].items.push("bot:New");
    await h.resolve(card.requestId);
    expect(h.messages[0].card).toMatchObject({ expired: true, heldCode: "approval.departments.changed" });
  });
  it.each(["first", "next"])("only exempts the card's own turn when answered during %s", async active => {
    let turn = "first";
    const h = setup(false, () => turn);
    const card = h.propose();
    turn = active;
    h.departments.write.mockImplementationOnce((_chief, _next, _renames, proposing) => {
      if (!proposing) throw new Error(en["approval.departments.busy"]);
    });
    await h.resolve(card.requestId);
    if (active === "next") expect(h.messages[0].card).toMatchObject({ expired: true, heldCode: "approval.departments.busy" });
    else expect(h.apply).toHaveBeenCalledOnce();
  });
  it("sets the proposing turn apart only when the bot works nowhere else", async () => {
    const h = setup();
    h.autoApply.mockReturnValue(true);
    const submit = (input: unknown) => h.service.submit({ botId: h.chief.id, threadId: h.chief.threadId, plan: input });
    await submit(plan);
    expect(h.targetBusy).toHaveBeenLastCalledWith(h.chief.id, h.chief.threadId);
    expect(h.departments.write.mock.lastCall?.[3]).toEqual({ botId: h.chief.id, threadId: h.chief.threadId });
    h.targetBusy.mockReturnValue(true);
    await submit({ reason: "Restore", undoDepartments: true });
    expect(h.departments.write.mock.lastCall?.[3]).toBeUndefined();
  });
  it.each(["approval.departments.nameTaken", "approval.departments.busy", "approval.departments.roomBusy", "approval.departments.full"] as const)("gives %s a code the card can translate", async (key) => {
    const h = setup(true);
    h.autoApply.mockReturnValue(true);
    expect(en[key]).toBeTruthy();
    h.departments.write.mockImplementationOnce(() => { throw new Error(en[key]); });
    await h.service.submit({ botId: h.chief.id, threadId: h.chief.threadId, plan });
    expect(h.messages[0].card).toMatchObject({ expired: true, held: en[key], heldCode: key });
    expect(fr[key]).not.toBe(en[key]);
  });
  it("cancels the entire plan when an empty department gains a room", async () => {
    const h = setup();
    const card = h.propose();
    h.rows()[1].items.push("group:room");
    expect((await h.resolve(card.requestId))?.result.state).toBe("cancelled");
    expect(h.departments.write).not.toHaveBeenCalled();
  });
  it("rejects removal of a populated department without a rename", () => {
    expect(() => setup().propose({ reason: "Tidy", deleteEmptyTeams: ["Work"] })).toThrow(/Only empty departments/);
  });
  it("rejects a stale plan even when every edit is still valid", async () => {
    const h = setup();
    const card = h.propose();
    h.rows()[2].items.push("bot:New");
    expect((await h.resolve(card.requestId))?.result).toMatchObject({ state: "cancelled", error: "Departments changed. Review a new plan." });
    expect(h.departments.write).not.toHaveBeenCalled();
  });
  it("rolls back the written departments when saving the receipt fails", async () => {
    const h = setup();
    const before = structuredClone(h.rows());
    const card = h.propose();
    h.apply.mockImplementationOnce(() => { throw new Error("Save failed"); });
    expect((await h.resolve(card.requestId))?.result).toMatchObject({ state: "failed", error: "Save failed" });
    expect(h.departments.write).toHaveBeenCalledTimes(2);
    expect(h.rows()).toEqual(before);
  });
  it("rejects collisions, stale names and duplicate positions", () => {
    const h = setup();
    for (const change of [{ renameTeams: [{ from: "Work", to: "Design" }] },
      { sectionOrder: ["Work"] }, { sectionOrder: ["Studio", "Studio"] }]) {
      expect(() => h.propose({ ...plan, ...change })).toThrow(TeamSetupError);
    }
  });
});
