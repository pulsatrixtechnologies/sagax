import { writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, parse } from "node:path";
import { expect, it } from "vitest";

import { assertIsolatedDataDir } from "../../server/testing/isolated-data-dir.ts";
import { DATA_DIR } from "../src/state.ts";

it("resolves companion writes inside the test file's temporary home", () => {
  assertIsolatedDataDir(homedir());
  expect(homedir()).not.toBe(tmpdir());
  expect(DATA_DIR).toBe(process.env.SAGAX_COMPANION_DIR);
  expect(dirname(DATA_DIR)).toBe(homedir());
});

it("blocks a write outside temporary storage before opening the file", () => {
  // An absent parent keeps the probe harmless even without the guard.
  const outside = join(parse(process.cwd()).root, "missing-" + crypto.randomUUID(), "devices.json");
  expect(() => writeFileSync(outside, "")).toThrow(/fresh temporary folder/);
});
