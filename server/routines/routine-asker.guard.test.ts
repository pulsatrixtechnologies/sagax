// Every path that writes, starts or puts back a routine says for whom
// (routine-asker.ts). This guard reads the server's sources and lists each
// call that does: on the routine manager (create, update, runNow, setRunAs,
// enqueueWebhook, enqueueProactive) and on the bot's request service (submit,
// propose, resolve, undo). A call not in the reviewed list fails. To add one,
// name the person: `actorPrincipalId` (whoever asks) or `runAs`, read on the
// server; for a bot's turn, turnPerson (server/people/turn-person.ts). With no
// person named, the routine acts with all the rights of the bot's owner.
// A manager handed over under a name with no "routine", "manager" or
// "request" in it is out of its sight.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const require = createRequire(join(ROOT, "package.json"));
const parser = require(require.resolve("@babel/parser", { paths: [require.resolve("@babel/core/package.json")] }));

/** The person who asks, read on the server, and judged by RoutineAskerRule. */
const ASKED = "names the person who asks; judged by the asker rule";
/** Turned on or off, or moved in time: its words and its person stay. */
const SWITCH = "changes when it runs, not what it does nor for whom";
/** With the bot itself, for the person the new bot belongs to. */
const NEW_BOT = "the routines of a new bot, which belongs to whoever makes or receives it";
/** Its own trigger starts it: the run takes the routine's person. */
const TRIGGER = "the routine's own trigger: the run is its person's";
/** Words the server writes, on the person's own yes (askTurnRefusal, the settings page). */
const PROACTIVE = "server-written words, switched on by the bot's owner or the person it names";

