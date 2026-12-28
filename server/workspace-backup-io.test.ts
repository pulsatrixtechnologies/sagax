import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createWorkspaceBackupSnapshot, stageWorkspaceBackup } from "./workspace-backup.ts";

const SAVE_TEMP = "note.txt.4242.05a7b3e0-1234-4abc-8def-0123456789ab.tmp";

const io = vi.hoisted(() => ({ shortReads: false, listedGone: false }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return {
    ...fs,
    readSync(...args: unknown[]) {
      const buffer = args[1];
      if (io.shortReads && Buffer.isBuffer(buffer) && [44, 16].includes(buffer.length) && typeof args[3] === "number") {
        args[3] = Math.min(args[3], 3);
      }
      return Reflect.apply(fs.readSync, fs, args);
    },
    // A name from the folder listing that is already gone when the backup looks at it.
    readdirSync(...args: unknown[]) {
      const names = Reflect.apply(fs.readdirSync, fs, args);
      return io.listedGone && args.length === 1 && String(args[0]).endsWith("/source")
        ? [...names, "vanished.txt"] : names;
    },
  };
});

const homes: string[] = [];
afterEach(() => {
  io.shortReads = false;
  io.listedGone = false;
  vi.restoreAllMocks();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

async function roundTrip() {
  const home = mkdtempSync(join(tmpdir(), "sagax-backup-io-"));
  homes.push(home);
  const source = join(home, "source"), destination = join(home, "destination");
  mkdirSync(source);
  mkdirSync(destination);
  writeFileSync(join(source, "note.txt"), "Workspace notes survive the complete backup.");
  const password = "backup-io-fixture-password";
  const saved = await createWorkspaceBackupSnapshot(source, { password });
  const staged = await stageWorkspaceBackup(destination, saved.path, { password });
  const data = join(destination, ".backups", staged.id, "staged", "data");
  expect(readFileSync(join(data, "note.txt"), "utf8")).toBe("Workspace notes survive the complete backup.");
}

it("imports a complete encrypted backup when metadata reads return short chunks", async () => {
  io.shortReads = true;
  await roundTrip();
});

it("leaves a save's temporary file out and still finishes when a listed file is already gone", async () => {
  io.listedGone = true;
  const home = mkdtempSync(join(tmpdir(), "sagax-backup-io-"));
  homes.push(home);
  const source = join(home, "source"), destination = join(home, "destination");
  mkdirSync(source);
  mkdirSync(destination);
  writeFileSync(join(source, "note.txt"), "Workspace notes survive the complete backup.");
  writeFileSync(join(source, "notes.tmp"), "A file that only ends in .tmp stays.");
  writeFileSync(join(source, SAVE_TEMP), "A save that has not taken its real name yet.");
  const password = "backup-io-fixture-password";
  const saved = await createWorkspaceBackupSnapshot(source, { password });
  const staged = await stageWorkspaceBackup(destination, saved.path, { password });
  const data = join(destination, ".backups", staged.id, "staged", "data");
  expect(readFileSync(join(data, "note.txt"), "utf8")).toBe("Workspace notes survive the complete backup.");
  expect(readFileSync(join(data, "notes.tmp"), "utf8")).toBe("A file that only ends in .tmp stays.");
  expect(existsSync(join(data, SAVE_TEMP))).toBe(false);
  expect(existsSync(join(data, "vanished.txt"))).toBe(false);
});

it("writes the complete authentication tag before reporting a successful export", async () => {
  // writeFileSync retries through the native fs object, outside the module mock.
  const write = fs.writeSync;
  const offsets: number[] = [];
  vi.spyOn(fs, "writeSync").mockImplementation((...args: unknown[]) => {
    const buffer = args[1];
    if (Buffer.isBuffer(buffer) && buffer.length === 16) {
      const offset = typeof args[2] === "number" ? args[2] : 0;
      offsets.push(offset);
      return write(args[0] as number, buffer, offset, Math.min(3, buffer.length - offset));
    }
    return Reflect.apply(write, fs, args);
  });
  await roundTrip();
  expect(offsets).toEqual([0, 3, 6, 9, 12, 15]);
});
