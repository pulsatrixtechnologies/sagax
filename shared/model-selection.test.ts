import { describe, expect, it } from "vitest";

import { backgroundTextModel } from "./model-selection.ts";

describe("backgroundTextModel", () => {
  it("names the bot's own model when no fast model is set", () => {
    expect(backgroundTextModel({ instanceId: "demo-server", model: "demo-large" })).toBe("demo-large");
  });

  it("prefers the chosen fast model when it is on the same engine", () => {
    expect(backgroundTextModel({
      instanceId: "demo-server",
      model: "demo-large",
      fast: { instanceId: "demo-server", model: "demo-fast" },
    })).toBe("demo-fast");
  });

  it("keeps the bot's own model when fast is on another engine", () => {
    expect(backgroundTextModel({
      instanceId: "demo-server",
      model: "demo-large",
      fast: { instanceId: "other-server", model: "demo-fast" },
    })).toBe("demo-large");
  });
});
