// Putting back the files one turn changed, against REAL git in mkdtemp
// folders: created, deleted and modified files return to their pre-turn
// state, and anything changed since the turn ended is left as it is.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { restoreTurnFiles } from "./checkpoint-restore.ts";
import { diffWorkingTree, release, snapshot } from "./checkpoints.ts";
import { removeTempDir } from "./testing/cleanup.ts";

const scratchDirs: string[] = [];
afterAll(async () => {
  for (const dir of scratchDirs) await removeTempDir(dir);
});

let seq = 0;
function workspace(files: Record<string, string> = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "omb-restore-ws-"));
  scratchDirs.push(cwd);
  seq += 1;
  const at = (name: string) => join(cwd, name);
  const write = (name: string, text: string) => {
    mkdirSync(dirname(at(name)), { recursive: true });
    writeFileSync(at(name), text);
  };
  for (const [name, text] of Object.entries(files)) write(name, text);
  const read = (name: string) => readFileSync(at(name), "utf8");
  return { bot: `restore-test-bot-${seq}`, cwd, at, write, read };
}

/** One turn as the server runs it: pinned snapshot, work, settled diff. */
async function turn(ws: { bot: string; cwd: string }, id: string, work: () => void, thread = "thread-ada") {
  const before = await snapshot(ws.bot, ws.cwd, id, undefined, { pin: id });
  expect(before).toMatch(/^[0-9a-f]{40}$/);
  work();
  const diff = await diffWorkingTree(ws.bot, ws.cwd, before!, undefined, { thread, turn: id, pin: id });
  await release(ws.bot, ws.cwd, id);
  return diff;
}

