import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { routineShares } from "./routine-shares.ts";

it("persists each invitation only for the same owner and routine", () => {
  const dir = mkdtempSync(join(tmpdir(), "routine-sharing-"));
  try {
    routineShares(dir).change("morning", "fern", "river", true);
    const saved = routineShares(dir);
    expect(saved.list("morning", "fern")).toEqual(["river"]);
    expect(saved.list("evening", "fern")).toEqual([]);
    expect(saved.list("morning", "oak")).toEqual([]);
    saved.change("morning", "fern", "river", false);
    expect(routineShares(dir).list("morning", "fern")).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
