// One answer decides which models may write a summary for a viewer
// (summaryChoiceRefusal, server/messages/summary-use.ts). The list a person
// is offered is every model it accepts (summaryWritersForViewer), and the
// save and every run ask it for the chosen model (writerRefusal).
//
// This test walks every place on generated combinations: the model is on the
// viewer's catalog or not, its engine writes, only chats, is off or is gone,
// the workspace assigns the model or not, and provider policy refuses its
// engine or not. The expected answer is written by hand below. It never
// calls the code under test.
//
// The chosen model's engine always lists a second model the workspace
// assigns, so the walk also shows the answer is given model by model: a
// refused model never hides its neighbour, and never rides on it.
import { serverSource } from "../testing/host-source.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { rowModelWrites, summaryCatalogWriters } from "../../shared/summary-choice.ts";
import { SUMMARY_CANNOT_WRITE, SUMMARY_OFF_LIST, SUMMARY_UNASSIGNED, summaryChoiceRefusal } from "../messages/summary-use.ts";
import { createModelSwitchRoutes } from "../routes/model-switches.ts";
import { createSideJobs } from "../side-jobs.ts";
import { resolveTitleChoice, type TitleHost } from "../threads/owner-title-writer.ts";
import { createInstancesForViewer, summaryWritersForViewer } from "./instancesForViewer.ts";
import { createSummaryTasks } from "./summary-tasks.ts";

type Engine = "writes" | "chat-only" | "off" | "gone";
interface Case { listed: boolean; engine: Engine; assigned: boolean; refused: boolean }

const ENGINES: readonly Engine[] = ["writes", "chat-only", "off", "gone"];
const CASES: Case[] = [];
for (const listed of [true, false]) for (const engine of ENGINES) for (const assigned of [true, false]) for (const refused of [false, true]) CASES.push({ listed, engine, assigned, refused });

const name = (c: Case) => `${c.listed ? "on the viewer's catalog" : "off the viewer's catalog"}, engine ${c.engine}, ${c.assigned ? "assigned" : "not assigned"}, ${c.refused ? "refused by policy" : "allowed by policy"}`;

/** The rule, by hand: on this viewer's catalog, on an engine that is on and
 * can write, assigned to the workspace, and not refused by provider policy. */
const mayWrite = (c: Case) => c.listed && c.engine === "writes" && c.assigned && !c.refused;
/** The neighbour on the same engine is always assigned, so by hand: on the
 * catalog, on an engine that writes, not refused by policy. */
const siblingMayWrite = (c: Case) => c.listed && c.engine === "writes" && !c.refused;

const POLICY = "The organisation does not allow this engine.";
const CHOICE = { instanceId: "small", model: "nimbus-small" };
const SIBLING = { instanceId: "small", model: "nimbus-sibling" };
const BOT = { id: "bot", name: "Ada", modelSelection: { instanceId: "own", model: "nimbus-own" }, ownerUserId: "ada" };

/** `owner` is the bot owner's id as the bot holds it. A person's settings
 * are kept under its clean form ("ada"), as on the server. `installed` is
 * the installation's own choice. */
