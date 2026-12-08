import { describe, expect, it } from "vitest";

import { displayVoiceName } from "./voice-name";

describe("displayVoiceName", () => {
  it("capitalizes the first letter of a model-server name and stays idempotent", () => {
    expect(displayVoiceName("willow")).toBe("Willow");
    expect(displayVoiceName("harbor")).toBe("Harbor");
    expect(displayVoiceName("willow (default)")).toBe("Willow (default)");
    expect(displayVoiceName("reader:fr")).toBe("Reader:fr");
    expect(displayVoiceName("turbo-en")).toBe("Turbo-en");
    expect(displayVoiceName("émile")).toBe("Émile");
    expect(displayVoiceName("  harbor")).toBe("  Harbor");
    expect(displayVoiceName(displayVoiceName("willow"))).toBe("Willow");
  });

  it("leaves a name that already has a capital, and a provider's own label", () => {
    for (const name of ["Sage", "Ara", "Default", "Marin (default)", "Émile", "iPhone", "Ada.wav", "Reader", ""]) {
      expect(displayVoiceName(name)).toBe(name);
    }
    expect(displayVoiceName("harbor", { ownLabel: true })).toBe("harbor");
    expect(displayVoiceName("123")).toBe("123");
  });
});
