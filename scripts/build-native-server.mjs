// Build on the target using a standalone Node distribution and locked dependencies.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stageDuckdb } from "./prepare-duckdb.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const { arch, platform, execPath } = process;
const target = platform + "-" + arch;
assert(["darwin-arm64", "linux-x64", "linux-arm64", "win32-x64"].includes(target));
assert.equal(process.versions.node.split(".")[0], "24");
if (platform === "darwin") {
  const libraries = execFileSync("otool", ["-L", execPath], { encoding: "utf8" });
  assert(libraries.trim().split("\n").slice(1).every(line => /^\s+\/(usr\/lib|System\/Library)\//.test(line)),
    "Use a standalone Node runtime");
}
const app = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const version = app.forkVersion;
assert.match(version, /^\d+\.\d+\.\d+(-[\w.-]+)?$/);
const output = resolve(process.argv[2] ?? "release/native");
mkdirSync(output, { recursive: true });
const stage = mkdtempSync(join(output, ".stage-"));
try {
  const [slot] = await stageDuckdb({
    root, stage, targets: [{ platform, arch }],
    pack: name => { throw new Error("Missing locked native package " + name); },
  });
  const binary = platform === "win32" ? "node.exe" : "node";
  cpSync(execPath, join(slot, binary));
  const runtime = platform === "win32" ? dirname(execPath) : dirname(dirname(execPath));
  cpSync(join(runtime, "LICENSE"), join(slot, "NODE-LICENSE"));
  for (const item of ["dist-server", "dist", "skills", "engines.lock.json", "LICENSE", "LICENSES",
    "NOTICE", "LICENSING.md", "ADDITIONAL-PERMISSION.md", "TRADEMARKS.md"]) {
    cpSync(join(root, item), join(slot, item), { recursive: true });
  }
  assert.equal(JSON.parse(readFileSync(join(slot, "dist-server/version.json"), "utf8")).forkVersion, version);
  cpSync(join(root, "dist-companion"), join(slot, "companion"), { recursive: true });
  cpSync(join(root, "scripts/native-server-entry.mjs"), join(slot, "start.mjs"));
  cpSync(join(slot, "dist-server", app.name + ".js"), join(slot, "dist-server/cli-entry.js"));
  if (platform === "linux") {
    cpSync(join(root, "build/linux-" + app.name + "-browser.apparmor"), join(slot, "browser.apparmor"));
  }
  const product = {
    id: "sagax", version, binary, args: ["start.mjs"], port: 8799,
    health: "/api/health", ready: "/api/ready", busy: "/api/busy",
    export: ["start.mjs", "backup", "--output"], restore: ["start.mjs", "restore", "--apply"],
  };
  writeFileSync(join(slot, "product.toml"), Object.entries(product)
    .map(([key, value]) => key + " = " + JSON.stringify(value) + "\n").join(""));
  const archive = join(output, ["sagax-server", version, target].join("-") + ".tar.gz");
  // The supervisor rejects dot components, symlinks and special files.
  for (const entry of readdirSync(slot, { recursive: true, withFileTypes: true })) {
    assert(entry.isFile() || entry.isDirectory(), "Invalid package entry: " + entry.name);
  }
  execFileSync("tar", ["-czf", archive, "-C", slot, ...readdirSync(slot).sort()], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  console.log(archive);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
