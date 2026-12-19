// #8508: a folder copied both ways between the person's two computers, its
// tree kept, hashes matching, and a corrupted copy refused. The fake computer
// below is not a second rule: it runs the desktop's own code
// (electron/shared-computer-access.mjs) over two temp folders and shapes its
// answers with the desktop's own sharedComputerError, so the copy is tested
// against exactly what a real computer answers ({ content: [{ text }] },
// refusals resolved as { isError: true }).
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeSharedOperation, sharedComputerError } from "../../electron/shared-computer-access.mjs";
import { copyBetweenComputers, type CopyComputerRequest } from "./copy-between-computers.ts";

const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const signal = { throwIfAborted: () => {} };
const noCua = async () => { throw new Error("no computer control here"); };

let dirA = "";
let dirB = "";

beforeAll(async () => {
  dirA = await realpath(await mkdtemp(path.join(tmpdir(), "copyfix-a-")));
  dirB = await realpath(await mkdtemp(path.join(tmpdir(), "copyfix-b-")));
});
afterAll(async () => {
  await rm(dirA, { recursive: true, force: true });
  await rm(dirB, { recursive: true, force: true });
});

const fromA = { computer_id: "desktop-a", folder_id: "fa", path: "" };
const toB = { computer_id: "laptop-b", folder_id: "fb", path: "" };

/** The computer as the server sees it: every operation runs on the desktop's
 * own code, and a failure comes back the way computer-sharing.mjs sends it
 * (sharedComputerError), resolved, never thrown with a code. */
function desktop(): CopyComputerRequest {
  return async operation => {
    const granted = operation.computer_id === "desktop-a"
      ? { enabled: true, folders: [{ id: "fa", path: dirA, write: true }], protectedPaths: [] }
      : operation.computer_id === "laptop-b"
        ? { enabled: true, folders: [{ id: "fb", path: dirB, write: true }], protectedPaths: [] }
        : { enabled: true, folders: [], protectedPaths: [] };
    try {
      return await executeSharedOperation(granted, operation, signal, noCua);
    } catch (error) {
      return sharedComputerError(error as Error);
    }
  };
}

