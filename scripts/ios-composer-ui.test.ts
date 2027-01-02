import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const chat = (name: string) => readFileSync(`ios/App/Features/Chat/${name}.swift`, "utf8");

it("names the actual message field even when its visual prompt wraps", () => {
  expect(chat("ChatComposer")).toMatch(/\.accessibilityLabel\(Text\(verbatim: prompt\)\)\s*\.accessibilityIdentifier\("message-input"\)/);
});

it("waits for the selected words before sending paste", () => {
  const tests = readFileSync("ios/UITests/RepairScreensUITests.swift", "utf8");
  expect(tests).toMatch(/waitForSelection\(words, in: app\)\s*UIPasteboard.general.string = address/);
});

it("reads the plan again while the same conversation stays open", () => {
  expect(chat("ComposerContextRing")).toMatch(/while !Task\.isCancelled[\s\S]*planUsage\(\)[\s\S]*Task.sleep\(for: .seconds\(10 \* 60\)\)/);
});
