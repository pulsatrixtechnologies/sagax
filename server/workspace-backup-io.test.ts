import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { createWorkspaceBackupSnapshot, omittedFromWorkspaceBackup, stageWorkspaceBackup } from "./workspace-backup.ts";

/** A save's own temp file (`<file>.<pid>.<uuid>.tmp` in atomic.ts), absent from disk. */
const VANISHED_SAVE_TEMP = "registry-history.json.4242.05a7b3e0-1234-4abc-8def-0123456789ab.tmp";
const PRESENT_SAVE_TEMP = "MEMORY.md.4242.05a7b3e0-1234-4abc-8def-0123456789ab.tmp";

const io = vi.hoisted(() => ({ shortReads: false, saving: false }));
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
    // The temp file of a save that takes its real name right after the folder was listed.
    readdirSync(...args: unknown[]) {
      const names = Reflect.apply(fs.readdirSync, fs, args);
      const dir = String(args[0]);
      return io.saving && args.length === 1 && Array.isArray(names) && (dir.endsWith("/source") || dir.endsWith("\\source"))
        ? [...names, VANISHED_SAVE_TEMP] : names;
    },
  };
});

const homes: string[] = [];
afterEach(() => {
  io.shortReads = false;
  io.saving = false;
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

it("finishes an export when a save's temporary file disappears after the folder is listed", async () => {
  io.saving = true;
  const home = mkdtempSync(join(tmpdir(), "sagax-backup-io-"));
  homes.push(home);
  const source = join(home, "source"), destination = join(home, "destination");
  mkdirSync(source);
  mkdirSync(join(source, "pages"));
  mkdirSync(destination);
  writeFileSync(join(source, "note.txt"), "Workspace notes survive the complete backup.");
  writeFileSync(join(source, "notes.tmp"), "a draft the person named");
  writeFileSync(join(source, "pages", "render.4242.tmp"), "not a save's temporary file");
  writeFileSync(join(source, "pages", PRESENT_SAVE_TEMP), "half a save");
  const password = "backup-io-fixture-password";
  const saved = await createWorkspaceBackupSnapshot(source, { password });
  const staged = await stageWorkspaceBackup(destination, saved.path, { password });
  const data = join(destination, ".backups", staged.id, "staged", "data");
  expect(readFileSync(join(data, "note.txt"), "utf8")).toBe("Workspace notes survive the complete backup.");
  expect(readFileSync(join(data, "notes.tmp"), "utf8")).toBe("a draft the person named");
  expect(readFileSync(join(data, "pages", "render.4242.tmp"), "utf8")).toBe("not a save's temporary file");
  expect(existsSync(join(data, VANISHED_SAVE_TEMP))).toBe(false);
  expect(existsSync(join(data, "pages", PRESENT_SAVE_TEMP))).toBe(false);
  expect(omittedFromWorkspaceBackup(VANISHED_SAVE_TEMP)).toBe(true);
  expect(omittedFromWorkspaceBackup(`pages/${PRESENT_SAVE_TEMP}`)).toBe(true);
  expect(omittedFromWorkspaceBackup("notes.tmp")).toBe(false);
  expect(omittedFromWorkspaceBackup("pages/render.4242.tmp")).toBe(false);
  expect(omittedFromWorkspaceBackup("pages/05a7b3e0-1234-4abc-8def-0123456789ab.tmp")).toBe(false);
});
