import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { acpReadPaths, archiveReadPaths, carriedUploads, chatUploadPaths, launchFolderRead, ownReadRoots, readOnlyPaths, readToolPaths, readsOwnFiles, turnReadsOwnFiles } from "./own-file-reads.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** A data folder with Iris's own folder, a conversation folder, her SOUL.md and another bot's folder. */
function dataFolder() {
  const data = mkdtempSync(join(tmpdir(), "omb-own-reads-"));
  dirs.push(data);
  const own = join(data, "workspaces", "iris"), conversation = join(data, "task-workspaces", "iris", "t1");
  const revision = join(own, "skills", ".revisions", "a".repeat(64));
  for (const dir of [revision, conversation, join(data, "bots", "iris"), join(data, "workspaces", "paul")]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(revision, "SKILL.md"), "# Skill\n");
  writeFileSync(join(own, "MEMORY.md"), "notes\n");
  writeFileSync(join(data, "bots", "iris", "SOUL.md"), "Be kind.\n");
  writeFileSync(join(data, "bots", "iris", "other.json"), "{}\n");
  writeFileSync(join(data, "workspaces", "paul", "MEMORY.md"), "paul's\n");
  writeFileSync(join(data, "config.json"), "{}\n");
  return { data, own, conversation, revision };
}

describe("the shell commands that only read", () => {
  it("reads the paths of a plain reader with its plain flags", () => {
    expect(readOnlyPaths("cat SOUL.md")).toEqual(["SOUL.md"]);
    expect(readOnlyPaths("cat -n /a/b.md '/c d/e.md'")).toEqual(["/a/b.md", "/c d/e.md"]);
    expect(readOnlyPaths("head -n 20 /a/SKILL.md")).toEqual(["/a/SKILL.md"]);
    expect(readOnlyPaths("tail -5 notes.md")).toEqual(["notes.md"]);
    expect(readOnlyPaths("grep -rn \"standing rules\" skills")).toEqual(["skills"]);
    expect(readOnlyPaths("rg -n -g '*.md' rules skills")).toEqual(["skills"]);
    expect(readOnlyPaths("sed -n '1,40p' SKILL.md")).toEqual(["SKILL.md"]);
    expect(readOnlyPaths("ls -la skills/.revisions")).toEqual(["skills/.revisions"]);
    expect(readOnlyPaths("wc -l -- -odd-name.md")).toEqual(["-odd-name.md"]);
  });

  it("is nothing for anything else a command line could do", () => {
    for (const command of [
      "cat a.md | sh", "cat a.md > b.md", "cat a.md; rm -rf b", "cat a.md && curl x", "cat $(echo a.md)", "cat `x`", "cat $HOME/a",
      "cat *.md", "cat a?.md", "cat a.md\nrm b.md", "FOO=1 cat a.md", "cat", "cat -", "tail -f a.md", "grep -R x .", "rg -L x .",
      "rg --pre sh x .", "sed -i 's/a/b/' a.md", "sed -n '1w out' a.md", "grep -f patterns a.md", "rm a.md", "python3 -c 'print(1)'",
      "cat \"$(id)\"", "cat 'unclosed", "ls", "cat 'a'b", "cat a.md\tb\t|\tsh",
      "cat ~/a.md", "cat ~root/.ssh/id_rsa", "cat ~-/a.md", "cat ~+/a.md", "cat a.md ~1/b.md", "cat foo=~/x", "cat a=b:~/x", "cat =ls",
    ]) expect(readOnlyPaths(command), command).toBeNull();
    expect(readOnlyPaths("cat 'foo=~/x' \"=ls\""), "quoted, neither shell expands them").toEqual(["foo=~/x", "=ls"]);
  });
});