describe("restoreTurnFiles", () => {
  it("restores created, deleted and modified files", async () => {
    const ws = workspace({ "modified.txt": "before", "deleted.txt": "gone soon", "sub/deep.txt": "deep", "same.txt": "same" });
    await turn(ws, "turn-1", () => {
      ws.write("modified.txt", "after");
      ws.write("created/new.txt", "new");
      rmSync(ws.at("deleted.txt"));
      rmSync(ws.at("sub"), { recursive: true });
    });

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.restored.sort()).toEqual(["created/new.txt", "deleted.txt", "modified.txt", "sub/deep.txt"]);
    expect(result?.kept).toEqual([]);
    expect(result?.failed).toEqual([]);
    expect(ws.read("modified.txt")).toBe("before");
    expect(ws.read("deleted.txt")).toBe("gone soon");
    expect(ws.read("sub/deep.txt")).toBe("deep");
    expect(ws.read("same.txt")).toBe("same");
    expect(existsSync(ws.at("created/new.txt"))).toBe(false);
  });

  it("leaves a file a person changed after the turn, and restores the rest", async () => {
    const ws = workspace({ "edited.txt": "before", "other.txt": "before", "deleted.txt": "old" });
    await turn(ws, "turn-1", () => {
      ws.write("edited.txt", "bot");
      ws.write("other.txt", "bot");
      ws.write("created.txt", "bot");
      rmSync(ws.at("deleted.txt"));
    });
    ws.write("edited.txt", "person");
    ws.write("created.txt", "person");
    ws.write("deleted.txt", "person");

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.restored).toEqual(["other.txt"]);
    expect(result?.kept.sort()).toEqual(["created.txt", "deleted.txt", "edited.txt"]);
    expect(ws.read("edited.txt")).toBe("person");
    expect(ws.read("created.txt")).toBe("person");
    expect(ws.read("deleted.txt")).toBe("person");
    expect(ws.read("other.txt")).toBe("before");
  });

  it("still restores after later snapshots and a second time changes nothing", async () => {
    const ws = workspace({ "a.txt": "before" });
    await turn(ws, "turn-1", () => ws.write("a.txt", "after"));
    ws.write("unrelated.txt", "person");
    await snapshot(ws.bot, ws.cwd, "later");

    expect((await restoreTurnFiles(ws.bot, "thread-ada", "turn-1"))?.restored).toEqual(["a.txt"]);
    expect(await restoreTurnFiles(ws.bot, "thread-ada", "turn-1")).toEqual({ restored: [], kept: [], failed: [] });
    expect(ws.read("unrelated.txt")).toBe("person");
  });

  it("answers null when the turn's state was not kept", async () => {
    const ws = workspace({ "a.txt": "one" });
    expect(await restoreTurnFiles(ws.bot, "thread-ada", "turn-1")).toBeNull();
    await turn(ws, "turn-1", () => ws.write("a.txt", "two"));
    await turn(ws, "turn-2", () => ws.write("a.txt", "three"));

    expect(await restoreTurnFiles(ws.bot, "thread-ada", "turn-1")).toBeNull();
    expect(await restoreTurnFiles(ws.bot, "thread-other", "turn-2")).toBeNull();
    expect(ws.read("a.txt")).toBe("three");
  });

  it("swaps a file and a folder back", async () => {
    const ws = workspace({ "one": "file", "two/inner.txt": "inner" });
    await turn(ws, "turn-1", () => {
      rmSync(ws.at("one"));
      ws.write("one/inner.txt", "x");
      rmSync(ws.at("two"), { recursive: true });
      ws.write("two", "y");
    });

    expect((await restoreTurnFiles(ws.bot, "thread-ada", "turn-1"))?.kept).toEqual([]);
    expect(ws.read("one")).toBe("file");
    expect(ws.read("two/inner.txt")).toBe("inner");
  });

  it.skipIf(process.platform === "win32")("keeps a file's permissions and never writes through a link", async () => {
    const ws = workspace({ "private.txt": "before", "dir/linked.txt": "before" });
    chmodSync(ws.at("private.txt"), 0o600);
    const outside = workspace({ "linked.txt": "bot" });
    await turn(ws, "turn-1", () => {
      ws.write("private.txt", "after");
      ws.write("dir/linked.txt", "bot");
    });
    rmSync(ws.at("dir"), { recursive: true });
    symlinkSync(outside.cwd, ws.at("dir"));

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.kept).toEqual(["dir/linked.txt"]);
    expect(outside.read("linked.txt")).toBe("bot");
    expect(ws.read("private.txt")).toBe("before");
    expect(statSync(ws.at("private.txt")).mode & 0o777).toBe(0o600);
  });

  // Files that were never snapshotted look "created" once the turn makes them
  // visible to the snapshot. They existed before, so they are not removed.
  it("does not remove a file an ignore rule hid before the turn", async () => {
    const ws = workspace({ ".gitignore": "notes.txt\n", "notes.txt": "mine" });
    await turn(ws, "turn-1", () => {
      ws.write(".gitignore", "");
      ws.write("new.txt", "bot");
    });

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.restored.sort()).toEqual([".gitignore", "new.txt"]);
    expect(result?.kept).toEqual(["notes.txt"]);
    expect(ws.read("notes.txt")).toBe("mine");
  });

  it("does not remove files a cache tag hid before the turn", async () => {
    const ws = workspace({
      "scratch/CACHEDIR.TAG": "Signature: 8a477f597d28d172789f06886806bc55\n",
      "scratch/mine.txt": "mine",
    });
    await turn(ws, "turn-1", () => {
      rmSync(ws.at("scratch/CACHEDIR.TAG"));
      ws.write("new.txt", "bot");
    });

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.restored).toEqual(["new.txt"]);
    expect(result?.kept).toEqual(["scratch/mine.txt"]);
    expect(ws.read("scratch/mine.txt")).toBe("mine");
  });

  it("does not remove an oversized file the turn shrank", async () => {
    const ws = workspace({ "big.data": "" });
    truncateSync(ws.at("big.data"), 51 * 1024 * 1024);
    await turn(ws, "turn-1", () => ws.write("big.data", "small"));

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.kept).toEqual(["big.data"]);
    expect(ws.read("big.data")).toBe("small");
  });

  it("does not remove the files of a nested repository whose .git the turn removed", async () => {
    const ws = workspace({ "nested/mine.txt": "mine" });
    const { execFileSync } = await import("node:child_process");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd: ws.at("nested") });
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "base");
    await turn(ws, "turn-1", () => rmSync(ws.at("nested/.git"), { recursive: true, force: true }));

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.kept).toContain("nested/mine.txt");
    expect(ws.read("nested/mine.txt")).toBe("mine");
  });
});
