import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { codexInventoryTools, writeInventoryFile } from "./capture-inventory.ts";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("native tool inventory capture", () => {
  it("does not write the inventory when a proof check failed", () => {
    const directory = mkdtempSync(join(tmpdir(), "capture-inventory-"));
    directories.push(directory);
    const path = join(directory, "engine-native-tools.json");
    const prior = '{"engines":{"demo":{"version":"1.2.3"}}}\n';
    writeFileSync(path, prior);
    const replacement = '{"engines":{"demo":{"version":"9.9.9"}}}\n';

    expect(writeInventoryFile(path, replacement, 1, 1)).toBe(false);
    expect(readFileSync(path, "utf8")).toBe(prior);
    // A clean-looking exit that still reports a failed check is the same refusal.
    expect(writeInventoryFile(path, replacement, 2, 0)).toBe(false);
    expect(readFileSync(path, "utf8")).toBe(prior);
    // A non-zero exit does not write even when the count says nothing failed.
    expect(writeInventoryFile(path, replacement, 0, 1)).toBe(false);
    expect(readFileSync(path, "utf8")).toBe(prior);

    const absent = join(directory, "missing.json");
    expect(writeInventoryFile(absent, replacement, 1, 1)).toBe(false);
    expect(existsSync(absent)).toBe(false);
  });

  it("writes the inventory when every proof check passed", () => {
    const directory = mkdtempSync(join(tmpdir(), "capture-inventory-"));
    directories.push(directory);
    const path = join(directory, "engine-native-tools.json");
    const next = '{"engines":{"demo":{"version":"1.2.4"}}}\n';
    expect(writeInventoryFile(path, next, 0, 0)).toBe(true);
    expect(readFileSync(path, "utf8")).toBe(next);
  });
});

it("waits for the matching search and records the initial and deferred Codex tools", () => {
  const tools = [{ name: "list_agent_models" }, { type: "web_search" }];
  const unrelated = { type: "tool_search_output", call_id: "other", tools: [{ name: "other" }] };
  expect(codexInventoryTools({ tools })).toBeNull();
  expect(codexInventoryTools({ tools, input: [unrelated] })).toBeNull();
  const result = {
    type: "tool_search_output", call_id: "capture",
    tools: [
      { type: "namespace", name: "message_user", tools: [{ name: "request_user_input" }] },
      { type: "namespace", name: "goals", tools: [{ name: "get_goal" }, { name: "update_goal" }] },
    ],
  };
  expect(codexInventoryTools({ tools, input: [unrelated, result] })).toEqual([
    "list_agent_models", "web_search", "request_user_input", "get_goal", "update_goal",
  ]);
});
