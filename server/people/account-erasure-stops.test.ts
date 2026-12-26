// The test seam that stops an account deletion at a step
// (server/people/account-erasure-stops.ts): off unless the server is told
// it runs under test, and never in production.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { removeTempDir } from "../testing/cleanup.ts";
import { ERASURE_STOPS_FILE, erasureStops } from "./account-erasure-stops.ts";

const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await removeTempDir(dir); });
function folder(stops: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "omb-erasure-stops-"));
  dirs.push(dir);
  writeFileSync(join(dir, ERASURE_STOPS_FILE), JSON.stringify(stops));
  return dir;
}
const ON = { SAGAX_TEST_SEAMS: "1", SAGAX_TEST_ERASURE_STOPS: "1" };

describe("the stops of an account deletion under test", () => {
  it("stop the named person at the named step, each time, until the file says otherwise", () => {
    const dir = folder({ p1: { at: "roster", how: "throw" } });
    const step = erasureStops(dir, "p1", ON);
    expect(() => step("kept")).not.toThrow();
    expect(() => step("roster")).toThrow(/stopped at roster/);
    // any other try of theirs stops there too, and nobody else's does
    expect(() => erasureStops(dir, "p1", ON)("roster")).toThrow(/stopped at roster/);
    expect(() => erasureStops(dir, "p2", ON)("roster")).not.toThrow();
    // the stop moved: the step it left lets the try through
    writeFileSync(join(dir, ERASURE_STOPS_FILE), JSON.stringify({ p1: { at: "places", how: "throw" } }));
    expect(() => step("roster")).not.toThrow();
    expect(() => step("places")).toThrow(/stopped at places/);
    writeFileSync(join(dir, ERASURE_STOPS_FILE), "{}");
    expect(() => step("places")).not.toThrow();
  });

  it("do nothing in production, or when the server was not told it runs under test", () => {
    const dir = folder({ p3: { at: "roster", how: "throw" } });
    for (const env of [{ ...ON, NODE_ENV: "production" }, { SAGAX_TEST_ERASURE_STOPS: "1" }, { SAGAX_TEST_SEAMS: "1" }, { VITEST: "true" }, {}]) {
      expect(() => erasureStops(dir, "p3", env)("roster"), JSON.stringify(env)).not.toThrow();
    }
    expect(() => erasureStops(dir, "p3", { VITEST: "true", SAGAX_TEST_ERASURE_STOPS: "1" })("roster")).toThrow();
  });

  it("do nothing when the file is missing or does not read", () => {
    const dir = folder({});
    expect(() => erasureStops(join(dir, "nowhere"), "p4", ON)("roster")).not.toThrow();
    writeFileSync(join(dir, ERASURE_STOPS_FILE), "{ not json");
    expect(() => erasureStops(dir, "p4", ON)("roster")).not.toThrow();
  });
});
