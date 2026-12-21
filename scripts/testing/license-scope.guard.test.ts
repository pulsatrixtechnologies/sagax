// The repository's license layout (LICENSING.md): everything written by
// Pulsatrix Technologies inc. is under the Sagax Public License 1.0, a
// license that stands on its own, at the root and in the copies business/
// and ios/ carry. Only the lines from the original project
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
// The owner's decision of 2026-12-21 (D-20261221-016) replaces the earlier
// license and its additional permission with the Sagax Public License 1.0.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { INVENTORY_END, INVENTORY_START, listedPaths, SCOPE_FILE } from "../license-scope.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("the repository's license layout", () => {
  it("uses the same Sagax Public License 1.0 text at the root, in business/ and in ios/", () => {
    const license = read("LICENSE").replace(/\r\n/g, "\n");
    for (const copy of ["business/LICENSE", "ios/LICENSE"]) expect(read(copy).replace(/\r\n/g, "\n"), copy).toBe(license);
    expect(license).toMatch(/^# Sagax Public License 1\.0\n\nCopyright 2026 Pulsatrix Technologies inc\./);
    expect(license).toContain("SPDX identifier: LicenseRef-Sagax-Public-1.0");
  });

  it("stands on its own: no other license text inside it, and no additional permission beside it", () => {
    const text = read("LICENSE").replace(/\s+/g, " ");
    expect(text).toContain("This license stands on its own.");
    expect(text).not.toMatch(/PolyForm/i);
    expect(text).not.toContain("TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION");
    for (const former of ["ADDITIONAL-PERMISSION.md", "business/ADDITIONAL-PERMISSION.md", "ios/ADDITIONAL-PERMISSION.md"]) {
      expect(existsSync(join(root, former)), former).toBe(false);
    }
  });

  it("requires written permission for store distribution only and leaves the Apache-licensed code alone", () => {
    const text = read("LICENSE").replace(/\s+/g, " ");
    expect(text).toContain(
      "Prior written permission from Pulsatrix is required for one kind of distribution only: through an app store or an installable catalog.",
    );
    expect(text).toContain("Publishing a modified copy of the code remains permitted for the uses this license permits.");
    expect(text).toContain("Code retained from the original project is governed solely by the Apache License 2.0.");
    expect(text).toContain("This license places no conditions on those independent rights.");
  });

  it("says itself what the law does not let it exclude", () => {
    const text = read("LICENSE").replace(/\s+/g, " ");
    expect(text).toContain("These exclusions go as far as the law allows and never further.");
    expect(text).toContain("Liability for bodily injury or moral injury.");
    expect(text).toContain("Liability for material injury caused by an intentional fault or a gross fault.");
    expect(text).toContain("The protections that consumer law gives a consumer.");
  });

  it("never calls the repository open source in the license texts", () => {
    for (const file of ["LICENSE", "LICENSING.md", "CLA.md", "docs/legal/contributor-program.md", "docs/legal/risk-and-privacy.md", "docs/legal/reseller-end-customer-annex.md"]) {
      expect(read(file), file).not.toMatch(/open[ -]source/i);
    }
  });

  it("keeps the Apache License 2.0 text, unchanged, for the code from the original project", () => {
    // SHA-256 of the root LICENSE before #7955: the standard Apache License 2.0 text.
    expect(createHash("sha256").update(readFileSync(join(root, "LICENSES/Apache-2.0.txt"))).digest("hex")).toBe(
      "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
    );
  });

  it("no directory inside ios/ carries a LICENSE of its own", () => {
    // one license file for the whole Apple app: the widgets and the share extension carry none of their own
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
