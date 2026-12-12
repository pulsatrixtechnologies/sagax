import { expect, it } from "vitest";
import simplified from "./zh.json";
import traditional from "./zh-tw.json";

// Both catalogs have all three keys, so key parity alone misses a script swap.
it.each([
  ["chat.activity.wake", "唤", "喚"],
  ["chat.activity.connectTools", "连接", "連接"],
  ["chat.activity.startEngine", "启动", "啟動"],
] as const)("uses the correct Chinese script for %s", (key, hans, hant) => {
  expect(simplified[key]).toContain(hans);
  expect(traditional[key]).toContain(hant);
});
