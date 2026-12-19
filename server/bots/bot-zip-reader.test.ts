// D-20261210-004: the export of a bot with its conversations holds only the
// conversations the person who exports may read (server/bots/bot-zip-reader.ts).
// One shared bot, two people, each with a private conversation: its
// messages, its work folder, an attachment, a file staged for it in the
// bot's inbox and a quiz row. Each zip is written, read back whole and
// searched: nothing of the other person's conversation is anywhere in it,
// by id, by title or by content. Without a verdict (a server with one
// person) the zip holds everything, as before, and both kinds import.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { saveImage } from "../attachments/attachments.ts";
import { DATA_DIR } from "../config.ts";
import { RoutineManager } from "../routines/routines.ts";
import { Store } from "../store.ts";
import { botPluginsWithMarketplaces } from "../testing/plugin-stores.ts";
import { ownsThread } from "../threads/thread-privacy.ts";
import { workspaceDir } from "../workspace/workspace.ts";
import { ZipReader } from "../zip.ts";
import { decideQuiz, postQuiz } from "../widgets/quiz.ts";
import { exportedTasks, stagedForOthers, type ThreadReads } from "./bot-zip-reader.ts";
import { importBotZip, inspectBotZip, planBotZip, writeBotZip, type BotZipHost } from "./bot-zip.ts";

const OWNER = "pr_00000000-0000-4000-8000-0000000000aa";
const MEMBER = "pr_00000000-0000-4000-8000-0000000000bb";
const PNG = (tail: string) => Buffer.from(`89504e470d0a1a0a0000000d49484452000000010000000108060000${tail}`, "hex");
const selection = () => ({ instanceId: "fixture", model: "fixture-model" });
const dirs: string[] = [];
beforeEach(() => rmSync(DATA_DIR, { recursive: true, force: true }));
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const quiz = (question: string, right: string) => ({ v: 1, root: { type: "Card", presentation: "quiz", questions: [{ question, options: ["never", right], answer: 1 }] } });

function world() {
  const store = new Store(selection);
  const manager = new RoutineManager({
    botState: (id) => store.bot(id) ? "ready" : "missing",
    goalState: () => "missing",
    createTask: (id, title) => store.createTask(id, title),
    startTurn: async () => { throw new Error("An export or an import never runs a bot"); },
  });
  // the routine made in the other person's conversation names that conversation (Routine.sourceThreadId)
  const madeIn = new Map<string, string>();
  const routines = {
    listRoutines: () => manager.listRoutines().map((routine) => madeIn.has(routine.id) ? { ...routine, sourceThreadId: madeIn.get(routine.id)! } : routine),
    create: manager.create.bind(manager),
  } as unknown as RoutineManager;
  const host: BotZipHost = {
    store, dataDir: DATA_DIR, appVersion: "test", organization: true, routines: () => routines, webhooks: () => null,
    plugins: botPluginsWithMarketplaces({ dataDir: DATA_DIR, gitEnvironment: () => ({}), policy: () => undefined }),
    marketplaceTokenSources: () => new Set(), emailOf: () => undefined, principalByEmail: () => undefined, mcpServer: () => undefined,
    engineUsable: () => true, defaultSelection: selection, sectionExists: () => false,
  };
  const bot = store.createBot({ name: "Shared", soul: "Be brief.", ownerUserId: OWNER }, { seedMessages: false });
  const workFile = (threadId: string, name: string, text: string) => {
    mkdirSync(join(DATA_DIR, "task-workspaces", bot.id, threadId), { recursive: true });
    writeFileSync(join(DATA_DIR, "task-workspaces", bot.id, threadId, name), text);
  };
  const staged = (threadId: string, rel: string, text: string) => {
    mkdirSync(join(workspaceDir(bot.id), rel, ".."), { recursive: true });
    writeFileSync(join(workspaceDir(bot.id), rel), text);
    store.addStagedFiles(bot.id, threadId, [rel]);
  };
  // the owner's own conversation: the bot's first thread, which records no person
  const ownersThread = bot.threadId;
  store.renameTask(bot.id, ownersThread, "Lighthouse lamps");
  const ownersImage = saveImage(PNG("aa"), "image/png");
  store.appendMessage(ownersThread, { role: "user", kind: "text", text: "Count the lighthouse lamps", at: 100, attachments: [{ kind: "image", path: ownersImage.path, mime: "image/png" }] });
  store.appendMessage(ownersThread, { role: "bot", kind: "widget", at: 101, widget: quiz("How many lamps turn at night?", "all twelve of them") } as never);
  workFile(ownersThread, "lamps.md", "twelve lamps on the east gallery\n");
  staged(ownersThread, "inbox/ada/plan.md", "repaint the gallery rail\n");
  // the conversation of the person the bot is shared with
  const theirs = store.createTask(bot.id, "Harbor survey", false, undefined, undefined, undefined, MEMBER)!.threadId;
  const theirImage = saveImage(PNG("bb"), "image/png");
  store.appendMessage(theirs, { role: "user", kind: "text", text: "The harbor survey is due on the ninth", at: 200, attachments: [{ kind: "image", path: theirImage.path, mime: "image/png" }] });
  store.appendMessage(theirs, { role: "bot", kind: "widget", at: 201, widget: quiz("Which pier floods first?", "the north pier at spring tide") } as never);
  workFile(theirs, "tide-notes.md", "soundings taken at the north pier\n");
  staged(theirs, "inbox/beck/manifest.csv", "cargo,crates of rope\n");
  writeFileSync(join(workspaceDir(bot.id), "MEMORY.md"), "# Memory\n\n- Answers stay short.\n");
  madeIn.set(manager.create({ name: "Tide watch", prompt: "Report the tide", botId: bot.id, enabled: true, schedule: { type: "daily", time: "09:00", weekdays: [1] } }).id, theirs);
  store.setBotGrants(bot.id, [{ target: `user:${MEMBER}`, level: "manage", by: OWNER, at: 1 }]);
  /** The private threads rule, as the server's verdict applies it: the thread's own person. */
  const readsAs = (viewer: string): ThreadReads => (threadId) => ownsThread(viewer, store.taskByThread(bot.id, threadId), OWNER);
  const name = (path: string) => path.replaceAll("\\", "/").split("/").pop()!;
  return { store, host, bot: store.bot(bot.id)!, ownersThread, theirs, readsAs, ownersImage: name(ownersImage.path), theirImage: name(theirImage.path) };
}

