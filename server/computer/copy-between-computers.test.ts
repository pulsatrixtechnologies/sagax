// #8508: a folder copied both ways between the person's two computers, its
// tree kept, hashes matching, and a corrupted copy refused. The fake computer
// below is not a second rule: it runs the desktop's own code
// (electron/shared-computer-access.mjs) over two temp folders and shapes its
// answers with the desktop's own sharedComputerError, so the copy is tested
// against exactly what a real computer answers ({ content: [{ text }] },
// refusals resolved as { isError: true }).
import { createHash } from "node:crypto";
import { lstat, mkdtemp, mkdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { personalSecretPaths } from "../../electron/personal-secret-paths.mjs";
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
    const stopped = copyBetweenComputers({
      request: desktop(),
      from: { ...fromA, path: "pair" },
      to: { ...toB, path: "pair" },
      active: () => ++checks <= 2,
      onProgress: (file, index) => { seen.push(`${index}:${file.path}`); },
    });
    await expect(stopped).rejects.toThrow(/turn ended/);
    await expect(stopped).rejects.toMatchObject({ copied: [expect.objectContaining({ path: expect.stringMatching(/pair\//) })] });
    expect(seen).toHaveLength(1);
    const landed = String(seen[0]).split(":")[1];
    const left = path.basename(landed) === "one.txt" ? "two.txt" : "one.txt";
    expect(await readFile(path.join(dirB, landed), "utf8")).toBeTruthy();
    await expect(rm(path.join(dirB, "pair", left))).rejects.toThrow();
  });

  it("keeps what already landed when a later file is refused, and when the turn ends", async () => {
    await mkdir(path.join(dirA, "batch"), { recursive: true });
    await writeFile(path.join(dirA, "batch", "one.txt"), "1");
    await writeFile(path.join(dirA, "batch", "two.txt"), "2");
    let writes = 0;
    const request: CopyComputerRequest = async operation => {
      if (operation.action === "write_file" && ++writes === 2) {
        return sharedComputerError(new Error("Files are limited to 256 KiB per operation"));
      }
      return desktop()(operation);
    };
    const refused = copyBetweenComputers({
      request, from: { ...fromA, path: "batch" }, to: { ...toB, path: "batch" }, active: () => true,
    });
    await expect(refused).rejects.toThrow(/256 KiB/);
    await expect(refused).rejects.toMatchObject({
      copied: [expect.objectContaining({ path: expect.stringMatching(/batch\/(one|two)\.txt$/) })],
      pending: expect.any(Array),
    });
  });

  it("says when an existing destination file was replaced", async () => {
    await writeFile(path.join(dirA, "replace-me.txt"), "new");
    await writeFile(path.join(dirB, "replace-me.txt"), "old");
    const report = await copyBetweenComputers({
      request: desktop(), from: { ...fromA, path: "replace-me.txt" }, to: { ...toB, path: "replace-me.txt" }, active: () => true,
    });
    expect(report.copied[0]).toMatchObject({ path: "replace-me.txt", replaced: true });
    expect(await readFile(path.join(dirB, "replace-me.txt"), "utf8")).toBe("new");
  });

  it("refuses an empty folder by name, and names an empty folder left beside copied files", async () => {
    await mkdir(path.join(dirA, "empty-box"), { recursive: true });
    await expect(copyBetweenComputers({
      request: desktop(), from: { ...fromA, path: "empty-box" }, to: { ...toB, path: "empty-box" }, active: () => true,
    })).rejects.toMatchObject({ message: expect.stringMatching(/Nothing to copy in empty-box/), copied: [], skipped: [] });

    await mkdir(path.join(dirA, "only-link"), { recursive: true });
    await symlink(path.join(dirA, "empty-box"), path.join(dirA, "only-link", "gone"));
    await expect(copyBetweenComputers({
      request: desktop(), from: { ...fromA, path: "only-link" }, to: { ...toB, path: "only-link" }, active: () => true,
    })).rejects.toMatchObject({
      message: expect.stringMatching(/Nothing to copy in only-link/),
      copied: [],
      skipped: [expect.objectContaining({ path: "gone", reason: expect.stringMatching(/link/) })],
    });

    await mkdir(path.join(dirA, "with-blank", "blank"), { recursive: true });
    await writeFile(path.join(dirA, "with-blank", "keep.txt"), "keep");
    const report = await copyBetweenComputers({
      request: desktop(), from: { ...fromA, path: "with-blank" }, to: { ...toB, path: "with-blank" }, active: () => true,
    });
    expect(report.copied.map(file => file.path)).toEqual(["with-blank/keep.txt"]);
    expect(report.empty).toEqual(["with-blank/blank"]);
  });

  it("refuses a copy into an absent protected folder, and a parent that is a link, and creates nothing", async () => {
    const homeA = await realpath(await mkdtemp(path.join(tmpdir(), "copyfix-src-")));
    const homeB = await realpath(await mkdtemp(path.join(tmpdir(), "copyfix-dst-")));
    const outside = await realpath(await mkdtemp(path.join(tmpdir(), "copyfix-out-")));
    const request: CopyComputerRequest = async operation => {
      const granted = operation.computer_id === "desktop-a"
        ? { enabled: true, folders: [{ id: "fa", path: homeA, write: true }], protectedPaths: personalSecretPaths(homeA) }
        : { enabled: true, folders: [{ id: "fb", path: homeB, write: true }], protectedPaths: personalSecretPaths(homeB) };
      try {
        return await executeSharedOperation(granted, operation, signal, noCua);
      } catch (error) {
        return sharedComputerError(error as Error);
      }
    };
    try {
      await writeFile(path.join(homeA, "note.txt"), "hello");
      await symlink(outside, path.join(homeB, "jump"));
      const sensitive = [".ssh/authorized_keys", "Library/LaunchAgents/run.plist", ".config/autostart/x.desktop"];
      for (const dest of sensitive) {
        await expect(copyBetweenComputers({
          request, from: { ...fromA, path: "note.txt" }, to: { ...toB, path: dest }, active: () => true,
        })).rejects.toThrow(/cannot be accessed|ENOENT|no such file|Symbolic links/i);
        await expect(stat(path.join(homeB, dest))).rejects.toThrow();
        await expect(stat(path.dirname(path.join(homeB, dest)))).rejects.toThrow();
      }
      await expect(copyBetweenComputers({
        request, from: { ...fromA, path: "note.txt" }, to: { ...toB, path: "jump/planted.txt" }, active: () => true,
      })).rejects.toThrow(/Symbolic links/);
      await expect(stat(path.join(outside, "planted.txt"))).rejects.toThrow();
    } finally {
      await rm(homeA, { recursive: true, force: true });
      await rm(homeB, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("refuses a path that leaves the folder, and does not follow a link swapped onto the destination", async () => {
    const homeA = await realpath(await mkdtemp(path.join(tmpdir(), "copyfix-link-")));
    const homeB = await realpath(await mkdtemp(path.join(tmpdir(), "copyfix-link-")));
    const outside = await realpath(await mkdtemp(path.join(tmpdir(), "copyfix-link-")));
    const request: CopyComputerRequest = async operation => {
      const root = operation.computer_id === "desktop-a" ? homeA : homeB;
      const id = operation.computer_id === "desktop-a" ? "fa" : "fb";
      try {
        return await executeSharedOperation({ enabled: true, folders: [{ id, path: root, write: true }], protectedPaths: [] }, operation, signal, noCua);
      } catch (error) {
        return sharedComputerError(error as Error);
      }
    };
    try {
      await mkdir(path.join(homeA, "box"), { recursive: true });
      await writeFile(path.join(homeA, "box", "keep.txt"), "keep");
      await writeFile(path.join(outside, "secret.txt"), "secret-bytes");
      await symlink(path.join(outside, "secret.txt"), path.join(homeA, "box", "linked.txt"));
      const report = await copyBetweenComputers({
        request, from: { ...fromA, path: "box" }, to: { ...toB, path: "box" }, active: () => true,
      });
      expect(report.copied.map(file => file.path)).toEqual(["box/keep.txt"]);
      expect(report.skipped).toEqual([expect.objectContaining({ path: "linked.txt", reason: expect.stringMatching(/link/) })]);
      await expect(readFile(path.join(homeB, "box", "linked.txt"), "utf8")).rejects.toThrow();
      expect(await readFile(path.join(outside, "secret.txt"), "utf8")).toBe("secret-bytes");

      await writeFile(path.join(homeA, "swap-me.txt"), "inside");
      await mkdir(path.join(homeB, "hold"));
      let swapped = false;
      const swapping: CopyComputerRequest = async operation => {
        if (!swapped && operation.action === "write_file" && operation.path === "hold/swap-me.txt") {
          swapped = true;
          await rm(path.join(homeB, "hold"), { recursive: true });
          await symlink(outside, path.join(homeB, "hold"));
        }
        return request(operation);
      };
      await expect(copyBetweenComputers({
        request: swapping, from: { ...fromA, path: "swap-me.txt" }, to: { ...toB, path: "hold/swap-me.txt" }, active: () => true,
      })).rejects.toThrow(/Symbolic links/);
      expect((await lstat(path.join(homeB, "hold"))).isSymbolicLink()).toBe(true);
      await expect(stat(path.join(outside, "swap-me.txt"))).rejects.toThrow();

      await expect(copyBetweenComputers({
        request, from: { ...fromA, path: "../secret.txt" }, to: { ...toB, path: "secret.txt" }, active: () => true,
      })).rejects.toThrow(/relative path|refused/i);
      await expect(copyBetweenComputers({
        request, from: { ...fromA, path: path.join(outside, "secret.txt") }, to: { ...toB, path: "secret.txt" }, active: () => true,
      })).rejects.toThrow(/relative path|refused/i);
      await expect(copyBetweenComputers({
        request, from: { ...fromA, path: "bad\u0000name" }, to: { ...toB, path: "bad.txt" }, active: () => true,
      })).rejects.toThrow(/relative path|refused/i);
      // A backslash is a separator on Windows, so a name that carries one
      // only exists on the platforms where it is an ordinary character.
      if (process.platform !== "win32") {
        await writeFile(path.join(homeA, "has\\slash.txt"), "no");
        await expect(copyBetweenComputers({
          request, from: { ...fromA, path: "has\\slash.txt" }, to: { ...toB, path: "has\\slash.txt" }, active: () => true,
        })).rejects.toThrow(/has\\slash\.txt|relative path/);
      }
    } finally {
      await rm(homeA, { recursive: true, force: true });
      await rm(homeB, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  // On Windows "has:colon.txt" is an NTFS alternate data stream on "has", so
  // the refused-name scenario the test builds only exists off Windows.
  it.skipIf(process.platform === "win32")("stops when a source name is one the destination refuses, and names that file", async () => {
    await mkdir(path.join(dirA, "odd-names"), { recursive: true });
    await writeFile(path.join(dirA, "odd-names", "ok.txt"), "ok");
    await writeFile(path.join(dirA, "odd-names", "has:colon.txt"), "no");
    await expect(copyBetweenComputers({
      request: desktop(), from: { ...fromA, path: "odd-names" }, to: { ...toB, path: "odd-names" }, active: () => true,
    })).rejects.toThrow(/has:colon\.txt/);
  });

  it("refuses a file past the computer's own read cap, by name, and a folder the computer truncates", async () => {
    await writeFile(path.join(dirA, "too-big.bin"), Buffer.alloc(256 * 1024 + 1));
    await expect(copyBetweenComputers({
      request: desktop(), from: { ...fromA, path: "too-big.bin" }, to: { ...toB, path: "too-big.bin" }, active: () => true,
    })).rejects.toThrow(/too-big\.bin/);
    await mkdir(path.join(dirA, "too-many"), { recursive: true });
    for (let index = 0; index < 201; index += 1) {
      await writeFile(path.join(dirA, "too-many", `f${index}.txt`), "x");
    }
    await expect(copyBetweenComputers({
      request: desktop(), from: { ...fromA, path: "too-many" }, to: { ...toB, path: "too-many" }, active: () => true,
    })).rejects.toThrow(/200/);
  });

  it("skips a protected source entry and does not read it", async () => {
    const homeA = await realpath(await mkdtemp(path.join(tmpdir(), "copyfix-prot-")));
    const homeB = await realpath(await mkdtemp(path.join(tmpdir(), "copyfix-prot-")));
    try {
      await mkdir(path.join(homeA, ".ssh"), { recursive: true });
      await writeFile(path.join(homeA, ".ssh", "id_ed25519"), "PRIVATE");
      await writeFile(path.join(homeA, "note.txt"), "ordinary");
      const request: CopyComputerRequest = async operation => {
        const granted = operation.computer_id === "desktop-a"
          ? { enabled: true, folders: [{ id: "fa", path: homeA, write: true }], protectedPaths: personalSecretPaths(homeA) }
          : { enabled: true, folders: [{ id: "fb", path: homeB, write: true }], protectedPaths: [] };
        try {
          return await executeSharedOperation(granted, operation, signal, noCua);
        } catch (error) {
          return sharedComputerError(error as Error);
        }
      };
      const report = await copyBetweenComputers({
        request, from: { ...fromA, path: "" }, to: { ...toB, path: "" }, active: () => true,
      });
      expect(report.copied.map(file => file.path)).toEqual(["note.txt"]);
      expect(report.skipped).toEqual([expect.objectContaining({ path: ".ssh", reason: expect.stringMatching(/protected/) })]);
      await expect(readFile(path.join(homeB, ".ssh", "id_ed25519"), "utf8")).rejects.toThrow();
    } finally {
      await rm(homeA, { recursive: true, force: true });
      await rm(homeB, { recursive: true, force: true });
    }
  });
});