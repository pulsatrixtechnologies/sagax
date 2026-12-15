// The business/ boundary (LICENSING.md, D-20261203-063): business/ holds the
// business features, under the PolyForm Noncommercial License 1.0.0 with the
// Pulsatrix Additional Permission like the rest of the code Pulsatrix wrote
// (#7955: before, the rest of the tree was under the Apache License 2.0).
// A build without business/ must stay a whole, working Sagax, so no file
// outside business/ may import, require or point a URL into it; business/
// may use the core. Every source file in business/ names its license on its
// first line. The CI job "source-available edition builds without
// enterprise/ and business/" (ci.yml, foss) deletes the folder and
// typechecks the core to prove it.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
// this file quotes imports into business/ as examples
const SELF = "scripts/testing/business-boundary.guard.test.ts";
const business = join(root, "business") + sep;
const CODE = /\.(?:[cm]?[jt]sx?)$/;
const HEADER = "SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0";

// import x from "y", export { x } from "y", import "y", import("y"),
// require("y"), new URL("y", import.meta.url), import.meta.glob("y")
const SPECIFIERS = [
  /\bfrom\s*["']([^"']+)["']/g,
  /\bimport\s*["']([^"']+)["']/g,
  /\bimport\s*\(\s*["'`]([^"'`]+)["'`]/g,
  /\brequire\s*\(\s*["'`]([^"'`]+)["'`]/g,
  /\bnew URL\(\s*["'`]([^"'`]+)["'`]\s*,\s*import\.meta\.url/g,
  /\bimport\.meta\.glob\(\s*\[?\s*["'`]([^"'`]+)["'`]/g,
];

function tracked(): string[] {
  return execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 })
    .split("\0")
    .filter((file) => file && CODE.test(file));
}

/** The specifiers of a source text that land inside business/. */
export function businessImports(file: string, text: string): string[] {
  const hits: string[] = [];
  for (const pattern of SPECIFIERS) {
    for (const match of text.matchAll(pattern)) {
      const spec = match[1]!;
      if (!spec.startsWith(".")) continue;
      const target = resolve(dirname(join(root, file)), spec);
      if ((target + sep).startsWith(business)) hits.push(spec);
    }
  }
  return hits;
}

describe("the business/ licensing boundary", () => {
  it("no core file imports business/", () => {
    const offenders: string[] = [];
    for (const file of tracked()) {
      if (file.startsWith("business/") || file === SELF) continue;
      let text: string;
      try {
        text = readFileSync(join(root, file), "utf8");
      } catch {
        continue;
      }
      for (const spec of businessImports(file, text)) offenders.push(`${file}: ${spec}`);
    }
    expect(offenders, "the core must build without business/: add an extension point in the core and register from business/").toEqual([]);
  });

  it("finds an import into business/ when there is one", () => {
    expect(businessImports("server/x.ts", 'import { a } from "../business/server/a.ts";')).toEqual(["../business/server/a.ts"]);
    expect(businessImports("src/lib/x.ts", 'const m = await import("../../business/src/m");')).toEqual(["../../business/src/m"]);
    expect(businessImports("shared/x.ts", 'import { a } from "./business-words.ts";')).toEqual([]);
  });

  it("every source file in business/ names its license on its first line", () => {
    const missing = tracked()
      .filter((file) => file.startsWith("business/"))
      .filter((file) => !readFileSync(join(root, file), "utf8").split("\n", 1)[0]!.includes(HEADER));
    expect(missing, `start each file with: // ${HEADER}`).toEqual([]);
  });

  it("business/ carries its license and the additional permission", () => {
    expect(existsSync(join(root, "business", "LICENSE"))).toBe(true);
    const license = readFileSync(join(root, "business", "LICENSE"), "utf8");
    expect(license.startsWith("Required Notice: Copyright 2026 Pulsatrix Technologies inc.")).toBe(true);
    expect(license).toContain("# PolyForm Noncommercial License 1.0.0");
    const permission = readFileSync(join(root, "business", "ADDITIONAL-PERMISSION.md"), "utf8");
    expect(permission).toContain("# Pulsatrix Additional Permission 1.0");
  });
});
