import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const chat = (name: string) => readFileSync(`ios/App/Features/Chat/${name}.swift`, "utf8");

it("names the actual message field even when its visual prompt wraps", () => {
  expect(chat("ChatComposer")).toMatch(/\.accessibilityLabel\(Text\(verbatim: prompt\)\)\s*\.accessibilityIdentifier\("message-input"\)/);
});

it("waits for the selected words before sending paste", () => {
  const tests = readFileSync("ios/UITests/RepairScreensUITests.swift", "utf8");
  expect(tests).toMatch(/select\(words, in: app\)[\s\S]*?UIPasteboard\.general\.string = address\s*app\.typeKey\("v", modifierFlags: \.command\)/);
});

it("reads the plan again while the same conversation stays open", () => {
  expect(chat("ComposerContextRing")).toMatch(/while !Task\.isCancelled[\s\S]*planUsage\(\)[\s\S]*Task.sleep\(for: .seconds\(10 \* 60\)\)/);
});

it("applies the link range during paste without changing selection during combination", () => {
  const paste = chat("ComposerLinkPaste");
  expect(paste).not.toContain("input.selectedTextRange =");
  expect(paste).toMatch(/performPasteOf[\s\S]*input\.replace\(target, withText: edit.text\)/);
});
