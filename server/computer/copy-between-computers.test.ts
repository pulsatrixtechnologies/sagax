// #8508: a folder copied both ways between the person's two computers,
// hashes matching, and a corrupted copy refused. The fake computers below
// keep the desktop's own semantics (shared-computer-access.mjs): read_file
// returns sha256 and fails a folder read with the desktop's real error (no
// EISDIR), list_files fails a file path with ENOTDIR, write_file without a
// hash creates (EEXIST when the file is there), with a hash it overwrites
// only while the file still matches.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { copyBetweenComputers, type CopyComputerRequest } from "./copy-between-computers.ts";

const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const err = (code: string, message: string) => Object.assign(new Error(`${code}: ${message}`), { code });

/** Two in-memory computers, each a map of relative path to bytes. */
function fakeComputers(files: Record<string, Record<string, string>>) {
  const disks = new Map(Object.entries(files).map(([computer, folder]) => [
    computer, new Map(Object.entries(folder).map(([path, content]) => [path, Buffer.from(content)])),
  ]));
  const log: string[] = [];
  /** Corrupt the bytes one write carries, to test the hash check. */
  let corrupt: ((computer: string, path: string, content: string) => string) | null = null;
  const request: CopyComputerRequest = async operation => {
    const disk = disks.get(operation.computer_id);
    if (!disk) throw err("ENOENT", "no such computer");
    log.push(`${operation.action}:${operation.computer_id}:${operation.path ?? ""}`);
    if (operation.action === "read_file") {
      const data = disk.get(operation.path ?? "");
      if (!data) {
        // A folder where a file was asked for (the folder root included): the desktop opens it,
        // stat.isFile() is false and it fails with its own error, no EISDIR and no code.
        const isFolder = !operation.path || [...disk.keys()].some(key => key.startsWith(`${operation.path}/`));
        if (isFolder) throw new Error("Only regular, single-link files up to 256 KiB can be shared");
        throw err("ENOENT", `no such file: ${operation.path}`);
      }
      return { content: data.toString("base64"), encoding: "base64", bytes: data.length, sha256: sha(data) };
    }
    if (operation.action === "list_files") {
      // The desktop lists with readdir: a file path fails ENOTDIR, a missing
      // folder ENOENT; only a real folder lists.
      if (disk.has(operation.path ?? "")) throw err("ENOTDIR", "not a directory");
      if (operation.path && ![...disk.keys()].some(key => key.startsWith(`${operation.path}/`))) {
        throw err("ENOENT", `no such folder: ${operation.path}`);
      }
      const prefix = operation.path ? `${operation.path}/` : "";
      const entries = [...disk.keys()].filter(path => path.startsWith(prefix)).map(path => path.slice(prefix.length));
      const seen = new Map<string, { name: string; type: string }>();
      for (const rel of entries) {
        const head = rel.split("/")[0];
        seen.set(head, { name: head, type: rel.includes("/") ? "directory" : "file" });
      }
      return { entries: [...seen.values()], truncated: false };
    }
    // write_file
    let content = String(operation.content ?? "");
    if (corrupt) content = corrupt(operation.computer_id, operation.path ?? "", content);
    const data = Buffer.from(content, "base64");
    const existing = disk.get(operation.path ?? "");
    if (operation.expected_sha256) {
      if (!existing) throw err("ENOENT", `no such file: ${operation.path}`);
      if (sha(existing) !== operation.expected_sha256) throw new Error("File changed. Read it again before overwriting it.");
    } else if (existing) {
      throw err("EEXIST", `file already exists: ${operation.path}`);
    }
    disk.set(operation.path ?? "", data);
    return { written: true, bytes: data.length, sha256: sha(data) };
  };
  return { request, disk: (computer: string) => disks.get(computer)!, log, corruptWith: (fn: typeof corrupt) => { corrupt = fn; } };
}

