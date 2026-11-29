// @vitest-environment happy-dom
// The desktop app's "no GPU" flag is the only thing that may make the glass
// pop-ups solid: a browser, a phone and a desktop with a GPU keep the blur.
import { afterEach, describe, expect, it } from "vitest";
import { applySoftwareRendering } from "./software-rendering";

afterEach(() => {
  delete document.documentElement.dataset.softwareRendering;
  delete (window as { ogb?: unknown }).ogb;
});

describe("applySoftwareRendering", () => {
  it("marks the page when the desktop app draws without a GPU", () => {
    (window as { ogb?: { softwareRendering?: boolean } }).ogb = { softwareRendering: true };
    applySoftwareRendering();
    expect(document.documentElement.dataset.softwareRendering).toBe("");
  });

  it("leaves the page alone with a GPU, and in a browser with no bridge", () => {
    (window as { ogb?: { softwareRendering?: boolean } }).ogb = { softwareRendering: false };
    applySoftwareRendering();
    expect(document.documentElement.dataset.softwareRendering).toBeUndefined();
    (window as { ogb?: { softwareRendering?: boolean } }).ogb = {};
    applySoftwareRendering();
    expect(document.documentElement.dataset.softwareRendering).toBeUndefined();
    delete (window as { ogb?: unknown }).ogb;
    applySoftwareRendering();
    expect(document.documentElement.dataset.softwareRendering).toBeUndefined();
  });
});