function world(c: Case, options: { owner?: string; installed?: unknown } = {}) {
  const rawOwner = options.owner ?? "ada";
  const calls: string[] = [];
  const stored: { current: unknown } = { current: undefined };
  const patched: string[][] = [];
  const writer = (instanceId: string) => async (_prompt: string, options?: { model?: string }) => {
    calls.push(`${instanceId}/${options?.model ?? ""}`);
    return "What happens next?\nWho decides it?";
  };
  const live = (instanceId: string) => {
    if (instanceId === "own") return { instanceId, driverKind: "demo", enabled: true, generateText: writer("own") };
    if (instanceId !== "small" || c.engine === "gone") return undefined;
    return { instanceId, driverKind: "demo", enabled: c.engine !== "off", ...(c.engine === "chat-only" ? {} : { generateText: writer("small") }) };
  };
  const described = [
    { instanceId: "own", models: { default: "nimbus-own", options: [{ id: "nimbus-own" }] } },
    ...(c.listed ? [{ instanceId: "small", ...(c.engine === "off" ? { enabled: false } : {}), models: { default: CHOICE.model, options: [{ id: CHOICE.model }, { id: SIBLING.model }] } }] : []),
  ];
  const host = {
    IDENTITY: { kind: "perspicax" },
    cfg: { openaiCompatServers: [], instances: {}, summaryModel: options.installed },
    providerAccountOwner: () => null,
    personalProviderInstances: { visible: () => true, get: () => undefined },
    compatServerOwner: () => undefined,
    compatServerVisible: () => true,
    refusedModelsFor: () => new Set<string>(),
    describeInstances: async () => described.map((row) => ({ ...row, models: { ...row.models, options: [...row.models.options] } })),
    viewerAccountModels: async (_person: string | null, instances: typeof described) => instances,
    piModelServersForViewer: async () => [],
    registry: { instances: () => described, get: live },
    // what index.ts puts on the host: the workspace's assignment and the provider policy
    hostedModels: { allows: (choice: { instanceId: string; model: string }) => choice.instanceId !== CHOICE.instanceId || choice.model !== CHOICE.model || c.assigned },
    policyModelRefusal: (instance: { instanceId: string }) => (instance.instanceId === "small" && c.refused ? POLICY : undefined),
    // the pieces the title after a first reply reads
    personSettings: { get: (owner: string) => ({ summaryModel: (owner === "ada" ? stored.current : undefined) as never }) },
    store: { bot: () => BOT },
    effectiveBotOwner: () => rawOwner,
  };
  const tasks = createSummaryTasks({
    kind: () => "perspicax",
    installation: () => ({ summaryModel: options.installed }),
    person: (owner) => ({ summaryModel: owner === "ada" ? stored.current : undefined }),
    // as the server cleans a person's id before it reads their settings
    personOwner: (principalId) => principalId?.trim().toLowerCase() || null,
    botOwner: () => rawOwner,
    saveInstallation: () => {},
    savePerson: (_owner, value) => { stored.current = value; },
    offered: (owner) => summaryWritersForViewer(host, owner),
    assigned: (value) => host.hostedModels.allows(value),
    policyRefusal: (instanceId) => {
      const engine = live(instanceId);
      return engine ? host.policyModelRefusal(engine) : undefined;
    },
    instance: (instanceId) => live(instanceId),
    // Sender opt-in now travels with the prompt, outside the writer fixture.
    book: (_bot, instance) => (prompt, options) => instance.generateText!(prompt, options),
    replies: () => [{ id: "m1", kind: "text", role: "bot" }],
    patchReply: (_thread, _id, patch) => { patched.push(patch.followUpSuggestions); },
  });
  // what index.ts puts on the host for the title after a first reply: the
  // one reader of the stored choice and the one answer on it
  Object.assign(host, { summaryModelFor: tasks.summaryModelFor, summaryWriterRefusal: tasks.writerRefusal });
  const route = createModelSwitchRoutes({
    org: () => [], owner: () => "ada", mine: () => [], save: () => {}, favorites: () => [], saveFavorites: () => {},
    summaryModel: tasks.route,
  });
  const put = async (summaryModel: unknown) => {
    let status = 0;
    await route({
      req: { headers: { "content-type": "application/json" } }, res: { setHeader: () => {} }, path: "/api/me/models", method: "PUT", auth: {},
      json: (_res: unknown, code: number) => { status = code; }, readBody: async () => ({ summaryModel }),
    } as never);
    return status;
  };
  const jobs = createSideJobs({
    bot: () => BOT,
    instance: (instanceId) => live(instanceId) as never,
    refusal: (instance) => host.policyModelRefusal(instance),
    helper: () => null,
    modelAllowed: (selection) => host.hostedModels.allows(selection),
    assertWithinBudget: () => {},
    book: () => {},
    // as index.ts wires it: the one reader of the stored choice
    summaryModel: (bot) => tasks.summaryModelFor(bot as never),
    summaryRefusal: (choice, bot) => tasks.writerRefusal(choice, bot as never),
  });
  return { host, tasks, put, jobs, calls, stored, patched, live };
}

