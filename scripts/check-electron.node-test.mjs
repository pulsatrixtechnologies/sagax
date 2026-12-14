import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("the syntax gate checks nested modules and skips vendor code", (t) => {
  const root = mkdtempSync(join(tmpdir(), "syntax-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ["scripts", "node_modules/electron", "electron/lib/sub", "electron/vendor"]) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  const script = join(root, "scripts/check-electron.mjs");
  cpSync(new URL("./check-electron.mjs", import.meta.url), script);
  writeFileSync(join(root, "node_modules/electron/index.js"), "module.exports = process.execPath");
  writeFileSync(join(root, "electron/start.mjs"), "");
  writeFileSync(join(root, "electron/lib/sub/tool.cjs"), "");
  writeFileSync(join(root, "electron/vendor/ignored.mjs"), "invalid syntax");
  assert.match(execFileSync(process.execPath, [script], { encoding: "utf8" }), /checked 2 Electron modules/);
});
