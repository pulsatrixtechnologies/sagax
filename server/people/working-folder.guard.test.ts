// Every path that sets the folder a bot, a conversation, a group or a project
// works in goes through the one check (server/people/working-folder.ts).
// This guard reads the server's sources and lists each place that writes such
// a folder: an assignment to a record's or patch's `cwd`, `pinnedCwd` or
// `place.folder`, a store write that carries `cwd` or a request's whole
// object, an Object.assign with a `cwd`, and in the folders that build bots or
// answer requests any object with a `cwd`. A place not in the reviewed list
// fails. To add one, check the folder with the `workingFolder` rule first (or
// say here where its value was checked). A key only known when the code runs
// (`patch[field] = body[field]`) is out of its sight.
// A folder of the bot's connected computer (`remoteCwd`) is no path of this
// server: the files that read one are listed too.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const require = createRequire(join(ROOT, "package.json"));
const parser = require(require.resolve("@babel/parser", { paths: [require.resolve("@babel/core/package.json")] }));

const WRITERS = new Set(["patchBot", "patchBotProfile", "createBot", "applyTeamSetup", "patchGroup", "createGroup", "updateChannel", "createChannel",
  "createTask", "patchTask", "createProject", "patchProject", "patchProfile", "submitProfile", "submitTeamSetup"]);
const FOLDER_KEYS = new Set(["cwd", "pinnedCwd"]);

