// Every path that sets the folder a bot, a conversation, a group or a project
// works in goes through the one check (server/people/working-folder.ts).
// This guard reads the server's sources and lists each place that writes such
// a folder: an assignment to a record's or patch's `cwd`, `pinnedCwd` or
// `place.folder`, a store write that carries `cwd`, and in the folders that
// build bots any object with a `cwd`. A place not in the reviewed list fails. To add one, check the folder with the
// `workingFolder` rule first (or say here where its value was checked).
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
/** Not the folder a bot's work reads and writes from its record. */
const OTHER = "not a bot, conversation, group or project folder";

const REVIEWED: Record<string, string> = {
  // a person or a bot names a folder
  "server/index-leaves/updateChannel.ts: patch.cwd = checked.cwd ?? undefined": CHECKED,
  "server/profiles/profile-requests.ts: changes.cwd = cwdChange": CHECKED,
  "server/profiles/profile-requests.ts: patch.cwd = checked.cwd ?? undefined": CHECKED,
  "server/routes/bots-core-create.ts: patchBot({ cwd: checkedCwd.cwd ?? undefined })": CHECKED,
  "server/routes/bots-core-projects.ts: place.folder = checked.cwd ?? place.folder": CHECKED,
  "server/routes/bots-core-tasks.ts: createTask(cwd)": CHECKED,
  "server/routes/bots-mutate-patch-build-access.ts: patch.cwd = checked.cwd ?? undefined": CHECKED,
  "server/routes/internal-rooms-create-bot.ts: createBot({ cwd })": CHECKED,
  "server/team/team-setup-requests.ts: result.cwd = checked.cwd ?? \"\"": CHECKED,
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
  "server/profiles/profile-revision.ts: { cwd: bot.cwd ?? \"\" }": HELD,
  "server/index-leaves/startParallelTask.ts: patchTask({ cwd: workspace.kind === \"worktree\" ? workspace.cwd : ensureTaskWorkspace(bot.id, child.threadId) })": "the task's own private folder, or a worktree of the folder its conversation already works in",
  "server/turns/group-member-turn-launch-prompt.ts: ctx.cwd = cwd": HELD,
  "server/turns/start-turn-computer-workspace.ts: state.cwd = pinnedCwd ?? undefined": HELD,
  "server/approvals/owner-approval.ts: scope.cwd = made && made.rest.length === 0 ? `sagax:${made.kind}` : cwd.length <= MAX_EXACT_VALUE ? cwd : EXACT_TOO_LONG": OTHER,
  "server/decision-log.ts: out.cwd = call.cwd.slice(0, 1_000)": OTHER,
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
    // a destructuring reads a folder, it writes none
    if (key === "loc" || key.endsWith("Comments") || (isNode(value) && value.type === "ObjectPattern")) continue;
    for (const child of Array.isArray(value) ? value : [value]) if (isNode(child)) walk(child, visit);
  }
}

/** Where records and patches of bots, teams, imports and projects are built:
 * there every object with a folder counts, not only one handed to the store. */
const BUILDS_BOTS = /^server\/(?!bots\/bot-cwd\.ts)(?:bots|team|packages|profiles|projects|threads|org)\//;

/** The folder writes of one source, each as its own text. */
function folderWrites(source: string, everyObject = false): string[] {
  if (!/\bcwd\b|\bpinnedCwd\b|\.folder\s*=[^=]/.test(source)) return [];
  const text = (node: Node) => source.slice(node.start, node.end).replace(/\s+/g, " ");
  const found: string[] = [];
  walk(parser.parse(source, { sourceType: "module", plugins: ["typescript"] }).program as Node, (node) => {
    if (node.type === "AssignmentExpression" && isNode(node.left) && node.left.type === "MemberExpression") {
      const key = nameOf(node.left.property)!;
      const target = isNode(node.left.object) ? text(node.left.object) : "";
      if (!isNode(node.right)) return;
      if (FOLDER_KEYS.has(key) || (key === "folder" && /\bplace\b/.test(target))) found.push(text(node));
    }
    if (everyObject && node.type === "ObjectProperty" && FOLDER_KEYS.has(nameOf(node.key) ?? "") && isNode(node.value) && !/^(?:StringLiteral|NullLiteral|CallExpression)$/.test(node.value.type)) found.push(`{ ${text(node)} }`);
    if (!everyObject && (node.type === "CallExpression" || node.type === "OptionalCallExpression") && WRITERS.has(nameOf(node.callee) ?? "")) {
      const callee = nameOf(node.callee)!;
      for (const argument of node.arguments as Node[]) {
        if (argument.type === "Identifier" && FOLDER_KEYS.has(argument.name as string)) found.push(`${callee}(${text(argument)})`);
        // a function handed to the writer checks or reads, it carries nothing
        if (/Function/.test(argument.type)) continue;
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

  it("sees a new path", () => {
    expect(folderWrites("store.patchBotProfile(id, { cwd: body.cwd });")).toEqual(["patchBotProfile({ cwd: body.cwd })"]);
    expect(folderWrites("patch.cwd = body.cwd;")).toEqual(["patch.cwd = body.cwd"]);
    expect(folderWrites("store.createTask(bot.id, title, false, cwd);")).toEqual(["createTask(cwd)"]);
    expect(folderWrites("project.place.folder = body.folder;")).toEqual(["project.place.folder = body.folder"]);
    expect(folderWrites("const task = { cwd: raw.cwd } as TaskRecord;", true)).toEqual(["{ cwd: raw.cwd }"]);
    expect(folderWrites("const { cwd: raw } = input; const root = task.cwd ?? bot.cwd;", true)).toEqual([]);
  });
});
