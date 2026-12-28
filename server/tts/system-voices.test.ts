import { describe, expect, it } from "vitest";

import { parseVoiceList, systemVoicesAvailable } from "./system-voices.ts";

describe("parseVoiceList", () => {
  it("turns a voice table line into a voice with the locale and the sample", () => {
    const line = "Albert              en_US    # Hello! My name is Albert.";
    expect(parseVoiceList(line)).toEqual([
      {
        id: "Albert",
        label: "Albert",
        locale: "en_US",
        description: "en_US — Hello! My name is Albert.",
      },
    ]);
  });

  it("keeps one voice per line, in the order they appear", () => {
    const stdout = [
      "Albert              en_US    # Hello! My name is Albert.",
      "Bad News            en_US    # Look at all that garbage.",
      "Chuckle             fr_FR    # Et voici Chuckle.",
    ].join("\n");
    const voices = parseVoiceList(stdout);
    expect(voices.map((voice) => voice.id)).toEqual(["Albert", "Bad News", "Chuckle"]);
  });

  it("ignores lines without a locale or the hash", () => {
    const stdout = [
      "Available voices:",
      "Albert # Hello! My name is Albert.",
      "Albert              en_US",
      "Albert              en_US    # Hello! My name is Albert.",
    ].join("\n");
    const voices = parseVoiceList(stdout);
    expect(voices).toHaveLength(1);
    expect(voices[0]?.id).toBe("Albert");
  });

  it("returns an empty list for an empty string", () => {
    expect(parseVoiceList("")).toEqual([]);
  });

  it("keeps a voice name with spaces inside it whole", () => {
    const line = "Bad News            en_US    # Look at all that garbage.";
    const voices = parseVoiceList(line);
    expect(voices).toHaveLength(1);
    expect(voices[0]?.id).toBe("Bad News");
    expect(voices[0]?.label).toBe("Bad News");
  });
});

describe("systemVoicesAvailable", () => {
  it("is true on Darwin and false elsewhere", () => {
    expect(systemVoicesAvailable("darwin")).toBe(true);
    expect(systemVoicesAvailable("linux")).toBe(false);
    expect(systemVoicesAvailable("win32")).toBe(false);
  });
});

// #10557: macOS puts one space before the locale of a long name, and can list a voice twice
it("keeps a long Mac voice name separated by one space, once", () => {
  const voice = "Aman (English (India)) en_IN    # Hi.";
  expect(parseVoiceList([voice, voice].join("\n")).map((v) => v.id)).toEqual(["Aman (English (India))"]);
});