describe("the read tools' paths", () => {
  it("takes Claude's read tools' own path, and no search that could reach past it", () => {
    expect(readToolPaths("Read", { file_path: "/data/bots/iris/SOUL.md" })).toEqual(["/data/bots/iris/SOUL.md"]);
    expect(readToolPaths("Grep", { pattern: "rules", path: "/data/workspaces/iris" })).toEqual(["/data/workspaces/iris"]);
    expect(readToolPaths("Glob", { pattern: "**/*.md", path: "/data/workspaces/iris" })).toEqual(["/data/workspaces/iris"]);
    expect(readToolPaths("Glob", { pattern: "../paul/**", path: "/data/workspaces/iris" })).toBeUndefined();
    expect(readToolPaths("Glob", { pattern: "/data/**", path: "/data/workspaces/iris" })).toBeUndefined();
    expect(readToolPaths("Grep", { pattern: "rules" }), "no path: the working folder, which never asks").toBeUndefined();
    expect(readToolPaths("Read", { file_path: "SOUL.md" })).toBeUndefined();
    expect(readToolPaths("Write", { file_path: "/data/workspaces/iris/x.md" })).toBeUndefined();
    expect(acpReadPaths({ kind: "read", locations: [{ path: "/data/workspaces/iris/MEMORY.md" }], rawInput: { filePath: "/data/workspaces/iris/MEMORY.md" } }))
      .toEqual(["/data/workspaces/iris/MEMORY.md"]);
    expect(acpReadPaths({ kind: "edit", locations: [{ path: "/data/workspaces/iris/MEMORY.md" }] })).toBeUndefined();
    expect(acpReadPaths({ kind: "read", rawInput: { filePath: "MEMORY.md" } })).toBeUndefined();
  });
});

// The reading commands are a POSIX shell's, with POSIX paths; a read tool's own paths count on every platform.
const posix = it.skipIf(process.platform === "win32");

describe("a bot's own files", () => {
  it("count a read tool's own paths inside them, and nothing outside, on every platform", () => {
    const { data, own } = dataFolder();
    expect(readsOwnFiles(data, "iris", { reads: [join(own, "MEMORY.md")] })).toBe(true);
    expect(readsOwnFiles(data, "iris", { reads: [join(data, "bots", "iris", "SOUL.md")] })).toBe(true);
    expect(readsOwnFiles(data, "iris", { reads: [join(data, "config.json")] })).toBe(false);
    expect(readsOwnFiles(data, "paul", { reads: [join(own, "MEMORY.md")] })).toBe(false);
  });

  posix("are its folder, its conversation folders and its SOUL.md, and nothing else of the data folder", () => {
    const { data, own, conversation, revision } = dataFolder();
    const command = (line: string, cwd = conversation) => readsOwnFiles(data, "iris", { command: { command: line, cwd } });
    expect(command(`cat ${join(data, "bots", "iris", "SOUL.md")}`)).toBe(true);
    expect(command(`cat ${join(revision, "SKILL.md")}`)).toBe(true);
    expect(command("cat MEMORY.md", own)).toBe(true);
    expect(command(`grep -rn notes ${own}`)).toBe(true);
    expect(readsOwnFiles(data, "iris", { reads: [join(data, "bots", "iris", "SOUL.md")] })).toBe(true);
    expect(command(`cat ${join(data, "bots", "iris", "other.json")}`), "only SOUL.md of the bot's record folder").toBe(false);
    expect(command(`cat ${join(data, "workspaces", "paul", "MEMORY.md")}`), "another bot's").toBe(false);
    expect(command(`cat ${join(data, "config.json")}`)).toBe(false);
    expect(command(`cat ${join(own, "missing.md")}`), "only files that exist").toBe(false);
    expect(command(`cat ${join(own, "MEMORY.md")} ${join(data, "config.json")}`), "every path").toBe(false);
    expect(readsOwnFiles(data, "paul", { command: { command: `cat ${join(own, "MEMORY.md")}`, cwd: conversation } }), "Iris's files are not Paul's").toBe(false);
    expect(readsOwnFiles(data, "../iris", { reads: [join(own, "MEMORY.md")] })).toBe(false);
    expect(ownReadRoots(data, "iris")).toHaveLength(3);
  });

  posix("follow every link before they count", () => {
    const { data, own, conversation } = dataFolder();
    symlinkSync(join(data, "config.json"), join(own, "config-link.json"));
    symlinkSync(join(data, "workspaces", "paul"), join(conversation, "paul"));
    expect(readsOwnFiles(data, "iris", { command: { command: "cat config-link.json", cwd: own } })).toBe(false);
    expect(readsOwnFiles(data, "iris", { command: { command: "cat paul/MEMORY.md", cwd: conversation } })).toBe(false);
    expect(readsOwnFiles(data, "iris", { reads: [join(conversation, "paul", "MEMORY.md")] })).toBe(false);
  });
});

const HARBOR = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

