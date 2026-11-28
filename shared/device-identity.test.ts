import { describe, expect, it } from "vitest";

import { deviceIdentity, deviceSessionLabel } from "./device-identity.ts";

describe("deviceIdentity (#5611, #5619)", () => {
  it("keeps the custom name as subtitle when the model differs", () => {
    expect(deviceIdentity("  iPhone 16 Pro  ", "Ada's iPhone")).toEqual({
      title: "iPhone 16 Pro",
      subtitle: "Ada's iPhone",
    });
  });

  it("omits the subtitle when model and name match", () => {
    expect(deviceIdentity("iPhone 16 Pro", "iphone 16 pro")).toEqual({
      title: "iPhone 16 Pro",
      subtitle: null,
    });
  });

  it("falls back to the custom name alone", () => {
    expect(deviceIdentity("   ", "Ada's iPhone")).toEqual({
      title: "Ada's iPhone",
      subtitle: null,
    });
    expect(deviceIdentity(undefined, "Ada's iPhone")).toEqual({
      title: "Ada's iPhone",
      subtitle: null,
    });
  });

  it("uses the model alone when there is no custom name", () => {
    expect(deviceIdentity("iPhone 16 Pro", "")).toEqual({
      title: "iPhone 16 Pro",
      subtitle: null,
    });
  });
});

describe("deviceSessionLabel (#5619)", () => {
  it("keeps both model and custom name in the session label", () => {
    expect(deviceSessionLabel("iPhone 16 Pro", "Ada's iPhone")).toBe("iPhone 16 Pro · Ada's iPhone");
  });

  it("falls back to one side when the other is empty", () => {
    expect(deviceSessionLabel("", "Ada's iPhone")).toBe("Ada's iPhone");
    expect(deviceSessionLabel("iPhone 16 Pro", "")).toBe("iPhone 16 Pro");
  });
});
