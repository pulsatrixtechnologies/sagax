import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("CallHeaderLock (M-20261204-024)", () => {
  it("is drawn in thread mode only, never in the single unified chat", () => {
    const source = readFileSync(new URL("./CallHeaderLock.tsx", import.meta.url), "utf8");
    expect(source).toContain("useShowThreads()");
    expect(source).toContain("if (!onCall || !showThreads) return null;");
  });
});