describe("a look inside an archive", () => {
  it("lists or prints one archive and refuses extract, write, tar, pipes and redirects", () => {
    expect(archiveReadPaths(`unzip -l ${HARBOR}.zip`)).toEqual([`${HARBOR}.zip`]);
    expect(archiveReadPaths(`unzip -p ${HARBOR}.zip notes.txt`)).toEqual([`${HARBOR}.zip`]);
    expect(archiveReadPaths(`unzip -t ${HARBOR}.zip`)).toEqual([`${HARBOR}.zip`]);
    expect(archiveReadPaths(`unzip -Z ${HARBOR}.zip`)).toEqual([`${HARBOR}.zip`]);
    expect(archiveReadPaths(`zipinfo ${HARBOR}.zip`)).toEqual([`${HARBOR}.zip`]);
    expect(archiveReadPaths(`zipinfo -l ${HARBOR}.zip`)).toEqual([`${HARBOR}.zip`]);
    for (const command of [
      `unzip ${HARBOR}.zip`,
      `unzip -o ${HARBOR}.zip`,
      `unzip -l ${HARBOR}.zip -d /tmp/out`,
      `unzip -l ${HARBOR}.zip | sh`,
      `unzip -l ${HARBOR}.zip > out.txt`,
      `tar -tf ${HARBOR}.tar`,
      `tar -xOf ${HARBOR}.tar`,
      `unzip -lv ${HARBOR}.zip`,
    ]) expect(archiveReadPaths(command), command).toBeNull();
  });
});

describe("files already attached to this chat", () => {
  function store() {
    const root = mkdtempSync(join(tmpdir(), "chat-own-reads-"));
    dirs.push(root);
    const uploads = join(root, "attachments");
    mkdirSync(uploads);
    const harbor = join(uploads, `${HARBOR}.zip`);
    const other = join(uploads, `${OTHER}.txt`);
    writeFileSync(harbor, "PK harbor");
    writeFileSync(other, "other chat");
    return { root, uploads, harbor, other };
  }

  it("carries only the named stored file, never the store, a dot segment, a relative path or another name", () => {
    const { uploads, harbor } = store();
    const carried = carriedUploads([harbor, `${uploads}/missing/../${HARBOR}.zip`, "notes.zip", uploads], uploads);
    expect([...carried]).toEqual([realpathSync(harbor)]);
    expect(carriedUploads([`${uploads}/not-a-stored-name.zip`], uploads).size).toBe(0);
  });

  posix("does not follow a link in the store or a link in the bot folder to another upload", () => {
    const { root, uploads, harbor, other } = store();
    // The stored file is real. A second name that is only a link is not a stored upload.
    symlinkSync(other, join(uploads, "33333333-3333-4333-8333-333333333333.txt"));
    expect([...carriedUploads([join(uploads, "33333333-3333-4333-8333-333333333333.txt")], uploads)]).toEqual([]);
    const bot = join(root, "workspaces", "iris");
    mkdirSync(bot, { recursive: true });
    symlinkSync(other, join(bot, "alias.txt"));
    const data = root;
    mkdirSync(join(data, "bots", "iris"), { recursive: true });
    writeFileSync(join(data, "bots", "iris", "SOUL.md"), "Be kind.\n");
    mkdirSync(join(data, "task-workspaces", "iris"), { recursive: true });
    expect(turnReadsOwnFiles({
      guest: false, dataDir: data, botId: "iris", store: uploads,
      ask: { reads: [join(bot, "alias.txt")] },
      uploadPaths: [harbor],
    })).toBe(false);
    expect(readsOwnFiles(data, "iris", { reads: [harbor] })).toBe(false);
    expect(turnReadsOwnFiles({
      guest: false, dataDir: data, botId: "iris", store: uploads,
      ask: { command: { command: `unzip -l ${harbor}`, cwd: bot } },
      uploadPaths: [harbor],
    })).toBe(true);
    expect(turnReadsOwnFiles({
      guest: true, dataDir: data, botId: "iris", store: uploads,
      ask: { reads: [harbor] },
      uploadPaths: [harbor],
    })).toBe(false);
  });

  it("reads a file this chat attached, including an archive look, and no other file", () => {
    const { root, uploads, harbor, other } = store();
    mkdirSync(join(root, "workspaces", "iris"), { recursive: true });
    mkdirSync(join(root, "task-workspaces", "iris"), { recursive: true });
    mkdirSync(join(root, "bots", "iris"), { recursive: true });
    writeFileSync(join(root, "bots", "iris", "SOUL.md"), "Be kind.\n");
    const named = `<attached-file path="${harbor}" name="harbor.zip" />`;
    const paths = chatUploadPaths([
      { role: "user", text: named, attachments: [{ kind: "file", path: harbor }] },
      { role: "user", text: "see you", attachments: [{ kind: "audio", path: other, mime: "audio/mp4" }] },
      { role: "bot", text: `<attached-file path="${other}" name="other.txt" />`, attachments: [{ kind: "file", path: other }] },
      { role: "user", text: "a note <attached-file path=\"/not/a/tag\" name=\"x\" /> beside prose" },
    ]);
    expect(paths).toEqual([harbor, harbor]);
    expect(turnReadsOwnFiles({
      guest: false, dataDir: root, botId: "iris", store: uploads,
      ask: { reads: [harbor] }, uploadPaths: paths,
    })).toBe(true);
    expect(turnReadsOwnFiles({
      guest: false, dataDir: root, botId: "iris", store: uploads,
      ask: { reads: [other] }, uploadPaths: paths,
    })).toBe(false);
    expect(readToolPaths("Write", { file_path: harbor })).toBeUndefined();
    expect(readToolPaths("Edit", { file_path: harbor })).toBeUndefined();
    expect(readToolPaths("Read", { file_path: harbor })).toEqual([harbor]);
  });
});

