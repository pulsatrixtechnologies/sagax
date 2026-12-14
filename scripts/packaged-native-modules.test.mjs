import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

const root = fileURLToPath(new URL("..", import.meta.url));
const temporaryDirectories = [];
/** The assembler, the term scan it imports and its allowlist: a scratch checkout needs both next to each other. */
const SCRIPTS = ["build-npm-package.mjs", "npm-package-terms.mjs", "npm-package-allowlist.json"];
afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

/** Every package the server loads at runtime through nativeRequire, which the bundle cannot include. */
function nativelyRequired() {
  const names = new Set();
  for (const file of readdirSync(join(root, "server"), { recursive: true })) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
    for (const [, name] of readFileSync(join(root, "server", file), "utf8").matchAll(/nativeRequire\([^)]*\)\(\s*"([^"]+)"\s*\)/g)) names.add(name);
  }
  return [...names].sort();
}

describe("packaged native modules", () => {
  it("finds the Data engine and image rendering loads in the server", () => {
    expect(nativelyRequired()).toEqual(["@duckdb/node-api", "@resvg/resvg-js"]);
  });

  it("declares the exact native dependency pins and ships the license files in the npm package", () => {
    const checkout = mkdtempSync(join(tmpdir(), "sagax-npm-package-"));
    temporaryDirectories.push(checkout);
    const pins = Object.fromEntries(nativelyRequired().map((name, i) => [name, `9.9.${i}`]));
    writeFileSync(join(checkout, "package.json"), JSON.stringify({ forkVersion: "0.0.1", license: "LicenseRef-Fixture", dependencies: { ...pins, react: "19.0.0" } }));
    for (const file of ["dist-server/index.js", "dist-server/openmausbot.js", "dist/index.html", "LICENSE"]) {
      mkdirSync(join(checkout, file, ".."), { recursive: true });
      writeFileSync(join(checkout, file), "");
    }
    mkdirSync(join(checkout, "scripts"));
    for (const script of SCRIPTS) copyFileSync(join(root, "scripts", script), join(checkout, "scripts", script));
    // #7955: the root LICENSE is the PolyForm Noncommercial text and the root
    // carries the additional permission, so the copies from business/ (the
    // same two texts) left the package; the Apache 2.0 text ships from LICENSES/.
    const licenseFiles = [
      ["LICENSE", "LICENSE"],
      ["ADDITIONAL-PERMISSION.md", "ADDITIONAL-PERMISSION.md"],
      ["NOTICE", "NOTICE"],
      ["LICENSING.md", "LICENSING.md"],
      ["TRADEMARKS.md", "TRADEMARKS.md"],
      ["LICENSES/Apache-2.0.txt", "LICENSES/Apache-2.0.txt"],
    ];
    for (const [source] of licenseFiles) {
      const path = join(checkout, source);
      mkdirSync(join(path, ".."), { recursive: true });
      copyFileSync(join(root, source), path);
    }

    const assemble = () => execFileSync(process.execPath, [join(checkout, "scripts", "build-npm-package.mjs")], { stdio: "pipe" });
    assemble();
    const output = join(checkout, "release", "npm");
    const manifest = JSON.parse(readFileSync(join(output, "package.json"), "utf8"));
    expect(manifest.dependencies).toEqual(pins);
    expect(manifest.license).toBe("LicenseRef-Fixture");
    const [pack] = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
      cwd: output,
      encoding: "utf8",
      shell: process.platform === "win32",
    }));
    const packedPaths = pack.files.map(({ path }) => path);
    for (const [source, target] of licenseFiles) {
      expect(packedPaths).toContain(target);
      expect(readFileSync(join(output, target))).toEqual(readFileSync(join(root, source)));
    }
    rmSync(join(checkout, "LICENSES", "Apache-2.0.txt"));
    expect(assemble).toThrow(/ENOENT.*LICENSES[\\/]Apache-2\.0\.txt/);
  });

  it("includes both licenses in the shared desktop package resources", () => {
    const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    expect(manifest.license).toBe("SEE LICENSE IN LICENSING.md");

    const config = parse(readFileSync(join(root, "electron-builder.yml"), "utf8"));
    expect(config.extraResources).toEqual(expect.arrayContaining([
      { from: "LICENSE", to: "licenses/Sagax-LICENSE.txt" },
      { from: "ADDITIONAL-PERMISSION.md", to: "licenses/Sagax-ADDITIONAL-PERMISSION.md" },
      { from: "LICENSES/Apache-2.0.txt", to: "licenses/Sagax-Apache-2.0.txt" },
      { from: "NOTICE", to: "licenses/Sagax-NOTICE.txt" },
      { from: "LICENSING.md", to: "licenses/Sagax-LICENSING.md" },
      { from: "TRADEMARKS.md", to: "licenses/TRADEMARKS.md" },
    ]));
  });

  it("refuses to assemble a package whose native dependency is not pinned exactly", () => {
    const checkout = mkdtempSync(join(tmpdir(), "sagax-npm-package-"));
    temporaryDirectories.push(checkout);
    writeFileSync(join(checkout, "package.json"), JSON.stringify({ forkVersion: "0.0.1", dependencies: { "@duckdb/node-api": "^1.0.0", "@resvg/resvg-js": "2.6.2" } }));
    mkdirSync(join(checkout, "scripts"));
    for (const script of SCRIPTS) copyFileSync(join(root, "scripts", script), join(checkout, "scripts", script));
    expect(() => execFileSync(process.execPath, [join(checkout, "scripts", "build-npm-package.mjs")], { stdio: "pipe" })).toThrow(/@duckdb\/node-api/);
  });

  it("routes microphone buffers through mono input selection", () => {
    const text = readFileSync(join(root, "electron", "resources", "speech-helper.swift"), "utf8");
    expect(text).toContain("request.append(recognitionInput(buffer, monoFormat: monoFormat))");
  });

  it.skipIf(process.platform !== "darwin")("follows the active microphone across PCM buffers", () => {
    const helper = readFileSync(join(root, "electron", "resources", "speech-helper.swift"), "utf8");
    const fixture = readFileSync(join(root, "scripts", "testing", "fixtures", "speech-input.swift"), "utf8");
    execFileSync("swift", ["-D", "SPEECH_INPUT_TEST", "-"], { input: helper + "\n" + fixture, timeout: 45_000 });
  });

  it("stages the native tree in the Podman image where the server looks for it", () => {
    const text = readFileSync(join(root, "deploy", "podman", "Containerfile"), "utf8");
    expect(text.indexOf("scripts/prepare-duckdb.mjs")).toBeGreaterThan(text.indexOf("COPY . ."));
    expect(text).toMatch(/^COPY --from=build \S+ \/src\/dist-native\/duckdb\/linux-x64 \.\/duckdb$/m);
    expect(text).toMatch(/^WORKDIR \/app$/m);
    expect(text).toMatch(/\bSAGAX_DUCKDB_DIR=\/app\/duckdb\b/);
  });

  it("ships the bundled skills folder in the Podman image", () => {
    const text = readFileSync(join(root, "deploy", "podman", "Containerfile"), "utf8");
    expect(text).toMatch(/^COPY --from=build \S+ \/src\/skills \.\/skills$/m);
  });
});
