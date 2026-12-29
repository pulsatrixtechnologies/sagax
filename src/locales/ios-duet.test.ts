import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("translates Duet setup, conversation and Customize in Brazilian Portuguese", () => {
  const catalog = new URL("../../ios/App/Localizable.xcstrings", import.meta.url);
  const { strings } = JSON.parse(readFileSync(catalog, "utf8"));
  for (const key of [
    "Choose your Primary Bot",
    "%@ will be your Primary Bot",
    "Turn on Duet with %@",
    "%@ is an AI and can make mistakes.",
    "Hello, %@",
    "Show me what you can do",
    "Another answer…",
    "Call microphone",
    "Hidden with the call menu, opening another conversation still hangs up.",
    "The last way back to Customize cannot be hidden.",
    "All topics",
    "New session",
    "Everything, your main thread",
    "%lld active",
  ]) {
    const unit = strings[key].localizations["pt-BR"]?.stringUnit;
    expect.soft(unit?.state, key).toBe("translated");
    expect.soft(unit?.value, key).toMatch(/\S/);
    expect.soft(unit?.value?.match(/%(?:@|lld)/g), key).toEqual(key.match(/%(?:@|lld)/g));
  }
});
