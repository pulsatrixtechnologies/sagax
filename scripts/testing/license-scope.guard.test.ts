// The repository's license layout (LICENSING.md, #7955): everything written
// by Pulsatrix Technologies inc. is under the PolyForm Noncommercial License
// 1.0.0 with the Pulsatrix Additional Permission, at the root and in the
// copies business/ and ios/ carry. Only the lines from the original project
// in the files that LICENSES/Apache-2.0-SCOPE.md lists keep the Apache
// License 2.0, whose text is LICENSES/Apache-2.0.txt. The list must name real
// files: a file renamed or removed updates it in the same change.
//
// This file was scripts/testing/ios-license-scope.guard.test.ts (#6261). It
// then checked ios/ alone, and that the iOS widgets and the share extension
// each kept an Apache LICENSE file (D-20261203-057). The owner's decision of
// 2026-12-14 (M-20261214-024) puts everything Pulsatrix wrote under one
// license, so that check left with those two files; the other checks stay
// and now cover the root as well, and the list is the repository-wide one.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { INVENTORY_END, INVENTORY_START, listedPaths, SCOPE_FILE } from "../license-scope.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("the repository's license layout", () => {
  it("uses the canonical PolyForm Noncommercial body at the root, in business/ and in ios/", () => {
    // SHA-256 of the published 1.0.0 Markdown with whitespace collapsed.
    // https://raw.githubusercontent.com/polyformproject/polyform-licenses/1.0.0/PolyForm-Noncommercial-1.0.0.md
    const license = read("business/LICENSE").replace(/\r\n/g, "\n");
    for (const copy of ["LICENSE", "ios/LICENSE"]) expect(read(copy).replace(/\r\n/g, "\n"), copy).toBe(license);
    const [terms = "", standardBody = ""] = license.split("\n---\n");
    expect(terms).toMatch(/^Required Notice: Copyright 2026 Pulsatrix Technologies inc\./);
    const body = standardBody.trim().replace(/\s+/g, " ");
    expect(createHash("sha256").update(body).digest("hex")).toBe(
      "5a8c01b594ed382352228ff35852cfd03575600027949beceff63c6c10dd3677",
    );
  });

  it("requires written permission for store distribution and preserves Apache rights", () => {
    const [terms = ""] = read("LICENSE").split(/\r?\n---\r?\n/);
    const text = terms.replace(/\s+/g, " ");
    expect(text).toContain(
      "Distributing this software or a derivative through an app store or public software marketplace requires the licensor's prior written permission.",
    );
    expect(text).toContain("It does not limit the Apache-licensed parts listed in LICENSING.md.");
  });

  it("uses the same additional permission at the root, in business/ and in ios/", () => {
    const permission = read("business/ADDITIONAL-PERMISSION.md");
    expect(permission).toContain("# Pulsatrix Additional Permission 1.0");
    expect(permission.replace(/\s+/g, " ")).toContain(
      "including its subdirectories except any that carries its own LICENSE file",
    );
    for (const copy of ["ADDITIONAL-PERMISSION.md", "ios/ADDITIONAL-PERMISSION.md"]) expect(read(copy), copy).toBe(permission);
  });

  it("keeps the Apache License 2.0 text, unchanged, for the code from the original project", () => {
    // SHA-256 of the root LICENSE before #7955: the standard Apache License 2.0 text.
    expect(createHash("sha256").update(readFileSync(join(root, "LICENSES/Apache-2.0.txt"))).digest("hex")).toBe(
      "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
    );
  });

  it("no directory inside ios/ carries a LICENSE of its own", () => {
    // a nested LICENSE would take its directory out of the additional permission (its own text)
    for (const folder of ["ios/Widgets", "ios/ShareExtension"]) expect(existsSync(join(root, folder, "LICENSE")), folder).toBe(false);
  });

  it("every file the inventory lists exists", () => {
    const scope = read(SCOPE_FILE);
    const inventory = scope.slice(scope.indexOf(INVENTORY_START), scope.indexOf(INVENTORY_END));
    const listed = listedPaths(inventory);
    expect(listed.length).toBeGreaterThan(0);
    expect(listed.filter((path) => !existsSync(join(root, path)))).toEqual([]);
  });
});