const from = { computer_id: "desktop-a", folder_id: "f1", path: "" };
const to = { computer_id: "laptop-b", folder_id: "f2", path: "" };

describe("copy_between_computers", () => {
  it("copies a folder both ways and every hash matches", async () => {
    const a = fakeComputers({ "desktop-a": { "notes/todo.md": "todo", "notes/deep/idea.txt": "idea" }, "laptop-b": {} });
    const report = await copyBetweenComputers({ request: a.request, from: { ...from, path: "notes" }, to, active: () => true });
    expect(report.copied.map(file => file.path).sort()).toEqual(["deep/idea.txt", "todo.md"]);
    expect(a.disk("laptop-b").get("todo.md")?.toString()).toBe("todo");
    expect(a.disk("laptop-b").get("deep/idea.txt")?.toString()).toBe("idea");
    for (const file of report.copied) {
      expect(sha(a.disk("laptop-b").get(file.path)!)).toBe(file.sha256);
      expect(sha(a.disk("desktop-a").get(`notes/${file.path}`)!)).toBe(file.sha256);
    }
    // The other way, over the files that are now there.
    const report2 = await copyBetweenComputers({ request: a.request, from: { ...to, path: "" }, to: { ...from, path: "" }, active: () => true });
    expect(report2.copied.length).toBe(2);
    for (const file of report2.copied) expect(sha(a.disk("desktop-a").get(file.path)!)).toBe(file.sha256);
  });

  it("copies one file and overwrites a changed destination only under its hash", async () => {
    const a = fakeComputers({ "desktop-a": { "report.txt": "v2" }, "laptop-b": { "report.txt": "v1" } });
    const report = await copyBetweenComputers({
      request: a.request,
      from: { computer_id: "desktop-a", folder_id: "f1", path: "report.txt" },
      to: { computer_id: "laptop-b", folder_id: "f2", path: "report.txt" },
      active: () => true,
    });
    expect(a.disk("laptop-b").get("report.txt")?.toString()).toBe("v2");
    expect(report.copied[0]?.sha256).toBe(sha(Buffer.from("v2")));
  });

  it("refuses a source missing on the source computer", async () => {
    const a = fakeComputers({ "desktop-a": { "note.md": "hello" }, "laptop-b": {} });
    await expect(copyBetweenComputers({
      request: a.request, from: { ...from, path: "gone.txt" }, to, active: () => true,
    })).rejects.toThrow(/ENOENT/);
  });

  it("refuses a corrupted copy", async () => {
    const a = fakeComputers({ "desktop-a": { "note.md": "hello" }, "laptop-b": {} });
    a.corruptWith((_computer, _path, content) => {
      const data = Buffer.from(content, "base64");
      data[0] = (data[0] ?? 0) ^ 0xff;
      return data.toString("base64");
    });
    await expect(copyBetweenComputers({
      request: a.request,
      from: { computer_id: "desktop-a", folder_id: "f1", path: "note.md" },
      to: { computer_id: "laptop-b", folder_id: "f2", path: "note.md" },
      active: () => true,
    })).rejects.toThrow(/Hash mismatch/);
  });

  it("refuses a destination that changed while the copy ran", async () => {
    const a = fakeComputers({ "desktop-a": { "note.md": "new" }, "laptop-b": { "note.md": "old" } });
    // The destination moves between the create attempt and the overwrite's hash read.
    const real = a.request;
    let reads = 0;
    const racing: CopyComputerRequest = async operation => {
      const result = await real(operation);
      if (operation.action === "read_file" && operation.computer_id === "laptop-b" && ++reads === 1) {
        a.disk("laptop-b").set("note.md", Buffer.from("moved"));
      }
      return result;
    };
    await expect(copyBetweenComputers({ request: racing, from: { ...from, path: "note.md" }, to: { ...to, path: "note.md" }, active: () => true }))
      .rejects.toThrow(/File changed|Hash mismatch/);
  });
});