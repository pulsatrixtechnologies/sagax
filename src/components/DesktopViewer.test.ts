import { expect, it, vi } from "vitest";

vi.mock("@novnc/novnc", () => { throw new Error("Codec probe rejected"); });

it("loads the desktop viewer shell independently of codec detection", async () => {
  const viewer = await import("./DesktopViewer");
  expect(viewer.DesktopViewer).toBeTypeOf("function");
});
