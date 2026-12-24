import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const script = join(root, "scripts", "check-ios-bundle-names.sh");
const name = ["Open", "Maus", "Bot"].join("");
const temporaryDirectories = [];

function bundle(fileName, text) {
  const app = mkdtempSync(join(tmpdir(), "bundle-names-"));
  temporaryDirectories.push(app);
  const wrapped = join(app, "Fixture.app");
  mkdirSync(wrapped);
  writeFileSync(join(wrapped, fileName), text);
  return wrapped;
}

function run(app) {
  // `/bin/sh` is absent on Windows, so the spawn fails before the script
  // runs and the status is null. `sh` is the interpreter the hook tests use.
  return spawnSync("sh", [script, app], { encoding: "utf8" });
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("iOS bundle name check", () => {
  it("allows the About credit lines the base checker already allows", () => {
    // The same minimal localized bundle passes the base checker and used to
    // fail this head because those About lines were stripped from the
    // exception list. A non-plist text file falls through to a raw read.
    const lines = [
      `Based on ${name} %@`,
      `Based on ${name} `,
      `    <key>Based on ${name} %@</key>`,
      `    <string>Based on ${name} %@</string>`,
      `    <string>Basé sur ${name} %@</string>`,
    ].join("\n");
    const result = run(bundle("Credits.json", `${lines}\n`));
    expect(result.status, result.stderr).toBe(0);
  });

  it("still fails when the name appears in a sentence", () => {
    const result = run(bundle("Notes.json", `Notes mention ${name} here.\n`));
    expect(result.status).not.toBe(0);
  });
});