describe("copy_between_computers, against the desktop's own answers", () => {
  it("copies a folder with its tree, dot files included, both ways, hashes matching", async () => {
    await mkdir(path.join(dirA, "notes", "deep"), { recursive: true });
    await mkdir(path.join(dirA, "notes", ".hidden"), { recursive: true });
    await writeFile(path.join(dirA, "notes", "todo.md"), "todo");
    await writeFile(path.join(dirA, "notes", "deep", "idea.txt"), "idea");
    await writeFile(path.join(dirA, "notes", ".hidden", "cfg"), "cfg");
    const report = await copyBetweenComputers({
      request: desktop(), from: { ...fromA, path: "notes" }, to: { ...toB, path: "notes" }, active: () => true,
    });
    expect(report.copied.map(file => file.path).sort()).toEqual(["notes/.hidden/cfg", "notes/deep/idea.txt", "notes/todo.md"]);
    expect(await readFile(path.join(dirB, "notes", "todo.md"), "utf8")).toBe("todo");
    expect(await readFile(path.join(dirB, "notes", "deep", "idea.txt"), "utf8")).toBe("idea");
    expect(await readFile(path.join(dirB, "notes", ".hidden", "cfg"), "utf8")).toBe("cfg");
    for (const file of report.copied) {
      expect(sha(await readFile(path.join(dirB, file.path)))).toBe(file.sha256);
      expect(sha(await readFile(path.join(dirA, file.path)))).toBe(file.sha256);
    }
    // The other way, over the files that are now there.
    const report2 = await copyBetweenComputers({
      request: desktop(), from: { ...toB, path: "notes" }, to: { ...fromA, path: "notes" }, active: () => true,
    });
    expect(report2.copied.length).toBe(3);
    for (const file of report2.copied) {
      expect(sha(await readFile(path.join(dirA, file.path)))).toBe(file.sha256);
    }
  });

  it("honours the requested destination path", async () => {
    await writeFile(path.join(dirA, "report.txt"), "v2");
    const report = await copyBetweenComputers({
      request: desktop(), from: { ...fromA, path: "report.txt" }, to: { ...toB, path: "archive/report-copy.txt" }, active: () => true,
    });
    expect(await readFile(path.join(dirB, "archive", "report-copy.txt"), "utf8")).toBe("v2");
    await expect(rm(path.join(dirB, "report.txt"))).rejects.toThrow();
    expect(report.copied[0]?.path).toBe("archive/report-copy.txt");
  });

  it("refuses a destination folder lent read-only, with the computer's clear error", async () => {
    await writeFile(path.join(dirA, "note.md"), "hello");
    const readOnly: CopyComputerRequest = async operation =>
      operation.action === "write_file"
        ? sharedComputerError(new Error("This folder is read-only"))
        : desktop()(operation);
    await expect(copyBetweenComputers({
      request: readOnly, from: { ...fromA, path: "note.md" }, to: { ...toB, path: "note.md" }, active: () => true,
    })).rejects.toThrow(/read-only/);
  });

  it("refuses a folder id the computer never lent", async () => {
    await writeFile(path.join(dirA, "note.md"), "hello");
    await expect(copyBetweenComputers({
      request: desktop(), from: { ...fromA, path: "note.md" }, to: { ...toB, folder_id: "forged", path: "note.md" }, active: () => true,
    })).rejects.toThrow(/has not been shared/);
  });

  it("refuses a source missing on the source computer, naming it", async () => {
    await expect(copyBetweenComputers({
      request: desktop(), from: { ...fromA, path: "gone.txt" }, to: toB, active: () => true,
    })).rejects.toThrow(/gone\.txt/);
  });

  it("refuses a corrupted copy", async () => {
    await writeFile(path.join(dirA, "note.md"), "hello");
    const corrupt: CopyComputerRequest = async operation => {
      if (operation.action === "write_file" && typeof operation.content === "string") {
        const data = Buffer.from(operation.content, "base64");
        data[0] = (data[0] ?? 0) ^ 0xff;
        return desktop()({ ...operation, content: data.toString("base64") });
      }
      return desktop()(operation);
    };
    await expect(copyBetweenComputers({
      request: corrupt, from: { ...fromA, path: "note.md" }, to: { ...toB, path: "note.md" }, active: () => true,
    })).rejects.toThrow(/Hash mismatch/);
  });

  it("refuses a destination that changed while the copy ran", async () => {
    await writeFile(path.join(dirA, "note.md"), "new");
    await writeFile(path.join(dirB, "note.md"), "old");
    const racing: CopyComputerRequest = async operation => {
      const result = await desktop()(operation);
      if (operation.action === "read_file" && operation.computer_id === "laptop-b") {
        await writeFile(path.join(dirB, "note.md"), "moved");
      }
      return result;
    };
    await expect(copyBetweenComputers({
      request: racing, from: { ...fromA, path: "note.md" }, to: { ...toB, path: "note.md" }, active: () => true,
    })).rejects.toThrow(/File changed|Hash mismatch/);
  });

  it("reports progress per file and stops cleanly when the turn ends", async () => {
    await mkdir(path.join(dirA, "pair"), { recursive: true });
    await writeFile(path.join(dirA, "pair", "one.txt"), "1");
    await writeFile(path.join(dirA, "pair", "two.txt"), "2");
    const seen: string[] = [];
    let checks = 0;
    await expect(copyBetweenComputers({
      request: desktop(),
      from: { ...fromA, path: "pair" },
      to: { ...toB, path: "pair" },
      active: () => ++checks <= 2,
      onProgress: (file, index) => { seen.push(`${index}:${file.path}`); },
    })).rejects.toThrow(/turn ended/);
    expect(seen).toHaveLength(1);
    const landed = String(seen[0]).split(":")[1];
    const left = path.basename(landed) === "one.txt" ? "two.txt" : "one.txt";
    expect(await readFile(path.join(dirB, landed), "utf8")).toBeTruthy();
    await expect(rm(path.join(dirB, "pair", left))).rejects.toThrow();
  });
});