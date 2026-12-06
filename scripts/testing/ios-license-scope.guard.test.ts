// The Apple apps' license boundary (LICENSING.md, #6261): ios/ is under the
// PolyForm Noncommercial License 1.0.0 with the Pulsatrix Additional
// Permission, except the iOS widgets and the share extension (Apache 2.0,
// D-20261203-057) and the lines from the original project in the files that
// ios/LICENSE-SCOPE.md lists. The list must name real files: a file renamed
// or removed updates it in the same change.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("the ios/ licensing boundary", () => {
  it("uses the canonical PolyForm Noncommercial body in both directories", () => {
    // SHA-256 of the published 1.0.0 Markdown with whitespace collapsed.
    // https://raw.githubusercontent.com/polyformproject/polyform-licenses/1.0.0/PolyForm-Noncommercial-1.0.0.md
    const license = read("business/LICENSE").replace(/\r\n/g, "\n");
    expect(read("ios/LICENSE").replace(/\r\n/g, "\n")).toBe(license);
    const [terms = "", standardBody = ""] = license.split("\n---\n");
    expect(terms).toMatch(/^Required Notice: Copyright 2026 Pulsatrix Technologies inc\./);
    const body = standardBody.trim().replace(/\s+/g, " ");
    expect(createHash("sha256").update(body).digest("hex")).toBe(
      "5a8c01b594ed382352228ff35852cfd03575600027949beceff63c6c10dd3677",
    );
  });

  it("requires written permission for store distribution and preserves Apache rights", () => {
    const [terms = ""] = read("business/LICENSE").split(/\r?\n---\r?\n/);
    const text = terms.replace(/\s+/g, " ");
    expect(text).toContain(
      "Distributing this software or a derivative through an app store or public software marketplace requires the licensor's prior written permission.",
    );
    expect(text).toContain("It does not limit the Apache-licensed parts listed in LICENSING.md.");
  });

  it("uses the same additional permission in business/ and ios/", () => {
    const permission = read("business/ADDITIONAL-PERMISSION.md");
    expect(permission).toContain("# Pulsatrix Additional Permission 1.0");
    expect(permission.replace(/\s+/g, " ")).toContain(
      "including its subdirectories except any that carries its own LICENSE file",
    );
    expect(read("ios/ADDITIONAL-PERMISSION.md")).toBe(permission);
  });

  it("the iOS widgets and the share extension keep the Apache License 2.0", () => {
    const apache = read("LICENSE");
    expect(apache).toContain("Apache License");
    for (const folder of ["ios/Widgets", "ios/ShareExtension"]) expect(read(`${folder}/LICENSE`), folder).toBe(apache);
  });

  it("every file ios/LICENSE-SCOPE.md lists exists", () => {
    const listed = [...read("ios/LICENSE-SCOPE.md").matchAll(/^- `(ios\/[^`]+)`/gm)].map((match) => match[1]!);
    expect(listed.length).toBeGreaterThan(0);
    expect(listed.filter((path) => !existsSync(join(root, path)))).toEqual([]);
  });
});