describe("every place gives the one answer, on every combination", () => {
  it("generates 32 combinations", () => {
    expect(CASES).toHaveLength(2 * 4 * 2 * 2);
    expect(CASES.filter(mayWrite)).toHaveLength(1);
  });

  it("the list offered: the server's list, the mark on the viewer's rows, and the rows the app builds from it", async () => {
    for (const c of CASES) {
      const { host } = world(c);
      const has = (list: ReadonlyArray<{ instanceId: string; model: string }>, model: { instanceId: string; model: string }) =>
        list.some((row) => row.instanceId === model.instanceId && row.model === model.model);
      const server = await summaryWritersForViewer(host, "ada");
      expect(has(server, CHOICE), name(c)).toBe(mayWrite(c));
      expect(has(server, SIBLING), `neighbour: ${name(c)}`).toBe(siblingMayWrite(c));
      const rows = await createInstancesForViewer(() => host)("ada");
      const row = rows.find((candidate: { instanceId: string }) => candidate.instanceId === CHOICE.instanceId);
      // The engine's mark is true as soon as one of its models may write. It
      // was compared with the chosen model alone while the engine had one
      // model; with a neighbour beside it, the engine's mark is the
      // neighbour's answer and the chosen model's own answer is asked below.
      expect(Boolean(row?.canWrite), `row mark: ${name(c)}`).toBe(siblingMayWrite(c));
      for (const model of [CHOICE, SIBLING]) expect(Boolean(row) && rowModelWrites(row, model.model), `model mark ${model.model}: ${name(c)}`).toBe(has(server, model));
      // what the provider list and the title control build from those rows (shared/summary-choice.ts)
      const app = summaryCatalogWriters(rows);
      expect(has(app, CHOICE), `app rows: ${name(c)}`).toBe(mayWrite(c));
      expect(has(app, SIBLING), `app rows, neighbour: ${name(c)}`).toBe(siblingMayWrite(c));
      // the app's list is the server's list, model for model
      expect(app.toSorted((a, b) => `${a.instanceId}/${a.model}`.localeCompare(`${b.instanceId}/${b.model}`)), name(c))
        .toEqual(server.toSorted((a, b) => `${a.instanceId}/${a.model}`.localeCompare(`${b.instanceId}/${b.model}`)));
      // the bot's own engine is never touched by the choice
      expect(rows.find((candidate: { instanceId: string }) => candidate.instanceId === "own")?.canWrite, name(c)).toBe(true);
    }
  });

  it("the save: a model is kept exactly when it is offered, and a refusal keeps nothing", async () => {
    for (const c of CASES) {
      const { put, stored, tasks } = world(c);
      expect(await put(CHOICE), name(c)).toBe(mayWrite(c) ? 200 : 400);
      expect(stored.current, name(c)).toEqual(mayWrite(c) ? CHOICE : undefined);
      expect((await tasks.writerRefusal(CHOICE, "ada")) === null, name(c)).toBe(mayWrite(c));
      // the neighbour on the same engine is saved exactly when it is offered
      expect(await put(SIBLING), `neighbour: ${name(c)}`).toBe(siblingMayWrite(c) ? 200 : 400);
      // clearing is always allowed
      expect(await put(null), name(c)).toBe(200);
      expect(stored.current, name(c)).toBeNull();
    }
  });

  it("every run: a title, follow-up suggestions, the title after a first reply and a compaction use the chosen model exactly when it may write, and nobody else writes in its place", async () => {
    for (const c of CASES) {
      // The choice is put in the store directly: it was saved while it could
      // write, and this is what it has become since.
      const title = world(c);
      title.stored.current = CHOICE;
      await title.tasks.botTitleEngine(BOT, title.live("own")!).generateText!("Name this chat");
      expect(title.calls, `title: ${name(c)}`).toEqual(mayWrite(c) ? ["small/nimbus-small"] : []);

      const follow = world(c);
      follow.stored.current = CHOICE;
      await follow.tasks.draftSummaryFollowUps(BOT, "thread", "A reply long enough to ask about.");
      expect(follow.calls, `follow-ups: ${name(c)}`).toEqual(mayWrite(c) ? ["small/nimbus-small"] : []);
      expect(follow.patched, `follow-ups: ${name(c)}`).toHaveLength(mayWrite(c) ? 1 : 0);

      const first = world(c);
      first.stored.current = CHOICE;
      const choice = await resolveTitleChoice(first.host as unknown as TitleHost, BOT.id);
      expect(choice, `title after a first reply: ${name(c)}`).toEqual(mayWrite(c) ? { ...CHOICE, source: "summary" } : null);

      const compact = world(c);
      compact.stored.current = CHOICE;
      await compact.jobs.text("compaction", BOT.id)?.generateText("Summarize this conversation").catch(() => "");
      expect(compact.calls, `compaction: ${name(c)}`).toEqual(mayWrite(c) ? ["small/nimbus-small"] : []);
    }
  });

  it("with no choice, each run stays on the bot's own model", async () => {
    const c = CASES.find(mayWrite)!;
    const title = world(c);
    await title.tasks.botTitleEngine(BOT, title.live("own")!).generateText!("Name this chat");
    expect(title.calls).toEqual(["own/nimbus-own"]);
    const first = world(c);
    expect(await resolveTitleChoice(first.host as unknown as TitleHost, BOT.id)).toEqual({ ...BOT.modelSelection, source: "bot" });
    const follow = world(c);
    await follow.tasks.draftSummaryFollowUps(BOT, "thread", "A reply long enough to ask about.");
    expect(follow.calls).toEqual([]);
  });

  /** Every run, in one walk: who wrote, or nobody. */
  async function runs(c: Case, options: { owner?: string; installed?: unknown }, choice: unknown) {
    const out: Record<string, unknown> = {};
    const title = world(c, options);
    title.stored.current = choice;
    await title.tasks.botTitleEngine(BOT, title.live("own")!).generateText!("Name this chat");
    out.title = title.calls;
    const follow = world(c, options);
    follow.stored.current = choice;
    await follow.tasks.draftSummaryFollowUps(BOT, "thread", "A reply long enough to ask about.");
    out.followUps = follow.calls;
    const first = world(c, options);
    first.stored.current = choice;
    const picked = await resolveTitleChoice(first.host as unknown as TitleHost, BOT.id);
    out.firstReply = picked ? `${picked.instanceId}/${picked.model}` : null;
    const compact = world(c, options);
    compact.stored.current = choice;
    await compact.jobs.text("compaction", BOT.id)?.generateText("Summarize this conversation").catch(() => "");
    out.compaction = compact.calls;
    return out;
  }

  it("every run reads the same stored choice when the owner's id is written another way on the bot", async () => {
    for (const c of CASES) {
      const small = mayWrite(c) ? ["small/nimbus-small"] : [];
      expect(await runs(c, { owner: " Ada " }, CHOICE), name(c)).toEqual({
        title: small, followUps: small, firstReply: mayWrite(c) ? "small/nimbus-small" : null, compaction: small,
      });
    }
  });

  it("a person who never chose follows the installation's choice in every run, and their own reset keeps the bot's own model", async () => {
    for (const c of CASES) {
      const small = mayWrite(c) ? ["small/nimbus-small"] : [];
      expect(await runs(c, { installed: CHOICE }, undefined), name(c)).toEqual({
        title: small, followUps: small, firstReply: mayWrite(c) ? "small/nimbus-small" : null, compaction: small,
      });
    }
    // null is the person's own reset: the installation's choice does not come back
    const reset = await runs(CASES.find(mayWrite)!, { installed: CHOICE }, null);
    expect(reset.title).toEqual(["own/nimbus-own"]);
    expect(reset.followUps).toEqual([]);
    expect(reset.firstReply).toBe("own/nimbus-own");
    expect((reset.compaction as string[]).includes("small/nimbus-small")).toBe(false);
  });
});

