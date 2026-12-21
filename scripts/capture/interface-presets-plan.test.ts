// The presets capture lists every shot before the browser starts: the worn
// screen, the mixed pair, and the confirmation. System Chrome, headless.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { presetCaptureFiles, presetCaptureLaunch } from "./interface-presets-plan.mjs";

describe("preset screen captures", () => {
  it("names the worn, custom and confirmation shots and launches system Chrome headless", () => {
    const files = presetCaptureFiles();
    expect(files).toContain("interface-presets-light-en.png");
    expect(files).toContain("interface-presets-dark-fr.png");
    expect(files.filter((name) => name.endsWith("-custom.png"))).toEqual([
      "interface-presets-light-en-custom.png",
      "interface-presets-light-fr-custom.png",
      "interface-presets-dark-en-custom.png",
      "interface-presets-dark-fr-custom.png",
    ]);
    expect(files.filter((name) => name.endsWith("-confirm.png"))).toEqual([
      "interface-presets-light-en-confirm.png",
      "interface-presets-light-fr-confirm.png",
      "interface-presets-dark-en-confirm.png",
      "interface-presets-dark-fr-confirm.png",
    ]);
    expect(presetCaptureLaunch()).toEqual({ channel: "chrome", headless: true });

    const script = readFileSync(new URL("./interface-presets.mjs", import.meta.url), "utf8");
    expect(script).toContain("presetCaptureLaunch()");
    expect(script).toContain("presetCaptureShots()");
    expect(script).toContain("&state=${shot.state}");
    expect(script).toContain("[data-skin-family=reference][aria-pressed=true]");
    expect(script).toContain("alertdialog");
    expect(script).toContain('if (port === 5173) throw new Error("port 5173 is never used")');
    expect(script).not.toContain("headless: false");

    const gallery = readFileSync(new URL("../../src/gallery/interface-presets.tsx", import.meta.url), "utf8");
    expect(gallery).toContain('params.get("state")');
    expect(gallery).toContain("setConversationHeader");
  });
});
