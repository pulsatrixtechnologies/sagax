import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BOT_PANEL_BOUNDS, RECORD_PANEL_BOUNDS, readDockedPanelWidth } from "./DockedPanelResize";

const here = dirname(fileURLToPath(import.meta.url));

describe("a record panel's width", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("is stored under its own key, and a narrow window uses the existing cover", () => {
    const stored = new Map<string, string>([[BOT_PANEL_BOUNDS.key, "500"], [RECORD_PANEL_BOUNDS.key, "640"]]);
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) });
    expect(RECORD_PANEL_BOUNDS).toMatchObject({ min: 308, max: 720, fallback: 640 });
    expect(RECORD_PANEL_BOUNDS.key).not.toBe(BOT_PANEL_BOUNDS.key);
    expect(readDockedPanelWidth(BOT_PANEL_BOUNDS)).toBe(500);
    expect(readDockedPanelWidth(RECORD_PANEL_BOUNDS)).toBe(640);
    stored.set(RECORD_PANEL_BOUNDS.key, "900");
    expect(readDockedPanelWidth(RECORD_PANEL_BOUNDS)).toBe(640);
    expect(readDockedPanelWidth(BOT_PANEL_BOUNDS)).toBe(500);
    const panel = readFileSync(join(here, "memory-record", "MemoryRecordPanel.tsx"), "utf8");
    const face = readFileSync(join(here, "memory-record", "RecordPanelFace.tsx"), "utf8");
    expect(panel).toContain("useDockedPanelWidth(RECORD_PANEL_BOUNDS)");
    expect(face).toContain("max-lg:absolute max-lg:inset-0");
    expect(face).toContain("max-lg:z-40");
    expect(face).toContain("max-lg:w-auto!");
    expect(panel + face).not.toContain(BOT_PANEL_BOUNDS.key);
  });
});