/** The zip as a person receives it: written, read back, every entry's name and bytes. */
async function zipOf(host: BotZipHost, botId: string, reads?: ThreadReads, projects?: boolean) {
  const chunks: Buffer[] = [];
  await writeBotZip(planBotZip(host, botId, { conversations: true, sharing: false }, reads, projects), (chunk) => { chunks.push(chunk); });
  const dir = mkdtempSync(join(tmpdir(), "sagax-zip-reader-"));
  dirs.push(dir);
  const file = join(dir, "shared.sagaxbot.zip");
  writeFileSync(file, Buffer.concat(chunks));
  const reader = ZipReader.open(file, { maxEntries: 10_000, maxTotalBytes: 64 * 1024 ** 2, maxEntryBytes: 64 * 1024 ** 2 });
  const names = [...reader.entries.keys()];
  const text = names.map((entry) => `${entry}\n${reader.read(entry).toString("latin1")}`).join("\n");
  const manifest = reader.json("manifest.json") as { includes: Record<string, number> };
  return { file, names, text, manifest };
}

const THEIRS = ["Harbor survey", "harbor survey is due", "pier floods", "north pier", "crates of rope", "manifest.csv", "tide-notes"];
const OWNERS = ["Lighthouse lamps", "Count the lighthouse lamps", "lamps turn at night", "all twelve of them", "east gallery", "gallery rail", "inbox/ada"];

