import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "../../styles.css"), "utf8");
const src = readFileSync(join(import.meta.dirname, "ComposerCustomize.tsx"), "utf8");
const uiSrc = readFileSync(join(import.meta.dirname, "../ui-customize/UiMovable.tsx"), "utf8");

describe("composer customize jiggle (D-20261126-014)", () => {
  it("trembles movable controls while customizing", () => {
    expect(css).toMatch(/@keyframes composer-movable-jiggle/);
    expect(css).toMatch(
      /\[data-composer-customize="1"\] \.composer-movable[\s\S]*?animation-name:\s*composer-movable-jiggle/,
    );
    expect(css).toMatch(/\[data-ui-customize="1"\] \.ui-movable/);
    expect(src).toMatch(/className=\{cn\(\s*"composer-movable/);
    expect(src).toMatch(/GripVertical/);
    expect(src).toMatch(/data-composer-movable-handle/);
  });

  // The whole tremble block, so an amplitude check cannot read another rule.
  const blockOf = (from: string, to: string): string => {
    const start = css.indexOf(from);
    const end = css.indexOf(to, start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return css.slice(start, end);
  };
  const jiggleBlock = () => blockOf("@keyframes composer-movable-jiggle", "/* Drop zones above/below");
  const frames = () => /@keyframes composer-movable-jiggle \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
  const numbersIn = (re: RegExp, text: string): number[] => [...text.matchAll(re)].map((m) => Number.parseFloat(m[1]!));

  // M-20261129-027: the iPhone home-screen edit pose, not a hard shake.
  it("keeps the tremble soft: about one degree, a half pixel, under 0.3 s", () => {
    const lean = numbersIn(/rotate\((-?[\d.]+)deg\)/g, jiggleBlock());
    expect(lean.length).toBeGreaterThanOrEqual(2);
    for (const deg of lean) {
      expect(Math.abs(deg)).toBeLessThanOrEqual(1.2);
      expect(Math.abs(deg)).toBeGreaterThan(0);
    }
    const lift = numbersIn(/translateY\((-?[\d.]+)px\)/g, frames());
    expect(lift.length).toBeGreaterThanOrEqual(2);
    for (const px of lift) expect(Math.abs(px)).toBeLessThanOrEqual(0.5);
    // A lift along the vertical axis only, and the old hard pose is gone.
    expect(frames()).not.toMatch(/translateX/);
    expect(jiggleBlock()).not.toMatch(/rotate\(-?2\.\d+deg\)/);

    const period = /animation-duration:\s*calc\((\d+)ms \+ \(var\(--jiggle-phase\) \* (\d+)ms\)\)/.exec(jiggleBlock());
    expect(period).not.toBeNull();
    const [, base, step] = period!;
    expect(Number(base)).toBeGreaterThanOrEqual(260);
    expect(Number(base)).toBeLessThanOrEqual(300);
    // Six phases at most, so no element runs slower than 0.3 s.
    expect(Number(base) + Number(step) * 5).toBeLessThanOrEqual(300);
  });

  it("gives every element its own phase so the set never beats as one", () => {
    const block = jiggleBlock();
    // The phase is a negative delay (start partway) and a slightly longer period.
    expect(block).toMatch(/animation-delay:\s*calc\(var\(--jiggle-phase\) \* -\d+ms\)/);
    expect(block).toMatch(/--jiggle-phase:\s*0;/);
    // Message bar items keep their phase through a reorder.
    const phases = numbersIn(/--jiggle-phase:\s*(\d+);/g, block);
    expect(new Set(phases).size).toBeGreaterThanOrEqual(3);
    // Whole-app zones take their phase from the item's place in the zone order.
    expect(uiSrc).toMatch(/style=\{\{ "--jiggle-phase": phase \} as CSSProperties\}/);
    expect(uiSrc).toMatch(/\.order\.indexOf\(id\)/);
    const table = /const JIGGLE_PHASES = \[([\d, ]+)\] as const;/.exec(uiSrc);
    expect(table).not.toBeNull();
    const slots = table![1]!.split(",").map((n) => Number(n.trim()));
    expect(new Set(slots).size).toBeGreaterThanOrEqual(4);
    // Two neighbours never draw the same phase.
    for (let i = 1; i < slots.length; i++) expect(slots[i]).not.toBe(slots[i - 1]);
  });

  it("lifts the held element instead of trembling or leaning it", () => {
    const block = jiggleBlock();
    const held = /\.composer-movable:active[\s\S]*?\{([^}]*)\}/.exec(block)?.[1] ?? "";
    expect(held).toMatch(/animation:\s*none/);
    expect(held).not.toMatch(/rotate\(/);
    expect(held).toMatch(/transform:\s*scale\(1\.0\d\)/);
    expect(held).toMatch(/box-shadow:\s*var\(--jiggle-hold-shadow\)/);
    expect(block).toMatch(/--jiggle-hold-shadow:/);
  });

  it("freezes the capture pose at the same soft amplitude", () => {
    const freeze = blockOf("/* Headless capture freeze", ".composer-movable-handle");
    expect(freeze).toMatch(/transform:\s*rotate\(1\.\d+deg\) translateY\(0\.5px\);/);
    expect(freeze).not.toMatch(/rotate\(2\./);
    // The held pose inside a frozen capture carries no lean either.
    expect(freeze.match(/transform:\s*scale\(1\.04\);/g)?.length).toBeGreaterThanOrEqual(1);
    expect(freeze).not.toMatch(/scale\(1\.04\) rotate/);
  });

  it("stops the tremble under reduced motion and shows a dashed outline", () => {
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\[data-composer-customize="1"\] \.composer-movable[\s\S]*?animation:\s*none;/,
    );
    expect(css).toMatch(
      /:root\[data-reduced-motion="true"\] \[data-composer-customize="1"\] \.composer-movable[\s\S]*?animation:\s*none;/,
    );
    expect(css).toMatch(
      /:root\[data-reduced-motion="true"\] \[data-composer-customize="1"\] \.composer-movable[\s\S]*?outline:\s*1\.5px dashed/,
    );
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\[data-composer-customize="1"\] \.composer-movable[\s\S]*?outline:\s*1\.5px dashed/,
    );
    // No movement left in either reduced-motion path, the system one and the
    // in-app one: an outline only, a lift for the held element, no frozen tilt.
    const paths = [
      blockOf("dashed outline so the movable set still reads as rearrangeable", "\n}\n:root[data-reduced-motion"),
      blockOf(':root[data-reduced-motion="true"] [data-composer-customize="1"] .composer-movable,', "/* Drop zones above/below"),
    ];
    for (const rules of paths) {
      expect(rules).not.toMatch(/transform:\s*rotate\(/);
      expect(rules).not.toMatch(/animation:\s*composer-movable-jiggle/);
      expect(rules).toMatch(/animation:\s*none;/);
      expect(rules).toMatch(/outline:\s*1\.5px dashed/);
      expect(rules).toMatch(/transform:\s*scale\(1\.04\);/);
      expect(rules).toMatch(/transform:\s*none;/);
    }
  });

  it("keeps the text field and Send outside the movable set", () => {
    expect(src).toMatch(/composer-movable/);
    // Send and the field are never wrapped by ComposerMovable in the shell/gallery.
    const shell = readFileSync(join(import.meta.dirname, "ComposerShell.tsx"), "utf8");
    expect(shell).not.toMatch(/ComposerMovable[^>]*>[\s\S]*data-composer-send/m);
    expect(shell).toMatch(/ComposerMovable key=\{id\} id=\{id\}/);
  });
});
