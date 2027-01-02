import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("ships the exact desktop composer rules in CompanionCore", () => {
  const built = JSON.parse(execFileSync(process.execPath,
    ["ios/parity/composer-rules.mjs", "--stdout"], { encoding: "utf8" }));
  for (const name of ["paste", "seats", "dictation"]) {
    const shipped = readFileSync(`ios/Sources/CompanionCore/Resources/${name}.js`);
    expect(shipped.equals(Buffer.from(built[name])), name).toBe(true);
  }
});