const REVIEWED: Record<string, string> = {
  "server/backup/team-backup.ts: routines.create({ ...source, botId, groupId, enabled }, undefined, runAs ? { actorPrincipalId: runAs, fromFile: true } : undefined)": "a backup an admin restores: the people it names",
  "server/bots/bot-zip.ts: routineManager.create({ name, prompt, botId, enabled, schedule, ...(routine.target ? { target: routine.target } : {}), ...(routine.runOn ? { runOn: routine.runOn } : {}), ...(routine.durationMinutes !== undefined ? { durationMinutes: routine.durationMinutes } : {}), ...(routine.timeoutMinutes !== undefined ? { timeoutMinutes: routine.timeoutMinutes } : {}), ...(routine.continuity !== undefined ? { continuity: routine.continuity } : {}), ...(routine.overlap ? { overlap: routine.overlap } : {}), ...(routine.resultsThreadId && threadIds.get(routine.resultsThreadId) ? { resultsThreadId: threadIds.get(routine.resultsThreadId) } : {}), ...(routine.sourceThreadId && threadIds.get(routine.sourceThreadId) ? { sourceThreadId: threadIds.get(routine.sourceThreadId) } : {}) }, undefined, options.ownerPrincipalId ? { actorPrincipalId: options.ownerPrincipalId, fromFile: true } : undefined)": NEW_BOT,
  "server/heartbeat/heartbeat.ts: manager.create({ name, prompt, botId, enabled, schedule, precheck, overlap }, this.deps.runAs?.(botId))": "the bot's checklist, as its owner: only the lines written for the owner (writtenForOther)",
  "server/heartbeat/heartbeat.ts: manager.update(current.id, { schedule })": SWITCH,
  "server/heartbeat/heartbeat.ts: routines.update(routine.id, { enabled }) x2": "the person's own switches: muteToPause (their mute) and setOn (Settings' one switch) turn the routine off or on",
  "server/index-leaves/attachInterimPerson.ts: routines.setRunAs(routine.id, routine.runAs)": "the same person, under the account they signed in with",
  "server/index-leaves/claudeArtifactCommentsCheck.ts: routines.update(routine.id, { schedule })": SWITCH,
  "server/index-leaves/ensureClaudeArtifactCommentsRoutine.ts: routines.create({ name, prompt, botId, schedule, precheck, overlap }, undefined, { runAs })": "the person whose artifacts it watches; words the server writes",
  "server/index-leaves/ensureClaudeArtifactCommentsRoutine.ts: routines.update(created.id, { enabled })": "the person whose artifacts it watches; words the server writes",
  "server/index-leaves/patchRoutineAs.ts: routines.update(id, body, undefined, { ...actor, ...outsideWrite(actor), ...runAsChoice, ...(conversation ? { conversation } : {}) })": "the person signed in (routineActor), after routineNeedsRun",
  "server/index-leaves/resolveAndSendRoutine.ts: routineRequests.resolve({ ...args, shown })": ASKED,
  "server/index-leaves/startProactiveWake.ts: routines.enqueueProactive({ botId, name, prompt, proactive, ...(person ? { runAs: person } : {}) })": "a wake for the bot's owner, or the person of the run that failed",
  "server/index-leaves/undoAppliedChange.ts: routineRequests.undo({ botId, threadId, requestId, actorPrincipalId })": ASKED,
  "server/index-leaves/updateRoutinePathsAfterTidy.ts: routines.update(routine.id, { ...(promptChanged ? { prompt } : {}), ...(precheckChanged ? { precheck } : {}) })": "the paths of moved files, for the person it already runs as",
  "server/host/teams-routes.ts: routines.create(body, request, opts)": "the routine routes: the person signed in (routineActor)",
  "server/index.ts: routines.create(input)": NEW_BOT,
  "server/host/tools-wiring.ts: routines.create(input, undefined, runAs ? { runAs } : undefined) x3": PROACTIVE,
  "server/host/messaging-wiring.ts: routines.enqueueWebhook(input)": TRIGGER,
  "server/host/teams-routes.ts: routines.runNow(id, request, startedBy)": "the routine routes, after mayRunRoutineNow",
  'server/index.ts: routines.runNow(routine.id, undefined, "person")': "the fix card, after mayRunRoutineNow",
  'server/host/organization-wiring.ts: routines.runNow(routineId, undefined, "person")': "the organization console, an admin",
  "server/host/engines-wiring.ts: routines.runNow(routineId, undefined, routineRerunStartedBy(…), undefined, prior ? botmailConfined.setOff({ runs: [prior] }) : setOff)": "the same run again, on another engine",
  "server/internal-routes/host.ts: routines.runNow(routineId, undefined, startedBy, investigation?.routineId === routineId ? investigation.id : undefined)": "run_routine, after speakerMayRunRoutineNow",
  "server/host/tools-wiring.ts: routines.update(id, patch) x3": "the three proactive routines (server/proactive)",
  "server/index.ts: routines.update(id, patch)": "the routines of a bot being made",
  "server/index.ts: routines.update(id, { prompt })": "the \"always\" lines leave the instructions; nothing is added",
  "server/host/organization-wiring.ts: routines.update(routineId, { enabled }) x2": SWITCH,
  "server/host/engines-wiring.ts: routines.update(routineId, { schedule })": SWITCH,
  "server/mail/inbound-area.ts: routines.enqueueWebhook({ webhookId, webhookName, prompt, own, botId, runOn, deliveryId, receivedAt, routineId })": TRIGGER,
  "server/org/org-library.ts: routines.update(routine.routineId, { enabled })": SWITCH,
  "server/packages/package-import.ts: routines.create(input)": NEW_BOT,
  "server/proactive/brief-routine.ts: manager.create({ name, prompt, botId, enabled, schedule, precheck, overlap, postResults }, this.deps.runAs(…))": PROACTIVE,
  "server/proactive/brief-routine.ts: manager.update(existing.id, changes)": PROACTIVE,
  "server/proactive/brief-routine.ts: manager.update(existing.id, { enabled })": PROACTIVE,
  "server/proactive/brief-routine.ts: manager.update(existing.id, { enabled, ...this.changes(existing, patch, settings, language) })": PROACTIVE,
  "server/proactive/brief-routine.ts: manager.update(existing.id, { name })": PROACTIVE,
  "server/proactive/flow-watches.ts: manager.create(watchRoutineInput(…), person)": PROACTIVE,
  "server/proactive/flow-watches.ts: manager.update(routine.id, patch)": PROACTIVE,
  "server/proactive/flow-watches.ts: manager.update(routine.id, { enabled }) x2": PROACTIVE,
  "server/proactive/review-routines.ts: manager.create({ name, prompt, botId, enabled, schedule, precheck, overlap, postResults }, this.deps.runAs(…))": PROACTIVE,
  "server/proactive/review-routines.ts: manager.update(existing.id, { enabled })": PROACTIVE,
  "server/reach-me/host.ts: manager.enqueueWebhook({ webhookId, webhookName, prompt, botId, runOn, deliveryId, receivedAt })": "the person's own bot answers their message (runBot: own)",
  "server/routes/bots-core-create.ts: routines.create({ ...routine, botId, enabled })": NEW_BOT,
  "server/routes/bots-core-create.ts: routines.update(routine.id, { enabled })": NEW_BOT,
  "server/routes/limit-resets.ts: requests.submit({ botId, threadId, actorPrincipalId, proposal })": ASKED,
  "server/routines/readiness-deps.ts: routines.create(input, undefined, runAs ? { runAs } : undefined)": "handed to the checklist (heartbeat.ts)",
  "server/routines/readiness-deps.ts: routines.enqueueWebhook(input) x2": "a wait's follow-up names the person who booked it (runAs), an event its routine",
  "server/routines/readiness-deps.ts: routines.update(id, patch)": "handed to the checklist (heartbeat.ts)",
  "server/routines/routine-requests.ts: routines.create(inputFromDefinition(…), { requestId, messageId, botId, threadId, action, fingerprintVersion, fingerprint }, meta)": ASKED,
  'server/routines/routine-requests.ts: routines.create(restoredRoutine(…), undefined, { ...putBackAs(before, args.actorPrincipalId), ...(before.withoutSecrets ? { outside: { through: "restored" } } : {}) })': ASKED,
  'server/routines/routine-requests.ts: routines.runNow(operation.routineId, { requestId, messageId, botId, threadId, action, fingerprintVersion, fingerprint }, background ? null : "person")': ASKED,
  "server/routines/routine-requests.ts: routines.update(operation.routineId, updateFromChanges(…), { requestId, messageId, botId, threadId, action, fingerprintVersion, fingerprint }, meta)": ASKED,
  "server/routines/routine-requests.ts: routines.update(operation.routineId, { enabled }, { requestId, messageId, botId, threadId, action, fingerprintVersion, fingerprint }, meta)": ASKED,
  "server/routines/routine-requests.ts: routines.update(routineId, patch, undefined, { ...person, conversation })": ASKED,
  "server/routines/routine-turn-submit.ts: service.resolve(args)": ASKED,
  "server/routines/routine-turn-submit.ts: service.resolve({ ...args, actorPrincipalId, through })": ASKED,
  "server/routines/routine-turn-submit.ts: service.submit({ ...args, actorPrincipalId })": ASKED,
};

