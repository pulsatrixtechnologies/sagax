import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { persistBotUpdate, type Bot, type InstanceInfo } from "@/state/store";
import { EFFORT_LEVELS } from "../../shared/wire";
import {
  applyTeamPlan,
  planNeedsLocalAutoConsent,
  planTeamChange,
  TEAM_APPROVAL_MODES,
  teamBots,
  teamEffortChoices,
  teamModelChoices,
  teamResultCounts,
} from "./team-bulk-settings";
import { TeamSettingsRows } from "@/components/TeamSettingsDialog";
import { TeamMenuItems } from "@/components/Sidebar";

vi.mock("@/components/DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({}) }));

const engine = (instanceId: string, driverKind: string, models: string[], extra: Partial<InstanceInfo> = {}) => ({
  instanceId, driverKind, displayName: instanceId[0]!.toUpperCase() + instanceId.slice(1), enabled: true,
  snapshot: { state: "available" },
  models: { default: models[0]!, options: models.map((id) => ({ id, label: id })) },
  ...extra,
}) as unknown as InstanceInfo;

const instances = [
  engine("claude", "claudeAgent", ["opus", "sonnet"], { capabilities: { effortLevels: ["low", "medium", "high", "max"] } }),
  engine("codex", "codex", ["gpt-5", "gpt-5-mini"], { capabilities: { effortLevels: ["low", "medium", "high", "xhigh"] } }),
  engine("pi", "pi", ["local"], { capabilities: { modelVariants: true } }),
];

const bot = (id: string, fields: Partial<Bot> = {}) => ({
  id, threadId: `${id}-t`, name: id, title: "", description: "", notifications: true, color: "blue", unread: false,
  modelSelection: { instanceId: "claude", model: "opus" }, section: "Editing Team", ...fields,
}) as Bot;

describe("team-wide settings", () => {
  it("collects a team's visible bots, General being the bots without a team", () => {
    const bots = [bot("a"), bot("b", { section: " Editing Team " }), bot("c", { hidden: true }), bot("d", { section: undefined })];
    expect(teamBots(bots, "Editing Team").map((b) => b.id)).toEqual(["a", "b"]);
    expect(teamBots(bots, "").map((b) => b.id)).toEqual(["d"]);
  });

  it("plans an approval level per bot: unchanged, busy, unsupported and Approve for me on every thread", () => {
    const bots = [
      bot("ask"),
      bot("already", { approvalMode: "auto" }),
      bot("busy", { busy: true }),
      bot("antigravity", { modelSelection: { instanceId: "ag", model: "x" } }),
    ];
    const plan = planTeamChange(bots, [...instances, engine("ag", "antigravityAgent", ["x"])], { kind: "approval", mode: "auto" });
    expect(plan.map((row) => row.status)).toEqual(["apply", "unchanged", "skip", "skip"]);
    expect(plan[0]).toMatchObject({ patch: { approvalMode: "auto", applyToAllThreads: true } });
    expect(plan[2]).toMatchObject({ reason: expect.stringMatching(/busy/) });
    // Antigravity's picker offers no Auto: the team change says so instead of
    // writing a level that bot's own panel would never offer.
    const auto = planTeamChange([bots[3]!], [engine("ag", "antigravityAgent", ["x"])], { kind: "approval", mode: "auto" });
    expect(TEAM_APPROVAL_MODES).not.toContain("full");
    expect(auto[0]).toMatchObject({ status: "skip", reason: "Ag does not offer this approval level" });
    expect(planTeamChange([bot("codex", { modelSelection: { instanceId: "codex", model: "gpt-5" } })], instances,
      { kind: "approval", mode: "edits" })[0]).toMatchObject({ status: "skip" });
  });

  it("offers Antigravity's own Auto to the bot's owner only, an older saved Auto included", () => {
    const ag = [engine("ag", "antigravityAgent", ["x"])];
    const plan = (fields: Partial<Bot>) => planTeamChange(
      [bot("ag", { modelSelection: { instanceId: "ag", model: "x" }, ownerUserId: "pr_ada", antigravityAuto: "offered", ...fields })],
      ag, { kind: "approval", mode: "auto" }, { viewerId: "pr_ada" })[0]!;
    const chosen = { status: "apply", patch: { approvalMode: "auto", chooseAntigravityAuto: true } };
    expect(plan({})).toMatchObject(chosen);
    expect(plan({ approvalMode: "auto" })).toMatchObject(chosen);
    expect(plan({ approvalMode: "auto", antigravityAuto: "selected" }).status).toBe("unchanged");
    expect(plan({ ownerUserId: "pr_fern" }).status).toBe("skip");
  });

  it("sends every level to each bot and every one of its threads, the same way, as the bot API receives it", async () => {
    // Each bot has a thread opened with New thread that kept its own level.
    const withOpened = (id: string, botMode: "ask" | "full", threadMode: "ask" | "full") => bot(id, { approvalMode: botMode, tasks: [
      { threadId: `${id}-t`, title: "Main", createdAt: 1 }, { threadId: `${id}-new`, title: "New thread", createdAt: 2, approvalMode: threadMode },
    ] });
    const bots = [withOpened("a", "ask", "full"), withOpened("b", "full", "ask")];
    for (const mode of TEAM_APPROVAL_MODES) {
      const sent: unknown[] = [];
      const request = vi.fn(async (path: string, init?: RequestInit) => {
        sent.push([path, JSON.parse(String(init?.body))]);
        return { bot: bots[0]! };
      });
      const plan = planTeamChange(bots, instances, { kind: "approval", mode });
      await applyTeamPlan(plan, (target, patch) => persistBotUpdate(target.id, patch, new AbortController().signal, request, undefined, target));
      expect(sent, mode).toEqual(bots.map((target) => [`/api/bots/${target.id}`, { approvalMode: mode, applyToAllThreads: true }]));
    }
  });

  it("sends a model as a bulk change, so each bot's threads with a model of their own keep it", async () => {
    const request = vi.fn(async (_path: string, _init?: RequestInit) => ({ bot: bot("a") }));
    const plan = planTeamChange([bot("a")], instances, { kind: "model", model: "sonnet" });
    await applyTeamPlan(plan, (target, patch) => persistBotUpdate(target.id, patch, new AbortController().signal, request, undefined, target));
    expect(request.mock.calls.map(([path, init]) => [path, JSON.parse(String(init?.body))])).toEqual([
      ["/api/bots/a", { modelSelection: { instanceId: "claude", model: "sonnet" }, keepThreadModels: true, teamApply: true }],
    ]);
  });

  it("sets the team computer on the bots that follow the team, and leaves a bot's own computer alone (I2)", () => {
    const plan = planTeamChange([
      bot("follows"),
      bot("already", { computer: "cloud" }),
      bot("own", { computer: "local", teamOverrides: ["computer"] }),
      bot("busy", { busy: true }),
    ], instances, { kind: "computer", computer: "cloud" });
    expect(plan.map((row) => row.status)).toEqual(["apply", "unchanged", "skip", "skip"]);
    expect(plan[0]).toMatchObject({ patch: { computer: "cloud", teamApply: true } });
    expect(plan[2]).toMatchObject({ reason: "it has its own setting" });
  });

  it("Auto clears the bot computer so it runs where the server decides (I2)", () => {
    const [row] = planTeamChange([bot("a", { computer: "local" })], instances, { kind: "computer", computer: "auto" });
    expect(row).toMatchObject({ status: "apply", patch: { computer: null, teamApply: true } });
  });

  it("including the bots with their own setting makes them follow the team again (I2)", () => {
    const own = bot("own", { teamOverrides: ["model", "computer"], computer: "cloud" });
    const [computer] = planTeamChange([own], instances, { kind: "computer", computer: "cloud" }, { includeOwn: true });
    expect(computer).toMatchObject({ status: "apply", patch: { computer: "cloud", teamInherit: ["computer"] } });
    const [model] = planTeamChange([own], instances, { kind: "model", model: "opus" }, { includeOwn: true });
    expect(model).toMatchObject({ status: "apply", patch: { modelSelection: { instanceId: "claude", model: "opus" }, teamInherit: ["model"] } });
    expect(planTeamChange([own], instances, { kind: "model", model: "sonnet" })[0]!.status).toBe("skip");
  });

  it("calls a bot already set only when every one of its threads is, and skips one with any thread working", () => {
    const tasks = (...modes: Array<"ask" | "auto" | undefined>) => modes.map((approvalMode, index) => ({ threadId: `t${index}`, title: "T", createdAt: index, approvalMode }));
    const plan = planTeamChange([
      bot("all", { approvalMode: "auto", tasks: tasks(undefined, "auto") }),
      bot("opened", { approvalMode: "auto", tasks: tasks(undefined, "ask") }),
      bot("working", { approvalMode: "ask", tasks: [...tasks(undefined), { threadId: "w", title: "W", createdAt: 9, busy: true }] }),
    ], instances, { kind: "approval", mode: "auto" });
    expect(plan.map((row) => row.status)).toEqual(["unchanged", "apply", "skip"]);
    expect(plan[2]).toMatchObject({ reason: expect.stringMatching(/busy/) });
  });

  it("asks for the local-computer consent only when Auto reaches a bot on this computer", () => {
    expect(planNeedsLocalAutoConsent(planTeamChange([bot("a", { computer: "local" })], instances, { kind: "approval", mode: "auto" }))).toBe(true);
    expect(planNeedsLocalAutoConsent(planTeamChange([bot("a", { computer: "cloud" })], instances, { kind: "approval", mode: "auto" }))).toBe(false);
    expect(planNeedsLocalAutoConsent(planTeamChange([bot("a", { computer: "local" })], instances, { kind: "approval", mode: "ask" }))).toBe(false);
  });

  it("keeps Persistent only for team models that advertise it", () => {
    const catalog = engine("codex", "codex", ["one", "two"], { capabilities: { effortLevels: ["high", "persistent"] } });
    catalog.models.options[0]!.effortLevels = ["persistent"];
    const bots = [bot("a", { modelSelection: { instanceId: "codex", model: "one", effort: "persistent" } })];
    expect(teamEffortChoices(bots, [catalog], EFFORT_LEVELS)).toContain("persistent");
    expect(teamEffortChoices(bots, [catalog], EFFORT_LEVELS, "two")).not.toContain("persistent");
    const [row] = planTeamChange(bots, [catalog], { kind: "model", model: "two" });
    expect(row).toMatchObject({ status: "apply", patch: { modelSelection: { model: "two" } } });
    if (row?.status === "apply") expect(row.patch.modelSelection).not.toHaveProperty("effort");
  });

  it("keeps each bot on its own engine and skips models and efforts that engine does not offer", () => {
    const bots = [
      bot("claude", { modelSelection: { instanceId: "claude", model: "sonnet", effort: "low" } }),
      bot("codex", { modelSelection: { instanceId: "codex", model: "gpt-5" } }),
      bot("pi", { modelSelection: { instanceId: "pi", model: "local", variant: "fast" } }),
      bot("gone", { modelSelection: { instanceId: "removed", model: "m" } }),
    ];
    const toOpus = planTeamChange(bots, instances, { kind: "model", model: "opus" });
    expect(toOpus.map((row) => row.status)).toEqual(["apply", "skip", "skip", "skip"]);
    expect(toOpus[0]).toMatchObject({ patch: { modelSelection: { instanceId: "claude", model: "opus", effort: "low" }, keepThreadModels: true } });
    expect(toOpus[1]).toMatchObject({ reason: "Codex does not offer opus" });
    expect(toOpus[3]).toMatchObject({ reason: "its engine is not available" });

    const high = planTeamChange(bots, instances, { kind: "model", effort: "high" });
    expect(high.map((row) => row.status)).toEqual(["apply", "apply", "skip", "skip"]);
    expect(high[1]).toMatchObject({ patch: { modelSelection: { instanceId: "codex", model: "gpt-5", effort: "high" } } });
    expect(high[2]).toMatchObject({ reason: "Pi uses reasoning variants instead of effort levels" });
    expect(planTeamChange([bots[0]!], instances, { kind: "model", effort: "xhigh" })[0]).toMatchObject({ status: "skip", reason: "Claude does not offer this effort level" });

    // Clearing the effort, and a variant only following its own model.
    expect(planTeamChange([bots[0]!], instances, { kind: "model", effort: null })[0])
      .toMatchObject({ patch: { modelSelection: { instanceId: "claude", model: "sonnet" } } });
    expect(planTeamChange([bots[2]!], instances, { kind: "model", model: "local" })[0]).toMatchObject({ status: "unchanged" });
    expect(planTeamChange([bot("busy", { busy: true })], instances, { kind: "model", model: "sonnet" })[0]).toMatchObject({ status: "skip" });
  });

  it("lists each model once with the engines offering it, and only effort levels some engine offers", () => {
    const bots = [bot("a"), bot("b", { modelSelection: { instanceId: "codex", model: "gpt-5" } })];
    expect(teamModelChoices(bots, instances).map((choice) => `${choice.id}:${choice.engines.join("+")}`))
      .toEqual(["gpt-5:Codex", "gpt-5-mini:Codex", "opus:Claude", "sonnet:Claude"]);
    expect(teamEffortChoices(bots, instances, EFFORT_LEVELS)).toEqual(["low", "medium", "high", "xhigh", "max"]);
  });

  it("applies one bot at a time and reports the server's refusal as the skip reason", async () => {
    const bots = [bot("a"), bot("b"), bot("c", { busy: true }), bot("d", { approvalMode: "auto", computer: "local" }), bot("e", { computer: "local" })];
    const plan = planTeamChange(bots, instances, { kind: "approval", mode: "auto" });
    const order: string[] = [];
    let inFlight = 0;
    const results = await applyTeamPlan(plan, async (target, patch) => {
      inFlight++;
      expect(inFlight).toBe(1);
      order.push(`${target.id}:${JSON.stringify(patch)}`);
      await Promise.resolve();
      inFlight--;
      if (target.id === "b") throw new Error("Stop this bot's turn before changing its approval level");
    }, { acknowledgeLocalAuto: true });
    expect(order).toEqual([
      'a:{"approvalMode":"auto","applyToAllThreads":true}',
      'b:{"approvalMode":"auto","applyToAllThreads":true}',
      'e:{"approvalMode":"auto","applyToAllThreads":true,"acknowledgeLocalAuto":true}',
    ]);
    expect(results.map((row) => row.status)).toEqual(["applied", "skipped", "skipped", "unchanged", "applied"]);
    expect(results[1]).toMatchObject({ reason: "Stop this bot's turn before changing its approval level" });
    expect(teamResultCounts(results)).toEqual({ applied: 2, unchanged: 1, skipped: 2 });
    const markup = renderToStaticMarkup(createElement(TeamSettingsRows, { rows: results }));
    expect(markup).toContain("Skipped: busy. Stop its turn, then try again");
    expect(markup).toContain("Already set");
  });

  it("is offered in the team menu only when the caller passes the owner's action", () => {
    const base = { onAddBots: vi.fn(), onRename: vi.fn(), onShare: vi.fn(), onDelete: vi.fn() };
    expect(renderToStaticMarkup(createElement(TeamMenuItems, base))).not.toContain("Set for all bots");
    expect(renderToStaticMarkup(createElement(TeamMenuItems, { ...base, onSetForAll: vi.fn() }))).toContain("Set for all bots in this team…");
  });
});