/** The one check, called in this file. */
const CHECKED = "checked by the rule in this file";
const CHECK_CALL = /\b(?:workingFolder|deps\.workingFolder)\.(?:forRequest|forRequestOn|forBot|forOwner)\(|\bcheckFolder\(|\bcwdUsable\b/;

/** Copies a folder a record already holds: checked when it was set. */
const HELD = "copies a folder already set";
/** Reads a folder already set, for a prompt, a screen, a scope or a rule. */
const READS = "hands on a folder already set, writes none";
/** Not the folder a bot's work reads and writes from its record. */
const OTHER = "not a bot, conversation, group or project folder";

const REVIEWED: Record<string, string> = {
  // a person or a bot names a folder
  "server/index-leaves/updateChannel.ts: patch.cwd = checked.cwd ?? undefined": CHECKED,
  "server/profiles/profile-requests.ts: changes.cwd = cwdChange": CHECKED,
  "server/profiles/profile-requests.ts: patch.cwd = checked.cwd ?? undefined": CHECKED,
  "server/routes/bots-core-create.ts: { cwd: checkedCwd.cwd ?? undefined }": CHECKED,
  "server/routes/bots-core-projects.ts: place.folder = checked.cwd ?? place.folder": CHECKED,
  "server/routes/bots-core-tasks.ts: createTask(cwd)": CHECKED,
  "server/routes/bots-mutate-patch-build-access.ts: patch.cwd = checked.cwd ?? undefined": CHECKED,
  "server/routes/internal-rooms-create-bot.ts: { cwd }": CHECKED,
  "server/team/team-setup-requests.ts: result.cwd = checked.cwd ?? \"\"": CHECKED,
  "server/routes/groups-http-group.ts: updateChannel(all of body)": CHECKED,
  "server/routes/team-export-import.ts: { cwd: projectCwd }": CHECKED,
  "server/team/team-setup-requests.ts: applyTeamSetup(all of request)": CHECKED,
  "server/bots/bot-zip.ts: { cwd: raw.cwd }": CHECKED,
  "server/bots/bot-zip-computer-order.ts: { cwd: host.cwd }": CHECKED,
  "server/packages/package-import.ts: { cwd: options.cwd }": "checked by its one caller that names a folder, server/routes/team-export-import.ts",
  // the store applies what the paths above checked
  "server/store.ts: bot.cwd = profile.cwd": HELD,
  "server/store.ts: g.pinnedCwd = active.pinnedCwd": HELD,
  "server/store.ts: group.pinnedCwd = group.cwd ?? null": HELD,
  "server/store.ts: group.pinnedCwd = next.pinnedCwd": HELD,
  "server/store.ts: group.pinnedCwd = task.pinnedCwd": HELD,
  "server/store.ts: group.pinnedCwd = undefined": HELD,
  "server/store.ts: initialTask.pinnedCwd = g.pinnedCwd": HELD,
  "server/store.ts: task.cwd = cwd": HELD,
  "server/store.ts: task.cwd = followed": HELD,
  "server/store.ts: task.cwd = null": HELD,
  "server/store.ts: task.pinnedCwd = group.cwd ?? null": HELD,
  "server/profiles/profile-requests.ts: patch.cwd = undefined": "an Undo back to a folder of the bot's connected computer: none of this server",
  "server/index-leaves/botOverview.ts: { cwd: bot.remoteCwd ?? bot.cwd }": READS,
  "server/index-leaves/botWireViews.ts: { cwd: remoteCwd }": READS,
  "server/index-leaves/codeChangeHost.ts: { cwd: root }": READS,
  "server/index-leaves/commandAllowlistResponse.ts: { cwd }": READS,
  "server/index-leaves/dataExportRoots.ts: { cwd: bot.cwd }": READS,
  "server/index-leaves/harnessCommandSource.ts: { cwd }": READS,
  "server/index-leaves/messageFileRootsForThread.ts: { pinnedCwd }": READS,
  "server/index-leaves/previewSystemPrompt.ts: { cwd: bot.cwd }": READS,
  "server/index-leaves/routineWatchPlace.ts: { cwd: bot.cwd ?? workspaceDir(bot.id) }": READS,
  "server/profiles/profile-revision.ts: { cwd: bot.remoteCwd ?? bot.cwd ?? \"\" }": READS,
  "server/index-leaves/startParallelTask.ts: { cwd: workspace.kind === \"worktree\" ? workspace.cwd : ensureTaskWorkspace(bot.id, child.threadId) }": "the task's own private folder, or a worktree of the folder its conversation already works in",
  "server/turns/group-member-turn-launch-prompt.ts: ctx.cwd = cwd": HELD,
  "server/turns/start-turn-computer-workspace.ts: state.cwd = pinnedCwd ?? undefined": HELD,
  "server/approvals/owner-approval.ts: scope.cwd = made && made.rest.length === 0 ? `sagax:${made.kind}` : cwd.length <= MAX_EXACT_VALUE ? cwd : EXACT_TOO_LONG": OTHER,
  "server/decision-log.ts: out.cwd = call.cwd.slice(0, 1_000)": OTHER,
  "server/index-leaves/inboxTestRule.ts: { cwd: call.cwd }": OTHER,
  "server/index-leaves/nonPrimaryCreationRefusal.ts: { cwd }": OTHER,
  "server/routes/bots-mutate-small.ts: { cwd: candidate.cwd }": OTHER,
  "server/routes/internal-environments-handlers.ts: { cwd: folder }": OTHER,
  "server/remote-support/remote-code-branches.ts: this.cwd = cwd": OTHER,
};

type Node = { type: string; start: number; end: number; [key: string]: unknown };
const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && typeof (value as Node).type === "string";
const nameOf = (node: unknown): string | undefined => !isNode(node) ? undefined
  : node.type === "Identifier" ? node.name as string
    : node.type === "StringLiteral" ? node.value as string
      : node.type === "MemberExpression" || node.type === "OptionalMemberExpression" ? nameOf(node.property) : undefined;

function walk(node: Node, visit: (node: Node) => void): void {
  visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc" || key.endsWith("Comments")) continue;
    // a destructuring reads a folder, it writes none
    for (const child of Array.isArray(value) ? value : [value]) if (isNode(child) && child.type !== "ObjectPattern") walk(child, visit);
  }
}

/** Where records and patches of bots, teams, imports and projects are built,
 * and where requests are answered: there every object with a folder counts,
 * not only one handed to the store (a route builds its patch first). */
const BUILDS_BOTS = /^(?:business|server\/(?!bots\/bot-cwd\.ts)(?:bots|team|packages|profiles|projects|threads|org|routes|index-leaves))\//;

/** A value that names no folder: a literal, none, or a schema's own words. */
const NO_FOLDER = /^(?:"[^"]*"|null|undefined|z\..*)$/;

/** Names a request's own object goes by: handed whole to a writer, it carries
 * any folder the request says without the word appearing. */
const REQUEST = /^(?:body|input|raw|payload|params|request|data|parsed)$/;
const isRequest = (node: unknown): boolean => isNode(node) && (
  (node.type === "Identifier" && REQUEST.test(node.name as string)) ||
  (/^(?:TSAsExpression|TSNonNullExpression|TSSatisfiesExpression|ParenthesizedExpression)$/.test(node.type) && isRequest(node.expression)) ||
  (node.type === "LogicalExpression" && (isRequest(node.left) || isRequest(node.right))) ||
  // parsed.data, ctx.body, await readBody(req)
  (/^(?:Optional)?MemberExpression$/.test(node.type) && isNode(node.property) && REQUEST.test(nameOf(node.property) ?? "")) ||
  (node.type === "AwaitExpression" && isRequest(node.argument)) ||
  (node.type === "CallExpression" && nameOf(node.callee) === "readBody"));
const isAssign = (node: Node): boolean => node.type === "CallExpression" && isNode(node.callee) && node.callee.type === "MemberExpression"
  && nameOf(node.callee) === "assign" && nameOf(node.callee.object) === "Object";

/** The folder writes of one source, each as its own text. */
function folderWrites(source: string, everyObject = false): string[] {
  const writes = new RegExp(`\\b(?:${[...WRITERS].join("|")})\\b`);
  if (!/\bcwd\b|\bpinnedCwd\b|\.folder\s*=[^=]/.test(source) && !writes.test(source)) return [];
  const text = (node: Node) => source.slice(node.start, node.end).replace(/\s+/g, " ");
  const found: string[] = [];
  /** A request's object taken whole: named, spread or copied by Object.assign. */
  const wholeRequests = (node: Node): Node[] => {
    if (isRequest(node)) return [node];
    if (node.type === "ObjectExpression") return (node.properties as Node[]).filter((entry) => entry.type === "SpreadElement").flatMap((entry) => wholeRequests(entry.argument as Node));
    if (isAssign(node)) return (node.arguments as Node[]).flatMap(wholeRequests);
    return [];
  };
  walk(parser.parse(source, { sourceType: "module", plugins: ["typescript"] }).program as Node, (node) => {
    if (node.type === "AssignmentExpression" && isNode(node.left) && node.left.type === "MemberExpression") {
      const key = nameOf(node.left.property)!;
      const target = isNode(node.left.object) ? text(node.left.object) : "";
      if (!isNode(node.right)) return;
      if (FOLDER_KEYS.has(key) || (key === "folder" && /\bplace\b/.test(target))) found.push(text(node));
    }
    if (everyObject && node.type === "ObjectProperty" && FOLDER_KEYS.has(nameOf(node.key) ?? "") && isNode(node.value) && !NO_FOLDER.test(text(node.value))) found.push(`{ ${text(node)} }`);
    // Object.assign(patch, { cwd }) writes it, wherever the file is
    if (!everyObject && isAssign(node)) walk(node, (inner) => {
      if (inner.type === "ObjectProperty" && FOLDER_KEYS.has(nameOf(inner.key) ?? "")) found.push(`Object.assign({ ${text(inner)} })`);
    });
    if ((node.type === "CallExpression" || node.type === "OptionalCallExpression") && WRITERS.has(nameOf(node.callee) ?? "")) {
      const callee = nameOf(node.callee)!;
      for (const argument of node.arguments as Node[]) {
        if (argument.type === "Identifier" && FOLDER_KEYS.has(argument.name as string)) found.push(`${callee}(${text(argument)})`);
        for (const request of wholeRequests(argument)) found.push(`${callee}(all of ${text(request)})`);
        // a function handed to the writer checks or reads, it carries nothing
        if (everyObject || /Function/.test(argument.type)) continue;
        walk(argument, (inner) => {
          if (inner.type === "ObjectProperty" && FOLDER_KEYS.has(nameOf(inner.key) ?? "")) found.push(`${callee}({ ${text(inner)} })`);
        });
      }
    }
  });
  return found;
}

const sources = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "--", "server/*.ts", "business/*.ts"], { cwd: ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 })
  .split("\n").filter((file) => file && !file.endsWith(".test.ts") && !file.startsWith("server/testing/") && !file.startsWith("server/drivers/"));