type Node = { type: string; start: number; end: number; [key: string]: unknown };
const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && typeof (value as Node).type === "string";

function walk(node: Node, visit: (node: Node) => void): void {
  visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc" || key.endsWith("Comments")) continue;
    for (const child of Array.isArray(value) ? value : [value]) if (isNode(child)) walk(child, visit);
  }
}

const MANAGER = /^(?:create|update|runNow|setRunAs|enqueueWebhook|enqueueProactive)$/;
const SERVICE = /^(?:submit|propose|resolve|undo)$/;

/** The routine writes and starts of one source: the call, its objects by their keys. */
function routineWrites(source: string): string[] {
  if (!/routine/i.test(source)) return [];
  const text = (node: Node) => source.slice(node.start, node.end).replace(/\s+/g, " ");
  const shape = (node: Node): string => node.type === "ObjectExpression"
    ? `{ ${(node.properties as Node[]).map((entry) => entry.type === "SpreadElement" ? text(entry) : text(entry.key as Node)).join(", ")} }`
    : /^TS(?:As|NonNull|Satisfies)Expression$/.test(node.type) ? shape(node.expression as Node)
      : node.type === "CallExpression" ? `${text(node.callee as Node)}(…)` : text(node);
  const found: string[] = [];
  walk(parser.parse(source, { sourceType: "module", plugins: ["typescript"] }).program as Node, (node) => {
    if (node.type !== "CallExpression" && node.type !== "OptionalCallExpression") return;
    const callee = node.callee as Node;
    if (!/^(?:Optional)?MemberExpression$/.test(callee.type) || !isNode(callee.property) || !isNode(callee.object)) return;
    const method = String((callee.property as Node).name ?? (callee.property as Node).value ?? "");
    // the object it is called on: `routines!`, `this.deps.routines`, `host().routines?`
    const on = text(callee.object).replace(/[!()?\s]+$/g, "").split(/[.(]/).pop() ?? "";
    const writes = MANAGER.test(method) && /routines?$|^manager$|routineManager$/i.test(on);
    const asks = SERVICE.test(method) && (on.endsWith("routineRequests") || (/^(?:requests|service)$/.test(on) && /RoutineRequestService/.test(source)));
    if (writes || asks) found.push(`${on}.${method}(${(node.arguments as Node[]).map(shape).join(", ")})`);
  });
  return found;
}

/** Each write of a file, with how many times it stands there when more than once. */
function counted(writes: string[]): string[] {
  const times = new Map<string, number>();
  for (const write of writes) times.set(write, (times.get(write) ?? 0) + 1);
  return [...times].map(([write, count]) => count > 1 ? `${write} x${count}` : write);
}

const sources = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "--", "server/*.ts", "business/*.ts"], { cwd: ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 })
  .split("\n").filter((file) => file && !file.endsWith(".test.ts") && !file.startsWith("server/testing/"));

