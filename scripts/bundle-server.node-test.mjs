import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

test("the packaged server splits lazy imports beside the entry and keeps remote helpers standalone", () => {
  const root = new URL("../", import.meta.url);
  execFileSync(process.execPath, ["scripts/bundle-server.mjs"], { cwd: root, stdio: "pipe" });
  const out = new URL("dist-server/", root);
  const chunks = readdirSync(out).filter(name => /^chunk-.*\.js$/.test(name));
  assert.ok(chunks.length > 0, "expected shared server chunks");
  const source = name => readFileSync(new URL(name, out), "utf8");
  assert.match(source("index.js"), /import\("\.\/[^"]+\.js"\)/);
  for (const name of ["drivers/agents-proxy.js", "container-mcp.js", "server-launcher.js"]) {
    assert.doesNotMatch(source(name), /(?:from\s*|import\()["']\.\.?\/chunk-/);
  }
});
