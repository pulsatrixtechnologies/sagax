// The help under "If it fails" must name a usage limit and running out of
// credit: a backup takes over in those cases too, and the person can be charged.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const dir = dirname(fileURLToPath(import.meta.url));
const help = (name: string) =>
  (JSON.parse(readFileSync(join(dir, name), "utf8")) as Record<string, string>)["settings.recovery.help"];

describe("automatic recovery help", () => {
  it("names usage limits and credits in English and French", () => {
    const en = help("en.json");
    const fr = help("fr.json");
    expect(en).toMatch(/usage limit/i);
    expect(en).toMatch(/credit/i);
    expect(fr).toContain("ou si un fournisseur atteint une limite d'utilisation ou n'a plus de crédit");
  });
});
