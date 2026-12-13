import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("call editor date fields", () => {
  it("follows the skin instead of forcing a dark native control", () => {
    const source = readFileSync(new URL("./EventEditorCallForm.tsx", import.meta.url), "utf8");
    expect(source).not.toContain("[color-scheme:dark]");
    expect(source).not.toContain('type="time"');
    expect(source).toContain("[color-scheme:var(--code-color-scheme)]");
  });
});

describe("routine form and trigger popover date fields", () => {
  it("follows the skin instead of the operating system's light or dark", () => {
    const routine = readFileSync(new URL("./EventEditorRoutineForm.tsx", import.meta.url), "utf8");
    const popover = readFileSync(new URL("../routines/TriggerPopover.tsx", import.meta.url), "utf8");
    expect(routine).not.toContain("[color-scheme:light_dark]");
    expect(popover).not.toContain("[color-scheme:light_dark]");
    expect(routine).toContain("[color-scheme:var(--code-color-scheme)]");
    expect(popover).toContain("[color-scheme:var(--code-color-scheme)]");
  });
});
