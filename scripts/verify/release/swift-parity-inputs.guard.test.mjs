import { expect, it } from "vitest";
import { changedFiles, swiftTestInputs } from "./verify-merge.mjs";

it("sees every repository read of the Swift package tests", () => {
  const changed = changedFiles(process.env.SAGAX_VERIFY_BASE || "origin/main");
  const entries = swiftTestInputs(undefined, changed);
  expect(entries.length).toBeGreaterThan(15);
  // A test that opens repository files must name at least one. Paths must
  // resolve from the root, from ios/, or as a desktop removal in the diff
  // so the push gate can select the suite when those files change.
  expect(entries.filter((entry) => !entry.inputs.length).map((entry) => entry.file)).toEqual([]);
  expect(entries.filter((entry) => entry.unresolved.length).map((entry) => `${entry.file}: ${entry.unresolved.join(", ")}`)).toEqual([]);
  expect(entries.some((entry) => entry.inputs.some((input) => !input.startsWith("ios/")))).toBe(true);
});
