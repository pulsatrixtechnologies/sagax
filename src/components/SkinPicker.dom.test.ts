// @vitest-environment happy-dom
// Settings > Appearance > Skin (2026-10-19): a tile per family, the chosen
// family's variants as swatches (its own look, then a colour or, under Hibou
// 98, a Windows edition laid over it as `data-skin-tint`) and its mode as a
// pill (Light, Dark, Auto). A saved skin and tint open on their own family,
// variant and scheme; a retired look-alike opens on its colour.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SKIN_MODE_KEY, SKIN_VARIANTS_KEY } from "@/lib/skin-families";
import { applySkin, readSkin, SKIN_TINT_KEY } from "@/lib/skins";
import { SkinPicker } from "./SkinPicker";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let systemDark = true;

beforeEach(() => {
  localStorage.clear();
  systemDark = true;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(prefers-color-scheme: dark)" ? systemDark : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete document.documentElement.dataset.skin;
  delete document.documentElement.dataset.skinTint;
  delete document.documentElement.dataset.skinDepth;
  delete document.documentElement.dataset.skinTexture;
  vi.unstubAllGlobals();
});

function open(skin: string, tint?: string) {
  localStorage.setItem("omb-skin", skin);
  if (tint) localStorage.setItem(SKIN_TINT_KEY, tint);
  // as main.tsx does before the first paint
  applySkin(readSkin());
  act(() => root.render(createElement(SkinPicker)));
}
const worn = () => [document.documentElement.dataset.skin, document.documentElement.dataset.skinTint ?? null];

