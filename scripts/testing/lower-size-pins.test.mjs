import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { lowerSizePins } from "./lower-size-pins.mjs";

it("lowers only shrinking pins, removes deleted pins, and preserves the rest of the file", () => {
  const root = mkdtempSync(join(tmpdir(), "lower-size-pins-"));
  try {
    mkdirSync(join(root, "scripts/testing"), { recursive: true });
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src/shrunk.ts"), "one\r\ntwo\r\n");
    writeFileSync(join(root, "src/empty.ts"), "");
    writeFileSync(join(root, "src/unchanged.ts"), "one\n");
    writeFileSync(join(root, "src/grew.ts"), "one\ntwo\nthree");
    writeFileSync(join(root, "src/unlisted.ts"), "one\ntwo\n");
    const pinFile = join(root, "scripts/testing/file-size-ratchet.test.ts");
    const source = [
      'const other = { "src/deleted.ts": 1200, };',
      "const LINES: Record<string, number> = {",
      '  "src/shrunk.ts":     1200, // keep this comment',
      '  "src/empty.ts": 1200,',
      '  "src/unchanged.ts": 1,',
      '  "src/grew.ts": 1,',
      '  "src/deleted.ts": 1200,',
      "};",
      "",
    ].join("\r\n");
    writeFileSync(pinFile, source);

    expect(lowerSizePins(root)).toEqual([
      '- `"src/shrunk.ts"`: 1200 to 2 lines',
      '- `"src/empty.ts"`: 1200 to 0 lines',
      '- `"src/deleted.ts"`: removed (file deleted, previously 1200 lines)',
    ]);
    const expected = source
      .replace("1200, // keep this comment", "2, // keep this comment")
      .replace('"src/empty.ts": 1200,', '"src/empty.ts": 0,')
      .replace('  "src/deleted.ts": 1200,\r\n', "");
    expect(readFileSync(pinFile, "utf8")).toBe(expected);

    // The only mismatch left is a larger file. Never raise its pin or propose a PR.
    expect(lowerSizePins(root)).toEqual([]);
    expect(readFileSync(pinFile, "utf8")).toBe(expected);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
