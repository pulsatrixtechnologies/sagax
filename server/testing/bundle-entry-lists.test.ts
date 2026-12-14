import { expect, it } from "vitest";
import { bundleEntryLists } from "./bundle-entry-lists.ts";

it("keeps both builds separate and leaves copied files outside the entry lists", () => {
  const script = [
    'const SERVER_ENTRIES = ["server.ts"];',
    'copyFileSync("extension.ts", target);',
    'const STANDALONE_ENTRIES = ["runner.ts"];',
  ].join("\n");

  expect(bundleEntryLists(script)).toEqual(['"server.ts"', '"runner.ts"']);
});