const tile = (id: string) => host.querySelector<HTMLButtonElement>(`[data-skin-family="${id}"]`);
const swatch = (id: string) => host.querySelector<HTMLButtonElement>(`[data-skin-variant="${id}"]`);
const modePill = () => host.querySelector<HTMLElement>('[data-settings-row="skinMode"]');
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("SkinPicker", () => {
  it("shows the families, not the twelve skins, and Hibou 98 only once unlocked", () => {
    open("sagax-dark");
    const families = [...host.querySelectorAll("[data-skin-family]")].map((el) => el.getAttribute("data-skin-family"));
    // the themes of the interface presets are families too (M-20261217-036)
    expect(families).toEqual(["sagax", "pulsatrix", "studio", "atelier", "claude", "reference", "duet", "dots"]);
    expect(tile("sagax")!.getAttribute("aria-pressed")).toBe("true");
    expect(host.textContent).not.toMatch(/[–—]/);
  });

  it.each([
    ["midnight", undefined, "studio", "basic", "Dark", ["midnight", null]],
    ["daylight", "red", "studio", "red", "Light", ["daylight", "red"]],
    ["foundry", "green", "atelier", "green", "Dark", ["foundry", "green"]],
    ["pulsatrix-light", "pink", "pulsatrix", "pink", "Light", ["pulsatrix-light", "pink"]],
    // the retired look-alikes: their base and closest colour
    ["graphite", undefined, "studio", "blue", "Dark", ["midnight", "blue"]],
    ["dusk", undefined, "studio", "pink", "Dark", ["midnight", "pink"]],
    ["meadow", undefined, "studio", "green", "Light", ["daylight", "green"]],
    ["lagoon", undefined, "atelier", "blue", "Light", ["atelier", "blue"]],
  ])("opens a saved %s (tint %s) on its family %s, variant %s, mode %s", (skin, tint, family, variant, mode, expected) => {
    open(skin, tint);
    expect(worn()).toEqual(expected);
    expect(tile(family)!.getAttribute("aria-pressed")).toBe("true");
    // the selected tile's miniature wears the worn skin and tint
    const mini = tile(family)!.querySelector("[data-skin]")!;
    expect([mini.getAttribute("data-skin"), mini.getAttribute("data-skin-tint")]).toEqual(expected);
    expect(swatch(variant)!.getAttribute("aria-pressed")).toBe("true");
    expect(modePill()!.textContent).toContain(mode);
  });

  it("shows the colours, the duo-tones and the moods as rows of swatches, each in its own skin context", () => {
    open("midnight");
    const row = (group: string) =>
      [...host.querySelectorAll(`[data-settings-row="skinVariant-${group}"] [data-skin-variant]`)].map((el) => el.getAttribute("data-skin-variant"));
    // each row ends with its custom swatch (M-20261119-073)
    expect(row("color")).toEqual(["basic", "red", "pink", "blue", "green", "yellow", "custom"]);
    expect(row("duo")).toEqual(["aurore", "ocean", "neon", "foret", "custom-duo"]);
    // dark mode: no light mood (Candy), the owner 2026-10-22
    expect(row("ambiance")).toEqual(["cyberpunk", "sunset", "nordic", "custom-mood"]);
    expect(swatch("candy")).toBeNull();
    const dot = swatch("yellow")!.querySelector("[data-skin]")!;
    expect([dot.getAttribute("data-skin"), dot.getAttribute("data-skin-tint")]).toEqual(["midnight", "yellow"]);
    expect(swatch("basic")!.querySelector("[data-skin]")!.hasAttribute("data-skin-tint")).toBe(false);
  });

  it("lists only the light moods in a light skin", () => {
    open("daylight");
    const row = (group: string) =>
      [...host.querySelectorAll(`[data-settings-row="skinVariant-${group}"] [data-skin-variant]`)].map((el) => el.getAttribute("data-skin-variant"));
    expect(row("ambiance")).toEqual(["sunset", "nordic", "candy", "custom-mood"]);
    expect(swatch("candy")!.querySelector("[data-skin]")!.getAttribute("data-skin")).toBe("daylight");
  });

  // M-20261119-073: the custom duo-tone at the end of its row is worn with its
  // first colours, opens its editor, and a complete hex is worn once Enter
  // commits it; the mode keeps the colours and the row remembers them.
  it("wears a custom duo-tone, edits its colours in place and keeps them across a mode and a swatch", async () => {
    open("midnight");
    await act(async () => { swatch("custom-duo")!.click(); await flush(); });
    expect(worn()).toEqual(["midnight", "custom-duo"]);
    expect(localStorage.getItem(SKIN_TINT_KEY)).toBe("custom-duo:#f472b6,#22d3ee,135");
    const editor = document.querySelector<HTMLElement>('[data-custom-editor="custom-duo"]')!;
    expect(editor).not.toBeNull();
    expect(document.querySelectorAll('[data-custom-preview] [data-skin][data-skin-tint="custom-duo"]').length).toBe(2);
    const hex = editor.querySelector<HTMLInputElement>('[data-custom-hex="from"]')!;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(hex, "#123456");
      hex.dispatchEvent(new Event("input", { bubbles: true }));
      // A complete hex waits for a pause or Enter, so the field no longer
      // applies on the input event alone [D-20261206-088].
      hex.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await flush();
    });
    expect(localStorage.getItem(SKIN_TINT_KEY)).toBe("custom-duo:#123456,#22d3ee,135");
    expect(JSON.parse(localStorage.getItem("omb-skin-custom")!)).toEqual({ "custom-duo": "custom-duo:#123456,#22d3ee,135" });
    // a swatch, then the custom row again: the colours come back
    await act(async () => { swatch("ocean")!.click(); await flush(); });
    expect(worn()).toEqual(["midnight", "ocean"]);
    await act(async () => { swatch("custom-duo")!.click(); await flush(); });
    expect(localStorage.getItem(SKIN_TINT_KEY)).toBe("custom-duo:#123456,#22d3ee,135");
  });

  it("picks a colour: the skin stays, the tint changes and is remembered", async () => {
    open("midnight");
    await act(async () => { swatch("red")!.click(); await flush(); });
    expect(worn()).toEqual(["midnight", "red"]);
    expect(localStorage.getItem("omb-skin")).toBe("midnight");
    expect(localStorage.getItem(SKIN_TINT_KEY)).toBe("red");
    await act(async () => { swatch("basic")!.click(); await flush(); });
    expect(worn()).toEqual(["midnight", null]);
    expect(localStorage.getItem(SKIN_TINT_KEY)).toBeNull();
    expect(JSON.parse(localStorage.getItem(SKIN_VARIANTS_KEY)!)).toEqual({ studio: "basic" });
  });

  it("picks a family on its remembered colour", async () => {
    localStorage.setItem(SKIN_VARIANTS_KEY, JSON.stringify({ atelier: "pink" }));
    open("pulsatrix");
    const mini = tile("atelier")!.querySelector("[data-skin]")!;
    expect([mini.getAttribute("data-skin"), mini.getAttribute("data-skin-tint")]).toEqual(["foundry", "pink"]);
    await act(async () => { tile("atelier")!.click(); await flush(); });
    expect(worn()).toEqual(["foundry", "pink"]);
  });

  it("Auto follows the system with the colour kept", async () => {
    open("midnight", "green");
    systemDark = false;
    const trigger = modePill()!.querySelector<HTMLButtonElement>("[aria-haspopup='listbox']")!;
    await act(async () => { trigger.click(); await flush(); });
    const auto = [...document.body.querySelectorAll<HTMLElement>("[role='option']")].find((el) => el.textContent?.includes("Auto"))!;
    await act(async () => { auto.click(); await flush(); });
    expect(localStorage.getItem(SKIN_MODE_KEY)).toBe("auto");
    expect(worn()).toEqual(["daylight", "green"]);
    await act(async () => { swatch("yellow")!.click(); await flush(); });
    expect(worn()).toEqual(["daylight", "yellow"]);
    expect(localStorage.getItem(SKIN_MODE_KEY)).toBe("auto");
  });

  // D-20261221-212, D-20261221-215
  it("opens the default nobody chose on Auto, and Dark picked over it stays Dark", async () => {
    open("sagax-dark");
    expect(modePill()!.textContent).toContain("Auto");
    const row = (group: string) => host.querySelector(`[data-settings-row="skinVariant-${group}"]`);
    expect([row("duo"), row("ambiance"), swatch("yellow")]).toEqual([null, null, null]);
    const trigger = modePill()!.querySelector<HTMLButtonElement>("[aria-haspopup='listbox']")!;
    await act(async () => { trigger.click(); await flush(); });
    const dark = [...document.body.querySelectorAll<HTMLElement>("[role='option']")].find((el) => el.textContent?.includes("Dark"))!;
    await act(async () => { dark.click(); await flush(); });
    expect(worn()).toEqual(["sagax-dark", null]);
    expect(modePill()!.textContent).toContain("Dark");
    expect(JSON.parse(localStorage.getItem(SKIN_VARIANTS_KEY)!)).toEqual({ sagax: "basic" });
  });

  it("shows Intensity on a colour only, and stamps it and the texture", async () => {
    open("midnight");
    expect(host.querySelector('[data-settings-row="skinDepth"]')).toBeNull();
    await act(async () => { swatch("red")!.click(); await flush(); });
    const depth = host.querySelector<HTMLElement>('[data-settings-row="skinDepth"]')!;
    await act(async () => { depth.querySelector<HTMLButtonElement>("[aria-haspopup='listbox']")!.click(); await flush(); });
    const full = [...document.body.querySelectorAll<HTMLElement>("[role='option']")].find((el) => el.textContent?.includes("Full"))!;
    await act(async () => { full.click(); await flush(); });
    expect(document.documentElement.dataset.skinDepth).toBe("full");
    expect(localStorage.getItem("omb-skin-depth")).toBe("full");
    await act(async () => { swatch("aurore")!.click(); await flush(); });
    expect(host.querySelector('[data-settings-row="skinDepth"]')).toBeNull();
    const textureRow = host.querySelector<HTMLElement>('[data-settings-row="skinTexture"]')!;
    await act(async () => { textureRow.querySelector<HTMLButtonElement>("[aria-haspopup='listbox']")!.click(); await flush(); });
    const dots = [...document.body.querySelectorAll<HTMLElement>("[role='option']")].find((el) => el.textContent?.includes("Dots"))!;
    await act(async () => { dots.click(); await flush(); });
    expect(document.documentElement.dataset.skinTexture).toBe("dots");
    expect(localStorage.getItem("omb-skin-texture")).toBe("dots");
  });

  it("gives Hibou 98 its Windows editions as variants, with no mode row", async () => {
    localStorage.setItem("omb.retro98.unlocked", "1");
    open("retro98");
    expect(tile("retro98")!.getAttribute("aria-pressed")).toBe("true");
    const ids = [...host.querySelectorAll("[data-skin-variant]")].map((el) => el.getAttribute("data-skin-variant"));
    expect(ids).toEqual(["classic", "xp", "vista", "win7", "win8", "win81", "win10", "win11"]);
    expect(swatch("classic")!.getAttribute("aria-pressed")).toBe("true");
    expect(modePill()).toBeNull();
    expect(host.querySelector('[data-settings-row="skinTexture"]')).toBeNull();
    await act(async () => { swatch("xp")!.click(); await flush(); });
    expect(worn()).toEqual(["retro98", "xp"]);
    expect(swatch("xp")!.getAttribute("aria-pressed")).toBe("true");
  });
});
