import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("AX doubles reject protected ancestors before either text attribute is read", {
  skip: process.platform !== "darwin",
}, () => {
  const directory = mkdtempSync(join(tmpdir(), "quick-bar-ax-"));
  try {
    const program = join(directory, "test");
    execFileSync("clang", [
      "-fobjc-arc", "-undefined", "dynamic_lookup",
      "-I", resolve(dirname(process.execPath), "../include/node"),
      "-framework", "AppKit", "-framework", "ApplicationServices",
      fileURLToPath(new URL("../scripts/testing/quick-bar-ax.test.m", import.meta.url)),
      "-o", program,
    ]);
    assert.equal(execFileSync(program).length, 0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
