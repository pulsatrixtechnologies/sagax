// The turn handlers read everything they need from one host object built in
// server/index.ts. It is untyped, so a name nobody wired is only found when a
// turn reaches it: #9883 shipped a call to stopScreenPoller that did not exist
// there, and the end of every turn that used a screen threw. Its own test made
// its own host and passed. This one reads the real wiring.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = import.meta.dirname;

/** Read with `?.`, so they are skipped and not fatal. Wire one, then remove it here; never add one. */
const NOT_WIRED_YET = [
  "activeInternalGenerationByThread", "agentPendingApproval", "billsEachUse", "grantRemoteExecApproval",
  "limitFailoverConfig", "postedCardTurns", "roomAskAudienceFor", "savedSteps", "turnCounters",
];

function wiredNames(): Set<string> {
  const lines = readFileSync(join(dir, "../index.ts"), "utf8").split("\n");
  const start = lines.findIndex((line) => line.startsWith("installMainRuntimeEventSubscriber(bus, () => ({"));
  const end = lines.findIndex((line, index) => index > start && line.startsWith("}"));
  expect(start).toBeGreaterThan(0);
  return new Set(lines.slice(start + 1, end).flatMap((line) => /^ {2}(?:get |async |set )?([A-Za-z_]\w*)(?=[\s(:,])/.exec(line)?.[1] ?? []));
}

function usedNames(): Set<string> {
  const used = new Set<string>();
  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
    // strings ("host.commands" is a permission name) and comments are not reads of the host
    const source = readFileSync(join(dir, file), "utf8").replace(/"(?:[^"\\\n]|\\.)*"/g, '""').replace(/\/\/.*/g, "");
    for (const match of source.matchAll(/\b(?:host|h)\.([A-Za-z_]\w*)/g)) used.add(match[1]!);
  }
  return used;
}

describe("the host of the turn handlers", () => {
  it("has every name the handlers read", () => {
    const wired = wiredNames();
    const missing = [...usedNames()].filter((name) => !wired.has(name)).sort();
    expect(missing).toEqual(NOT_WIRED_YET);
  });
});