describe("every path that sets a working folder goes through the one check", () => {
  const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

  it("knows each place that writes a folder", () => {
    const found = [...new Set(sources.flatMap((file) => folderWrites(read(file), BUILDS_BOTS.test(file)).map((write) => `${file}: ${write}`)))].sort();
    expect(found).toEqual(Object.keys(REVIEWED).sort());
  });

  it("each place marked as checked really calls the rule", () => {
    for (const [place, how] of Object.entries(REVIEWED)) {
      if (how === CHECKED) expect(read(place.slice(0, place.indexOf(": "))), place).toMatch(CHECK_CALL);
    }
  });

  it("only the rule reads the form check, so no path stops at the form", () => {
    const direct = sources.filter((file) => /\bvalidateBotCwd(?:For)?\b/.test(read(file)));
    expect(direct.sort()).toEqual(["server/bots/bot-cwd.ts", "server/people/working-folder.ts"]);
  });

  it("a folder of the bot's connected computer is read only where it is shown, told or used on that computer", () => {
    expect(sources.filter((file) => /\bremoteCwd\b|\bremoteFolderOf\b/.test(read(file))).sort()).toEqual([
      "server/activity/admin-activity.ts", // audited
      "server/bots/bot-cwd.ts", // answered for by that computer
      "server/bots/bot-zip.ts", // left out of an export
      "server/index-leaves/botOverview.ts", "server/index-leaves/botWireViews.ts", // shown
      "server/people/working-folder.ts",
      "server/profiles/profile-requests.ts", "server/profiles/profile-revision.ts", // shown on a card, put back by its Undo
      "server/routes/bot-code-branches.ts", // git on that computer
      "server/routes/bots-core-deps.ts", "server/routes/bots-core-tasks.ts", "server/routes/bots-mutate-patch-build-access.ts", // stored
      "server/store-records.ts", "server/store.ts",
      "server/turns/start-turn-prompt.ts", // told to the bot
    ]);
  });

  it("sees a new path", () => {
    expect(folderWrites("store.patchBotProfile(id, { cwd: body.cwd });")).toEqual(["patchBotProfile({ cwd: body.cwd })"]);
    expect(folderWrites("patch.cwd = body.cwd;")).toEqual(["patch.cwd = body.cwd"]);
    expect(folderWrites("store.createTask(bot.id, title, false, cwd);")).toEqual(["createTask(cwd)"]);
    expect(folderWrites("project.place.folder = body.folder;")).toEqual(["project.place.folder = body.folder"]);
    expect(folderWrites("const task = { cwd: raw.cwd } as TaskRecord;", true)).toEqual(["{ cwd: raw.cwd }"]);
    // a route that builds its patch first, copies it, or takes the request whole
    const route = BUILDS_BOTS.test("server/routes/new-route.ts");
    expect(folderWrites("const patch = { cwd: body.cwd }; store.patchBot(id, patch);", route)).toEqual(["{ cwd: body.cwd }"]);
    expect(folderWrites("const patch = { cwd: String(body.cwd) };", BUILDS_BOTS.test("server/index-leaves/new-leaf.ts"))).toEqual(["{ cwd: String(body.cwd) }"]);
    expect(folderWrites("Object.assign(patch, { cwd: body.cwd });", route)).toEqual(["{ cwd: body.cwd }"]);
    expect(folderWrites("Object.assign(patch, { cwd: body.cwd });")).toEqual(["Object.assign({ cwd: body.cwd })"]);
    for (const own of [true, false]) {
      expect(folderWrites("store.patchBot(id, Object.assign({}, x, body));", own)).toEqual(["patchBot(all of body)"]);
      expect(folderWrites("store.patchBot(id, { ...x, ...(body as Patch) });", own)).toEqual(["patchBot(all of body as Patch)"]);
      expect(folderWrites("store.createBot(parsed.data);", own)).toEqual(["createBot(all of parsed.data)"]);
      expect(folderWrites("store.patchBot(id, await readBody(req));", own)).toEqual(["patchBot(all of await readBody(req))"]);
    }
    expect(folderWrites("const read = ({ cwd }: Task) => cwd;", true)).toEqual([]);
    expect(folderWrites("const { cwd: raw } = input; const root = task.cwd ?? bot.cwd;", true)).toEqual([]);
  });
});
