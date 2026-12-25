import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { skinBlockSheets } from "../../scripts/skin-stylesheets.mjs";
import { SKIN_SCHEMES } from "./skin-families";

const root = join(__dirname, "..", "..");
// styles.css and the families' own sheets (src/styles/skins/<family>.css), where the skin blocks live
const css = skinBlockSheets();
const read = (path: string) => readFileSync(join(root, path), "utf8");

// every light skin, as SKIN_SCHEMES files it (a family's light skin included)
const LIGHT = Object.entries(SKIN_SCHEMES).filter(([, scheme]) => scheme === "light").map(([id]) => id);

function skinBlock(id: string): string {
  const match = new RegExp(`\\[data-skin="${id}"\\]\\s*\\{([^}]*)\\}`).exec(css);
  if (!match) throw new Error(`no skin block for ${id}`);
  return match[1]!;
}

describe("mascot drop shadow", () => {
  it("every light skin sets a strong enough shadow colour and a wide one", () => {
    for (const id of LIGHT) {
      const block = skinBlock(id);
      const alpha = /--mascot-shadow-color:\s*rgba\([^)]*,\s*([\d.]+)\)/.exec(block)?.[1];
      expect(alpha, `${id} shadow`).toBeTruthy();
      expect(Number(alpha), `${id} shadow alpha`).toBeGreaterThanOrEqual(0.3);
      expect(block, `${id} wide shadow`).toMatch(/--mascot-shadow-wide:\s*rgba\(/);
    }
  });

  it("dark skins take no shadow; light skins take a silhouette drop-shadow", () => {
    expect(css).toMatch(/--mascot-filter:\s*none;/);
    const group = /:is\(([^)]*)\)\s*\{\s*--mascot-filter:\s*drop-shadow/.exec(css)?.[1] ?? "";
    for (const id of LIGHT) expect(group).toContain(`[data-skin="${id}"]`);
    expect(group.match(/data-skin=/g)?.length).toBe(LIGHT.length);
  });

  it("the shadow reaches every character root", () => {
    expect(css).toMatch(/:is\(\.shape-mascot, \.bunbu-mascot, \.shiba-mascot, \.grump-mascot, \.ogre-mascot, \.frog-mascot, \.crab-mascot, \.trombi-avatar\)\s*\{\s*filter:\s*var\(--mascot-filter, none\)/);
  });
});

// #10188: a blurred filter around something that moves is blurred again on
// every frame. The owl's svg breathes, so no filter may sit on the owl or on
// the svg inside it: its shadow is drawn in its own picture.
describe("the owl's shadow costs no filter", () => {
  /** Every selector of a rule that sets `filter`. */
  const filtered = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{[^{}]*(?<![-\w])filter\s*:[^{}]*\}/g)].map((match) => match[1]!.trim());

  it("no rule filters the owl or its svg", () => {
    expect(filtered.length).toBeGreaterThan(0);
    // the skins' own effects (`owl-fx-*` shapes) are parts, not the owl itself
    expect(filtered.filter((selector) => /\[data-owl\]|\[data-owl-motion|svg\[data-owl/.test(selector))).toEqual([]);
  });

  it("the owl's shadow is a still element in the skin's colour, cut to a silhouette blurred in an image", () => {
    const source = read("src/components/OwlShadow.tsx");
    expect(source).toContain("var(--mascot-shadow-color, transparent)");
    expect(source).toContain("feGaussianBlur");
    // no CSS filter on the page's side, and nothing that moves
    expect(source).not.toMatch(/\bfilter\s*:|animat|transition/);
    const owl = read("src/components/OwlAvatar.tsx");
    // beside the svg that breathes, not inside it
    expect(owl.indexOf("<OwlShadow silhouette={silhouette} size={size} />")).toBeGreaterThan(0);
    expect(owl.indexOf("<OwlShadow")).toBeLessThan(owl.indexOf("<svg"));
  });
});

describe("no disc behind the mascot", () => {
  it("no plinth class, token or wrapper remains", () => {
    expect(css).not.toMatch(/plinth/);
    expect(read("src/components/BotProfileAvatarCard.tsx")).not.toMatch(/plinth/);
    expect(read("src/components/ChatView.tsx")).not.toMatch(/plinth/);
    expect(read("scripts/check-skin-contrast.mjs")).not.toMatch(/plinth/);
  });

  it("the editor thumbnails have no mascot background rule", () => {
    expect(css).not.toContain("[data-mascot-look-editor] [data-character-option] > span:first-child");
    expect(css).not.toContain("[data-mascot-look-editor] [data-character-shape]");
  });

  it("motion is untouched: no animation or transition in the shadow rules", () => {
    const tail = css.slice(css.indexOf("/* ── Mascot shadow"), css.indexOf("/* Window drag regions"));
    expect(tail).not.toMatch(/animation|transition/);
  });
});
