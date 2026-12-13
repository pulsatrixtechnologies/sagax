// @vitest-environment happy-dom
// #6319 (D-20261204-019): one opening motion for the bot panel and the bot
// page. The root carries `data-open-motion` while its opening animations run
// and drops it once they end, so a tab opened afterwards never replays the
// entrance; nothing waits under reduced motion (no animation runs).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OPEN_MOTION_ANIMATIONS, openMotionAnimations, useOpenMotion, type OpenMotionKind } from "./open-motion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let setTab: ((tab: string) => void) | null = null;
function Surface({ kind, opening }: { kind: OpenMotionKind; opening?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const [tab, choose] = useState("general");
  setTab = choose;
  const motion = useOpenMotion(ref, kind, opening);
  return createElement("main", { ref, ...motion }, createElement("div", { "data-open-motion-cascade": "" }, createElement("div", { key: tab, "data-tab": tab })));
}

let root: Root | null = null;
let host: HTMLElement | null = null;
const proto = HTMLElement.prototype as { getAnimations?: unknown };
const own = Object.getOwnPropertyDescriptor(proto, "getAnimations");
const stubAnimations = (list: () => unknown[]) => { proto.getAnimations = list; };
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  vi.restoreAllMocks();
  if (own) Object.defineProperty(proto, "getAnimations", own);
  else delete proto.getAnimations;
});
function draw(kind: OpenMotionKind, opening?: boolean) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(createElement(Surface, { kind, opening })));
  return host.querySelector("main")!;
}

function fakeAnimation(name: string) {
  let finish!: () => void;
  const finished = new Promise<void>((done) => { finish = done; });
  return { animation: { animationName: name, finished } as unknown as Animation, finish };
}

describe("useOpenMotion (#6319)", () => {
  it("holds the attribute while the opening runs, then drops it, and a later tab does not bring it back", async () => {
    const motion = fakeAnimation("pop-in");
    const other = fakeAnimation("mascot-idle");
    const getAnimations = vi.fn(() => [motion.animation, other.animation]);
    stubAnimations(getAnimations);
    const main = draw("page");
    expect(main.getAttribute("data-open-motion")).toBe("page");
    expect(getAnimations).toHaveBeenCalledWith({ subtree: true });
    // a mascot's own loop is not the opening: only the opening is waited on
    await act(async () => { motion.finish(); await Promise.resolve(); await Promise.resolve(); });
    expect(main.hasAttribute("data-open-motion")).toBe(false);
    act(() => setTab?.("outcomes"));
    expect(main.querySelector("[data-tab]")?.getAttribute("data-tab")).toBe("outcomes");
    expect(main.hasAttribute("data-open-motion")).toBe(false);
  });

  it("drops the attribute at once when no opening animation runs (reduced motion)", () => {
    stubAnimations(() => []);
    const main = draw("sheet");
    expect(main.hasAttribute("data-open-motion")).toBe(false);
  });

  it("plays nothing when the surface is not opening (a bot switch in an open panel, #5228)", () => {
    stubAnimations(() => [fakeAnimation("open-motion-sheet").animation]);
    const main = draw("sheet", false);
    expect(main.hasAttribute("data-open-motion")).toBe(false);
  });

  it("keeps only the opening's own animations, by their exact names", () => {
    const element = document.createElement("div");
    (element as { getAnimations?: unknown }).getAnimations = () => [
      { animationName: "rise" },
      { animationName: "open-motion-sheet" },
      { animationName: "owl-fx-rise" },
      { animationName: "pop-out" },
      { animationName: "status-pulse" },
      {},
    ];
    expect(openMotionAnimations(element).map((animation) => (animation as { animationName?: string }).animationName)).toEqual(["rise", "open-motion-sheet"]);
  });
});

describe("the opening's stylesheet (#6319)", () => {
  const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
  const motion = css.slice(css.indexOf("@keyframes open-motion-sheet"), css.indexOf("@keyframes workspace-in"));

  it("defines the spring slide, its curve on the element, and reuses the app's fade, zoom and rise", () => {
    expect(motion).toMatch(/@keyframes open-motion-sheet[^}]*translateX\(var\(--open-motion-sheet-from/);
    // a light overshoot past its place, then settled
    expect(motion).toMatch(/68% \{ transform: translateX\(-4px\); \}/);
    // the spring's curve drives each leg from the element's animation
    // on the scale (M-20261210-020): the sheet and the page on `enter`, the fade on `micro`
    expect(motion).toContain("animation: open-motion-sheet var(--transition-duration-enter) var(--ease-spring-out) both, card-fade-in var(--transition-duration-micro)");
    expect(motion).toContain("animation: pop-in var(--transition-duration-enter)");
    // the shared keyframes, not a copy of them
    expect(css).toMatch(/@keyframes pop-in \{\s*from \{ transform: scale\(0\.98\); opacity: 0; \}/);
    expect(css).toMatch(/@keyframes card-fade-in \{\s*from \{ opacity: 0; \}/);
    expect(css).toMatch(/@keyframes rise \{\s*from \{ transform: translateY\(10px\); opacity: 0; \}/);
    expect(css.match(/@keyframes open-motion-[\w-]+/g)).toEqual(["@keyframes open-motion-sheet"]);
  });

  it("the hook waits on exactly the keyframes the opening plays", () => {
    const played = [...motion.matchAll(/animation: ([^;]+);/g)]
      .flatMap((match) => match[1]!.split(","))
      .map((part) => part.trim().split(/\s+/)[0]!)
      .filter((name) => name !== "none");
    expect([...new Set(played)].sort()).toEqual([...OPEN_MOTION_ANIMATIONS].sort());
    for (const name of OPEN_MOTION_ANIMATIONS) expect(css).toContain(`@keyframes ${name} {`);
  });

  it("animates only when the person allows motion, by the system setting and the in-app switch", () => {
    const allowed = motion.slice(motion.indexOf("@media (prefers-reduced-motion: no-preference)"));
    expect(allowed.length).toBeGreaterThan(0);
    const animated = [...motion.matchAll(/animation: (open-motion-sheet|pop-in|rise) /g)].map((match) => match.index!);
    expect(animated.length).toBeGreaterThanOrEqual(3);
    const gate = motion.indexOf("@media (prefers-reduced-motion: no-preference)");
    for (const at of animated) expect(at).toBeGreaterThan(gate);
    for (const rule of allowed.match(/^\s+:root[^{]*\{/gm) ?? []) expect(rule).toContain(':root:not([data-reduced-motion="true"])');
  });

  it("is in place by about 350ms: the last rise starts at 150ms and lasts `ui` (200ms)", () => {
    expect(motion).toContain("animation: rise var(--transition-duration-ui)");
    expect(motion).toContain("calc(30ms + 20ms * min(var(--open-motion-at) + var(--open-motion-i), 6))");
    expect(motion).toMatch(/open-motion-sheet var\(--transition-duration-enter\)/);
  });

  it("both surfaces share it: the panel and the page use the one hook", () => {
    const panel = readFileSync(resolve(process.cwd(), "src/components/BotSettingsDialog.tsx"), "utf8");
    const page = readFileSync(resolve(process.cwd(), "src/components/bot-profile/BotProfilePage.tsx"), "utf8");
    expect(panel).toMatch(/useOpenMotion\(dialogRef, "sheet", entrance\)/);
    expect(panel).toContain("data-open-motion-cascade=\"\"");
    expect(panel).toContain("data-open-motion-still=\"\"");
    expect(page).toMatch(/useOpenMotion\(rootRef, "page"\)/);
    expect(page).toContain("data-open-motion-cascade=\"\"");
  });
});