describe("the sentence a refused choice gets", () => {
  const offered = [CHOICE];
  it("names the first reason, for a listed model and for one that is off the list", () => {
    expect(summaryChoiceRefusal({ choice: CHOICE, offered, assigned: true })).toBeNull();
    expect(summaryChoiceRefusal({ choice: CHOICE, offered, assigned: false, policyRefusal: POLICY })).toBe(SUMMARY_UNASSIGNED);
    expect(summaryChoiceRefusal({ choice: CHOICE, offered, assigned: true, policyRefusal: POLICY })).toBe(POLICY);
    expect(summaryChoiceRefusal({ choice: CHOICE, offered: [], assigned: true })).toBe(SUMMARY_OFF_LIST);
    expect(summaryChoiceRefusal({ choice: CHOICE, offered: [], assigned: true, writer: null })).toBe(SUMMARY_CANNOT_WRITE);
    expect(summaryChoiceRefusal({ choice: CHOICE, offered: [], assigned: true, writer: { enabled: true, canWrite: false } })).toBe(SUMMARY_CANNOT_WRITE);
    expect(summaryChoiceRefusal({ choice: CHOICE, offered: [], assigned: false, writer: { enabled: true, canWrite: true } })).toBe(SUMMARY_UNASSIGNED);
    expect(summaryChoiceRefusal({ choice: CHOICE, offered: [], assigned: true, policyRefusal: POLICY, writer: { enabled: true, canWrite: true } })).toBe(POLICY);
    expect(summaryChoiceRefusal({ choice: CHOICE, offered: [], assigned: true, writer: { enabled: true, canWrite: true } })).toBe(SUMMARY_OFF_LIST);
  });
});