describe("every path that writes or starts a routine says for whom", () => {
  const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

  it("knows each place that writes, starts or puts back a routine", () => {
    const found = sources.flatMap((file) => counted(routineWrites(read(file))).map((write) => `${file}: ${write}`)).sort();
    expect(found).toEqual(Object.keys(REVIEWED).sort());
  });

  it("the server hands the request service the app's own rules, and every turn its person", () => {
    const messaging = read("server/host/messaging-wiring.ts");
    const internalRoutes = read("server/internal-routes/host.ts");
    expect(messaging).toContain("asker: createRoutineAsker({ organization: turnPersonDeps.organization, mayRunRoutinesOf: principalMayRunRoutine, mayRunNow: speakerMayRunRoutineNow })");
    expect(internalRoutes).toContain("submitRoutine: createRoutineTurnSubmit(routineRequests, { ...turnPersonDeps, turnPerson })");
    expect(internalRoutes).toContain("resolveRoutine: createRoutineTurnRule(routineRequests, { ...turnPersonDeps, turnPerson })");
    // one reading of whose turn it is, for folders and routines
    const readers = sources.filter((file) => /\bspeakerPrincipal\(/.test(read(file)) && /\bthreadOwner\(/.test(read(file)));
    expect(readers.filter((file) => file.startsWith("server/people/") || file.startsWith("server/routines/"))).toEqual(["server/people/turn-person.ts"]);
  });

  it("sees a new path", () => {
    const seen = (source: string) => routineWrites(`// routine\n${source}`);
    expect(seen("routines!.create({ ...body, botId });")).toEqual(["routines.create({ ...body, botId })"]);
    expect(seen("host().routines?.update(id, { prompt: said });")).toEqual(["routines.update(id, { prompt })"]);
    expect(seen("this.deps.routines.runNow(id);")).toEqual(["routines.runNow(id)"]);
    expect(seen("host.routines.enqueueWebhook({ prompt, botId } as never);")).toEqual(["routines.enqueueWebhook({ prompt, botId })"]);
    expect(seen("routineRequests.submit({ botId, threadId, proposal });")).toEqual(["routineRequests.submit({ botId, threadId, proposal })"]);
    // the same words once more in a file count as one more path
    expect(counted(seen("routines.update(id, patch); routines.update(id, patch);"))).toEqual(["routines.update(id, patch) x2"]);
    expect(seen("tasks.create({ routine });")).toEqual([]);
  });
});