describe("a bot export holds only the conversations its person may read (D-20261210-004)", () => {
  it("the owner of a shared bot: nothing of the other person's conversation, anywhere in the zip", async () => {
    const w = world();
    const zip = await zipOf(w.host, w.bot.id, w.readsAs(OWNER));
    for (const word of [w.theirs, w.theirImage, ...THEIRS]) expect(zip.text, word).not.toContain(word);
    // their own conversation is whole: the thread, its record, its work folder, its attachment, its staged file, its quiz row with the answers
    expect(zip.names).toEqual(expect.arrayContaining([
      `conversations/threads/${w.ownersThread}.json`, `conversations/files/${w.ownersThread}/lamps.md`, "conversations/tasks.json",
      `attachments/${w.ownersImage}`, "workspace/inbox/ada/plan.md", "workspace/MEMORY.md", "routines.json",
    ]));
    for (const word of OWNERS) expect(zip.text, word).toContain(word);
    expect(zip.text).toContain('"answer":1');
    expect(zip.manifest.includes).toMatchObject({ conversations: 1, messages: 2, attachments: 1, routines: 1 });
    // the routine stays the bot's; the conversation it was made in is not named
    expect(zip.text).toContain("Tide watch");
  });

  it("the person it is shared with, at the manage level: their own conversation only", async () => {
    const w = world();
    const zip = await zipOf(w.host, w.bot.id, w.readsAs(MEMBER));
    for (const word of [w.ownersThread, w.ownersImage, ...OWNERS]) expect(zip.text, word).not.toContain(word);
    expect(zip.names).toEqual(expect.arrayContaining([
      `conversations/threads/${w.theirs}.json`, `conversations/files/${w.theirs}/tide-notes.md`, `attachments/${w.theirImage}`, "workspace/inbox/beck/manifest.csv", "workspace/MEMORY.md",
    ]));
    for (const word of THEIRS) expect(zip.text, word).toContain(word);
    expect(zip.manifest.includes).toMatchObject({ conversations: 1, messages: 2, attachments: 1 });
    // the routine names their own conversation, as before
    expect(zip.text).toContain(`"sourceThreadId": "${w.theirs}"`);
  });

  it("a person who reads none of its conversations (an administrator): the bot without any conversation", async () => {
    const w = world();
    const zip = await zipOf(w.host, w.bot.id, w.readsAs("pr_00000000-0000-4000-8000-0000000000cc"));
    for (const word of [w.theirs, w.ownersThread, w.theirImage, w.ownersImage, ...THEIRS, ...OWNERS]) expect(zip.text, word).not.toContain(word);
    expect(zip.names).toEqual(expect.arrayContaining(["conversations/tasks.json", "workspace/MEMORY.md", "SOUL.md", "bot.json"]));
    expect(zip.manifest.includes).toMatchObject({ conversations: 0, messages: 0, attachments: 0 });
  });

  it("without a verdict (a server with one person) the zip holds every conversation, as before", async () => {
    const w = world();
    const zip = await zipOf(w.host, w.bot.id);
    for (const word of [w.theirs, w.ownersThread, w.theirImage, w.ownersImage, ...THEIRS, ...OWNERS]) expect(zip.text, word).toContain(word);
    expect(zip.manifest.includes).toMatchObject({ conversations: 2, messages: 4, attachments: 2 });
    expect(zip.text).toContain(`"sourceThreadId": "${w.theirs}"`);
    expect(zip.text).toContain(`"threadId": "${w.ownersThread}"`);
  });

  it("imports a zip of every conversation (the format before this rule) and a zip of one person's", async () => {
    const w = world();
    const whole = inspectBotZip((await zipOf(w.host, w.bot.id)).file);
    const copy = await importBotZip(w.host, whole, { ownerPrincipalId: OWNER, asMember: false, conversations: true, sharing: false });
    const all = w.store.bot(copy.botId)!.tasks!;
    expect(all.map((task) => task.title).sort()).toEqual(["Harbor survey", "Lighthouse lamps"]);
    expect(all.flatMap((task) => w.store.messagesFor(task.threadId)).map((message) => message.text).filter(Boolean).sort()).toEqual(["Count the lighthouse lamps", "The harbor survey is due on the ninth"]);

    const own = inspectBotZip((await zipOf(w.host, w.bot.id, w.readsAs(OWNER))).file);
    const mine = await importBotZip(w.host, own, { ownerPrincipalId: OWNER, asMember: false, conversations: true, sharing: false });
    const kept = w.store.bot(mine.botId)!.tasks!;
    expect(kept.map((task) => task.title)).toEqual(["Lighthouse lamps"]);
    expect(w.store.messagesFor(kept[0]!.threadId).map((message) => message.text).filter(Boolean)).toEqual(["Count the lighthouse lamps"]);
    expect(mine.warnings.join("\n")).not.toMatch(/conversation/i);
  });

  it("keeps the answer key of an unanswered quiz in the person's own backup, and grades again after import", async () => {
    const w = world();
    const explanation = "The gallery stays lit all night.";
    const posted = postQuiz({
      store: w.store, threadId: w.ownersThread, french: false,
      root: { type: "Card", presentation: "quiz", title: "Lamps", questions: [
        { question: "Which lamp faces the channel?", options: ["the west lamp", "the east lamp"], answer: 1, explanation },
      ] } as never,
    });
    if (!posted.ok) throw new Error(posted.error);
    const stored = w.store.messagesFor(w.ownersThread).find((message) => message.id === posted.messageId)!;
    expect(stored.widget?.root).toMatchObject({ step: 0, answers: [] });
    expect(JSON.stringify(stored.widget?.root)).not.toContain(explanation);

    const owners = await zipOf(w.host, w.bot.id, w.readsAs(OWNER));
    expect(owners.text).toContain(explanation);
    expect(owners.text).toContain('"answer":1');
    const shared = await zipOf(w.host, w.bot.id, w.readsAs(MEMBER));
    expect(shared.text).not.toContain(explanation);

    const imported = await importBotZip(w.host, inspectBotZip(owners.file), { ownerPrincipalId: OWNER, asMember: false, conversations: true, sharing: false });
    const threadId = w.store.bot(imported.botId)!.tasks![0]!.threadId;
    const restored = w.store.messagesFor(threadId).find((message) => message.widget?.quiz?.key?.[0]?.explanation === explanation)!;
    expect(restored.widget?.quiz?.key).toEqual([{ answer: 1, explanation }]);
    expect(restored.widget?.root).toMatchObject({ step: 0, answers: [] });
    const graded = decideQuiz({ store: w.store, threadId, message: restored, ref: "answer", values: { question: "0", choice: "0" } });
    expect(graded).toMatchObject({ ok: true, message: { widget: { root: { answers: [{ choice: 0, right: 1, correct: false, explanation }] } } } });
  });
});

