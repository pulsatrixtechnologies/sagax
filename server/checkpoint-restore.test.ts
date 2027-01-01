// Putting back the files one turn changed, against REAL git in mkdtemp
// folders: created, deleted and modified files return to their pre-turn
// state, and anything changed since the turn ended is left as it is.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

import { restoreTurnFiles } from "./checkpoint-restore.ts";
import { CHECKPOINTS_DIR, diffWorkingTree, release, snapshot } from "./checkpoints.ts";
import { removeTempDir } from "./testing/cleanup.ts";

const identities = vi.hoisted(() => new Map<string, bigint>());
vi.mock("node:fs/promises", async (load) => {
  const fs = await load<typeof import("node:fs/promises")>();
  return { ...fs, async lstat(path: string, options?: { bigint?: boolean }) {
    const result = await fs.lstat(path, options);
    const id = identities.get(path);
    if (id !== undefined) Object.assign(result, { ino: options?.bigint ? id : Number(id) });
    return result;
  } };
});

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

/** Whether the temp filesystem tells two names apart that differ in case. */
function caseSensitiveFolder(): boolean {
  const dir = mkdtempSync(join(tmpdir(), "omb-case-"));
  try {
    writeFileSync(join(dir, "probe"), "");
    return !existsSync(join(dir, "PROBE"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Rewrite a file the way many tools do: a new file renamed over the old one. */
function replace(path: string, text: string): void {
  writeFileSync(`${path}.tmp-new`, text);
  renameSync(`${path}.tmp-new`, path);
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
    expect(await restoreTurnFiles(ws.bot, "thread-ada", "turn-1")).toEqual({ restored: [], kept: [], failed: [], copies: null });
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
      replace(ws.at("notes.txt"), "mine");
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
      replace(ws.at("scratch/mine.txt"), "mine");
    });

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.restored).toEqual(["new.txt"]);
    expect(result?.kept).toEqual(["scratch/mine.txt"]);
    expect(ws.read("scratch/mine.txt")).toBe("mine");
  });

  it("does not remove an oversized file the turn shrank", async () => {
    const ws = workspace({ "big.data": "" });
    truncateSync(ws.at("big.data"), 51 * 1024 * 1024);
    await turn(ws, "turn-1", () => replace(ws.at("big.data"), "small"));

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.kept).toEqual(["big.data"]);
    expect(ws.read("big.data")).toBe("small");
  });

  // A file the snapshot never saw can look "created". One that is older than
  // the turn is kept, whatever hid it.
  it.each([
    ["removes", (ws: ReturnType<typeof workspace>) => rmSync(ws.at("local/.gitignore"))],
    ["rewrites", (ws: ReturnType<typeof workspace>) => ws.write("local/.gitignore", "*.none\n")],
  ])("does not remove the files of a self-ignoring rules file the turn %s", async (_name, work) => {
    const ws = workspace({ "local/.gitignore": "*\n", "local/mine.txt": "mine" });
    await turn(ws, "turn-1", () => {
      work(ws);
      ws.write("new.txt", "bot");
    });

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.restored).toEqual(["new.txt"]);
    expect(result?.kept).toContain("local/mine.txt");
    expect(ws.read("local/mine.txt")).toBe("mine");
    if (_name === "rewrites") expect(ws.read("local/.gitignore")).toBe("*.none\n");
  });

  it.each([
    ["data.db", "data.db.bak", "new data"],
    [".env", "env.backup", null],
  ])("does not destroy the only copy of %s renamed to %s", async (from, to, written) => {
    const ws = workspace({ [from]: "only copy" });
    await turn(ws, "turn-1", () => {
      renameSync(ws.at(from), ws.at(to));
      if (written) ws.write(from, written);
    });

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.kept).toEqual([to]);
    expect(ws.read(to)).toBe("only copy");
  });

  it("keeps a stranded copy when neighboring file IDs round to the same number", async () => {
    const ws = workspace({ "source.txt": "only copy" });
    await turn(ws, "turn-1", () => {
      renameSync(ws.at("source.txt"), ws.at("copy.txt"));
    });
    ws.write("source.txt", "new data");
    const id = 2n ** 53n + 4n;
    expect(Number(id)).toBe(Number(id + 1n));
    identities.set(realpathSync(ws.at("source.txt")), id);
    identities.set(realpathSync(ws.at("copy.txt")), id + 1n);
    try {
      const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");
      expect(result?.kept).toContain("copy.txt");
      expect(ws.read("copy.txt")).toBe("only copy");
    } finally { identities.clear(); }
  });

  // A case-only rename needs a filesystem that tells the two names apart: on
  // a case-insensitive one the snapshot sees no change at all, so there is
  // nothing to restore.
  it.skipIf(!caseSensitiveFolder())("does not destroy the only copy of photo.jpg renamed to photo.JPG", async () => {
    const ws = workspace({ "photo.jpg": "only copy" });
    await turn(ws, "turn-1", () => renameSync(ws.at("photo.jpg"), ws.at("photo.JPG")));

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.kept).toEqual(["photo.JPG"]);
    expect(ws.read("photo.JPG")).toBe("only copy");
  });

  // Renamed and then rewritten, the file is indistinguishable from a new one:
  // nothing a restore removes or overwrites may be the only copy.
  it.each([
    [".env", "env.backup"],
    ["data.db", "data.db.bak"],
  ])("keeps a copy of %s renamed to %s and then rewritten", async (from, to) => {
    const ws = workspace({ [from]: "only copy" });
    await turn(ws, "turn-1", () => {
      renameSync(ws.at(from), ws.at(to));
      replace(ws.at(to), "only copy # moved");
    });

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.restored).toEqual([to]);
    expect(readFileSync(join(result!.copies!, to), "utf8")).toBe("only copy # moved");
  });

  it("keeps a copy of what it overwrites", async () => {
    const ws = workspace({ "app.txt": "app", ".env": "only copy" });
    await turn(ws, "turn-1", () => renameSync(ws.at(".env"), ws.at("app.txt")));

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(ws.read("app.txt")).toBe("app");
    expect(readFileSync(join(result!.copies!, "app.txt"), "utf8")).toBe("only copy");
  });

  it("restores a modified file the turn also added to the ignore rules", async () => {
    const ws = workspace({ ".gitignore": "", "settings.txt": "before" });
    await turn(ws, "turn-1", () => {
      ws.write("settings.txt", "after");
      ws.write(".gitignore", "settings.txt\n");
    });

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.restored.sort()).toEqual([".gitignore", "settings.txt"]);
    expect(result?.kept).toEqual([]);
    expect(ws.read("settings.txt")).toBe("before");
  });

  it("stores nothing of a file the turn added to the ignore rules", async () => {
    const ws = workspace({ ".gitignore": "", "settings.txt": "placeholder" });
    await turn(ws, "turn-1", () => {
      ws.write("settings.txt", "token=only-in-the-folder");
      ws.write(".gitignore", "settings.txt\n");
    });
    const shadow = join(CHECKPOINTS_DIR, ws.bot, createHash("sha256").update(realpathSync(ws.cwd)).digest("hex").slice(0, 16));
    const oid = execFileSync("git", ["hash-object", "settings.txt"], { cwd: ws.cwd, encoding: "utf8" }).trim();
    const stored = () => {
      try {
        execFileSync("git", ["--git-dir", join(shadow, ".git"), "cat-file", "-e", oid], { stdio: "ignore" });
        return true;
      } catch {
        return false;
      }
    };
    expect(stored()).toBe(false);

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.restored.sort()).toEqual([".gitignore", "settings.txt"]);
    expect(ws.read("settings.txt")).toBe("placeholder");
    expect(stored()).toBe(false);
    expect(existsSync(join(result!.copies!, "settings.txt"))).toBe(false);
  });

  it("keeps a newly ignored file a person changed after the turn", async () => {
    const ws = workspace({ ".gitignore": "", "settings.txt": "before" });
    await turn(ws, "turn-1", () => {
      ws.write("settings.txt", "after");
      ws.write(".gitignore", "settings.txt\n");
    });
    ws.write("settings.txt", "person");

    expect((await restoreTurnFiles(ws.bot, "thread-ada", "turn-1"))?.kept).toEqual(["settings.txt"]);
    expect(ws.read("settings.txt")).toBe("person");
  });

  it.each([
    ["moved", (ws: ReturnType<typeof workspace>) => renameSync(ws.at("notes/a.txt"), ws.at("b.txt"))],
    ["copied", (ws: ReturnType<typeof workspace>) => ws.write("b.txt", "note")],
  ])("keeps a %s file whose old place a person has since taken", async (_name, work) => {
    const ws = workspace({ "notes/a.txt": "note" });
    await turn(ws, "turn-1", () => {
      work(ws);
      rmSync(ws.at("notes"), { recursive: true });
    });
    ws.write("notes", "person");

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.kept.sort()).toEqual(["b.txt", "notes/a.txt"]);
    expect(ws.read("b.txt")).toBe("note");
  });

  it("undoes a move that put a file where its folder was", async () => {
    const ws = workspace({ "two/inner.txt": "inner" });
    await turn(ws, "turn-1", () => {
      renameSync(ws.at("two/inner.txt"), ws.at("moved"));
      rmSync(ws.at("two"), { recursive: true });
      renameSync(ws.at("moved"), ws.at("two"));
    });

    expect((await restoreTurnFiles(ws.bot, "thread-ada", "turn-1"))?.kept).toEqual([]);
    expect(ws.read("two/inner.txt")).toBe("inner");
  });

  it("rebuilds an index staged before the repository was byte exact", async () => {
    const ws = workspace({ ".gitattributes": "* text=auto\n", "crlf.txt": "one\r\n" });
    // old enough that git trusts its index entry instead of reading it again
    const past = new Date(Date.now() - 60_000);
    utimesSync(ws.at("crlf.txt"), past, past);
    await snapshot(ws.bot, ws.cwd, "first");
    const shadow = join(CHECKPOINTS_DIR, ws.bot, createHash("sha256").update(realpathSync(ws.cwd)).digest("hex").slice(0, 16));
    // As an earlier version left it: no attributes file, converted content staged.
    rmSync(join(shadow, ".git", "info", "attributes"));
    rmSync(join(shadow, ".git", "index"));
    execFileSync("git", ["add", "-A"], { cwd: ws.cwd, env: { ...process.env, GIT_DIR: join(shadow, ".git"), GIT_WORK_TREE: ws.cwd } });

    await turn(ws, "turn-1", () => ws.write("crlf.txt", "two\r\n"));
    await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(ws.read("crlf.txt")).toBe("one\r\n");
  });

  it("undoes the rename of a snapshotted file", async () => {
    const ws = workspace({ "old.txt": "content" });
    await turn(ws, "turn-1", () => renameSync(ws.at("old.txt"), ws.at("new.txt")));

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.restored.sort()).toEqual(["new.txt", "old.txt"]);
    expect(ws.read("old.txt")).toBe("content");
    expect(existsSync(ws.at("new.txt"))).toBe(false);
  });

  it("restores line endings byte for byte under text=auto", async () => {
    const ws = workspace({ ".gitattributes": "* text=auto\n", "crlf.txt": "one\r\ntwo\r\n", "lf.txt": "one\n" });
    await turn(ws, "turn-1", () => {
      ws.write("crlf.txt", "changed\r\n");
      ws.write("lf.txt", "one\ntwo\n");
    });
    // a person converts the line endings afterwards: that is an edit
    ws.write("lf.txt", "one\r\ntwo\r\n");

    const result = await restoreTurnFiles(ws.bot, "thread-ada", "turn-1");

    expect(result?.restored).toEqual(["crlf.txt"]);
    expect(result?.kept).toEqual(["lf.txt"]);
    expect(ws.read("crlf.txt")).toBe("one\r\ntwo\r\n");
    expect(ws.read("lf.txt")).toBe("one\r\ntwo\r\n");
  });

  it("does not remove the files of a nested repository whose .git the turn removed", async () => {
    const ws = workspace({ "nested/mine.txt": "mine" });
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
