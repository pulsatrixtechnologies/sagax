import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { SECRET_FOLDER } from "../secret-vault.ts";
import { createCustomSecretVault } from "./custom-secrets.ts";

it("sweeps deleted conversation files once per batch and keeps other conversations' files", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "bot-secret-sweep-"));
  vi.useFakeTimers();
  try {
    const live = new Set(["one", "two", "three"]);
    let notify!: (change: { type: string }) => void;
    const vault = createCustomSecretVault({ dataDir, savedAt: () => Date.now(), threadExists: (id) => live.has(id),
      onChange: (listener) => { notify = listener; } });
    const sweep = vi.spyOn(vault, "sweep");
    const files = [...live].map((id) => {
      const dir = join(dataDir, "workspaces", "bot-" + id, SECRET_FOLDER, id);
      mkdirSync(dir, { recursive: true });
      const file = join(dir, "card");
      writeFileSync(file, "fixture");
      return file;
    });
    live.delete("one");
    notify({ type: "threads.deleted" });
    vi.advanceTimersByTime(500);
    live.delete("two");
    notify({ type: "threads.deleted" });
    vi.advanceTimersByTime(499);
    expect(files.map((file) => existsSync(file))).toEqual([true, true, true]);
    vi.advanceTimersByTime(1);
    expect(sweep).toHaveBeenCalledTimes(1);
    expect(files.map((file) => existsSync(file))).toEqual([false, false, true]);
    live.delete("three");
    notify({ type: "threads.deleted" });
    vi.advanceTimersByTime(1000);
    expect(sweep).toHaveBeenCalledTimes(2);
    expect(existsSync(files[2]!)).toBe(false);
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