describe("what goes with a conversation", () => {
  it("a confidential thread never leaves, whoever asks; a staged file two conversations name stays with the one read", () => {
    const tasks = [
      { threadId: "t-own", stagedFiles: ["inbox/ada/shared.csv", "inbox/ada/own.md", "attachments/a.png"] },
      { threadId: "t-other", stagedFiles: ["inbox/ada/shared.csv", "inbox/beck/theirs.md"] },
      { threadId: "t-secret", confidential: true },
    ] as never[];
    const reads: ThreadReads = (threadId) => threadId !== "t-other";
    expect(exportedTasks(tasks, reads).map((task) => task.threadId)).toEqual(["t-own"]);
    const skip = stagedForOthers(tasks, reads);
    expect(["inbox/ada/shared.csv", "inbox/ada/own.md", "inbox/beck/theirs.md", "MEMORY.md", "inbox"].map(skip)).toEqual([false, false, true, false, false]);
  });
});

describe("a project goes only in its person's export (M-20261216-012)", () => {
  it("its instructions, files and folder record leave with the owner's export, never with a manager's or an administrator's", async () => {
    const w = world();
    const folder = w.store.createProject(w.bot.id, "Nimbus")!;
    w.store.patchProject(w.bot.id, folder.id, { project: { description: "the private plans of Nimbus" } });
    const plain = w.store.createProject(w.bot.id, "Plain label")!;
    mkdirSync(join(workspaceDir(w.bot.id), "projects", folder.id, "files"), { recursive: true });
    writeFileSync(join(workspaceDir(w.bot.id), "projects", folder.id, "INSTRUCTIONS.md"), "Answer about the Nimbus launch\n");
    writeFileSync(join(workspaceDir(w.bot.id), "projects", folder.id, "files", "brief.md"), "Nimbus brief\n");
    const theirs = await zipOf(w.host, w.bot.id, w.readsAs(MEMBER), false);
    expect(theirs.names.filter((name) => name.toLowerCase().startsWith("workspace/projects"))).toEqual([]);
    for (const word of ["Nimbus launch", "Nimbus brief", "private plans of Nimbus", folder.id]) expect(theirs.text, word).not.toContain(word);
    expect(theirs.text).toContain(plain.id);
    expect(theirs.names).toContain("workspace/MEMORY.md");
    const owners = await zipOf(w.host, w.bot.id, w.readsAs(OWNER), true);
    expect(owners.names).toEqual(expect.arrayContaining([`workspace/projects/${folder.id}/INSTRUCTIONS.md`, `workspace/projects/${folder.id}/files/brief.md`]));
    expect(owners.text).toContain("private plans of Nimbus");
  });
});