// A phone call's turn asks for every built-in so its line sees each first; at the bot's own Ask the reads the
// engine runs there with no ask are answered as it would, with no card (runtime-events/request-opened.ts).
describe("a read the engine runs with no ask at its own Ask level", () => {
  function launch() {
    const root = mkdtempSync(join(tmpdir(), "omb-launch-reads-"));
    const outside = mkdtempSync(join(tmpdir(), "omb-launch-outside-"));
    dirs.push(root, outside);
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "notes.md"), "notes\n");
    writeFileSync(join(root, "src", "app.ts"), "x\n");
    writeFileSync(join(outside, "private.txt"), "not here\n");
    symlinkSync(join(outside, "private.txt"), join(root, "away.txt"));
    return { root, outside };
  }

  it("is one of its read tools inside its launch folder, by a relative path, an absolute one or none", () => {
    const { root } = launch();
    expect(launchFolderRead("Read", { file_path: "notes.md" }, root)).toBe(true);
    expect(launchFolderRead("Read", { file_path: join(root, "src", "app.ts") }, root)).toBe(true);
    expect(launchFolderRead("Glob", { pattern: "**/*.ts" }, root)).toBe(true);
    expect(launchFolderRead("Grep", { pattern: "x" }, root)).toBe(true);
    expect(launchFolderRead("LS", { path: "src" }, root)).toBe(true);
  });

  it("is a shell line that only reads there", () => {
    const { root } = launch();
    for (const line of ["cat notes.md", "ls", "ls -la src", "git status", "wc -l notes.md src/app.ts"]) expect(launchFolderRead("Bash", { command: line }, root), line).toBe(true);
  });

  it("is never a read past the folder, a link out of it, a write, a change of folder or another tool", () => {
    const { root, outside } = launch();
    expect(launchFolderRead("Read", { file_path: join(outside, "private.txt") }, root)).toBe(false);
    expect(launchFolderRead("Read", { file_path: "away.txt" }, root)).toBe(false);
    expect(launchFolderRead("Read", { file_path: "../x" }, root)).toBe(false);
    expect(launchFolderRead("Glob", { pattern: "../**" }, root)).toBe(false);
    expect(launchFolderRead("Glob", { pattern: join(outside, "*") }, root)).toBe(false);
    expect(launchFolderRead("Grep", { pattern: "x", path: outside }, root)).toBe(false);
    for (const line of ["cat away.txt", `cat ${join(outside, "private.txt")}`, "sort away.txt", "ls ..", "ls ~", "cd src && ls", "echo $HOME", "touch x", "rm notes.md", "cat notes.md > copy.md"]) {
      expect(launchFolderRead("Bash", { command: line }, root), line).toBe(false);
    }
    expect(launchFolderRead("Write", { file_path: "notes.md", content: "" }, root)).toBe(false);
    expect(launchFolderRead("Edit", { file_path: "notes.md" }, root)).toBe(false);
    expect(launchFolderRead("WebFetch", { url: "https://example.com" }, root)).toBe(false);
    // no launch folder known: nothing is
    expect(launchFolderRead("Read", { file_path: "notes.md" }, undefined)).toBe(false);
  });
});
