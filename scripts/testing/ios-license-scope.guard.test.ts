// The Apple apps' license boundary (LICENSING.md, #6261): ios/ is under the
// PolyForm Noncommercial License 1.0.0 with the Pulsatrix Additional
// Permission, except the iOS widgets and the share extension (Apache 2.0,
// D-20261203-057) and the lines from the original project in the files that
// ios/LICENSE-SCOPE.md lists. The list must name real files: a file renamed
// or removed updates it in the same change.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("the ios/ licensing boundary", () => {
  it("ios/ carries the PolyForm Noncommercial license and the additional permission", () => {
    const license = read("ios/LICENSE");
    expect(license.startsWith("Required Notice: Copyright 2026 Pulsatrix Technologies inc.")).toBe(true);
    expect(license).toContain("# PolyForm Noncommercial License 1.0.0");
    expect(read("ios/ADDITIONAL-PERMISSION.md")).toContain("# Pulsatrix Additional Permission 1.0");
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