/** Every place that offers, saves or runs the summary model, and the call
 * that takes it to the one answer. The walk fails when one stops calling it. */
const PLACES = [
  // the one answer, and the list built from it
  { file: "server/index-leaves/instancesForViewer.ts", calls: ["summaryChoiceRefusal({ choice, offered, assigned: allows(choice), policyRefusal: policy(choice.instanceId) }) === null", "...summaryMarksOf(instance, writers),"] },
  { file: "server/index-leaves/summary-tasks.ts", calls: ["return summaryChoiceRefusal({", "await writerRefusal(next, owner)", "if (await writerRefusal(summary, bot)) return \"\";", "if (await writerRefusal(summary, bot)) return;"] },
  // the wiring: the save, the compaction and the title after a first reply
  { file: "server/host/workspace-wiring.ts", calls: ["offered: (owner) => summaryWritersForViewer(getLeafHost(), owner)"] },
  { file: "server/host/preferences-routes.ts", calls: ["summaryModel: summaryTasks.route,"] },
  { file: "server/host/automation-wiring.ts", calls: ["summaryRefusal: (choice, bot) => summaryTasks.writerRefusal(choice, bot)"] },
  { file: "server/index.ts", calls: ["get summaryModelFor() { return summaryModelFor; }", "get summaryWriterRefusal() { return summaryTasks.writerRefusal; }"] },
  { file: "server/routes/model-switches.ts", calls: ["await deps.summaryModel!.refusal?.(owner, cleanSummary)"] },
  { file: "server/side-jobs.ts", calls: ["deps.summaryRefusal?.(summary, bot)"] },
  { file: "server/threads/owner-title-writer.ts", calls: ["host.summaryModelFor ? host.summaryModelFor(bot) :", "(await host.summaryWriterRefusal(summary, bot)) === null ? [summary] : []"] },
  // the marks the app reads, written and read by one pair of functions
  { file: "shared/summary-choice.ts", calls: ["if (!rowModelWrites(instance, option.id)) continue;", "export function summaryMarksOf("] },
  // the app: the provider list and the title control read the server's mark
  { file: "src/components/settings/ModelSwitchesSettings.tsx", calls: ["summaryCatalogWriters(instances)", "summaryMarkTarget(engines)", "canWrite: rowModelWrites(source, engine.model)"] },
  { file: "src/components/settings/ModesSettings.tsx", calls: ["summaryCatalogWriters(engines.map((engine) => ({ instanceId: engine.instanceId, canWrite: engine.canWrite, summaryModels: engine.summaryModels,"] },
];

describe("the places", () => {
  const root = join(import.meta.dirname, "../..");
  it("walks the list: each one goes to the one answer", () => {
    for (const place of PLACES) {
      const source = readFileSync(join(root, place.file), "utf8");
      for (const call of place.calls) expect(source, `${place.file} has ${call}`).toContain(call);
    }
  });

  it("keeps one stored choice: one route entry, one reader", () => {
    const index = serverSource();
    expect(index.split("\n").filter((line) => /^\s*summaryModel: /.test(line))).toEqual(["    summaryModel: summaryTasks.route,", "    summaryModel: (bot) => summaryModelFor(bot),"].toSorted((a, b) => index.indexOf(a) - index.indexOf(b)));
    const shared = readFileSync(join(root, "shared/summary-choice.ts"), "utf8");
    expect(shared).toContain("export const cleanSummaryModel: (raw: unknown) => SummaryModel | null = readSummaryModel;");
  });
});
