// #3635: a plugin tree copied without holding the loop must stop being written
// before its caller is told it failed. The caller removes that tree or puts it
// in place of an installed copy as soon as it answers, and on Windows a copy
// still in flight there is a file it will not let go of: the removal fails and
// a half written copy is left beside the installed plugin.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { copyTreeAsync, removeCopiedTree } from "./plugin-tree-copy.ts";

// every removal asked of node:fs, to see the retries it was given
const removals = vi.hoisted(() => vi.fn());
vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  return {
    ...real,
    rmSync: ((...args: Parameters<typeof real.rmSync>) => {
      removals(...args);
      return real.rmSync(...args);
    }) as typeof real.rmSync,
  };
});

// How many copies were started and how many landed their write, and which file
// takes its time before writing (the seam holds the write open, as a real copy
// on a busy disk does).
const copies = vi.hoisted(() => ({ started: 0, landed: 0, slow: "" }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...real,
    copyFile: (async (from: string, to: string, mode?: number) => {
      copies.started += 1;
      if (from.endsWith(copies.slow)) await new Promise((resolve) => setTimeout(resolve, 25));
      await real.copyFile(from, to, mode);
      copies.landed += 1;
      if (from.endsWith("bad.md")) throw Object.assign(new Error("EIO: the copy failed midway"), { code: "EIO" });
    }) as typeof real.copyFile,
  };
});

const roots: string[] = [];
afterEach(() => {
  copies.started = 0;
  copies.landed = 0;
  copies.slow = "";
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tree(dir: string): string[] {
  const found: string[] = [];
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop()!;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) stack.push(path);
      else found.push(path.slice(dir.length + 1));
    }
  }
  return found.sort();
}

describe("a plugin tree copied without holding the loop", () => {
  it("finishes every copy it started before it reports a failed one", async () => {
    const root = mkdtempSync(join(tmpdir(), "sagax-tree-copy-"));
    roots.push(root);
    const from = join(root, "src");
    const to = join(root, "dst");
    mkdirSync(join(from, "skills"), { recursive: true });
    writeFileSync(join(from, "bad.md"), "bad");
    writeFileSync(join(from, "slow.md"), "slow");
    writeFileSync(join(from, "skills", "late.md"), "late");
    copies.slow = "slow.md";

    await expect(copyTreeAsync(from, to, () => true)).rejects.toThrow("the copy failed midway");

    // nothing of this tree is still being written now that the caller knows
    expect(copies.landed).toBe(copies.started);
    expect(existsSync(join(to, "slow.md"))).toBe(true);
    const asReported = tree(to);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(tree(to)).toEqual(asReported);
  });

  it("removes a copied tree with the retries Windows needs", () => {
    const root = mkdtempSync(join(tmpdir(), "sagax-tree-remove-"));
    roots.push(root);
    const copied = join(root, "dst");
    mkdirSync(join(copied, "skills"), { recursive: true });
    writeFileSync(join(copied, "skills", "late.md"), "late");

    removeCopiedTree(copied);

    expect(existsSync(copied)).toBe(false);
    expect(removals).toHaveBeenCalledWith(copied, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
});
