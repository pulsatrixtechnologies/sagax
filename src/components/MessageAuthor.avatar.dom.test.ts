// @vitest-environment happy-dom
// PersonAvatar motion (My profile v2, lot 8 [M-20261207-056]): the animated file plays on the profile and on hover,
// and stays a still image otherwise, including under reduced motion.
import { createElement, type ComponentProps } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { resetAchievementsForTests } from "@/lib/achievements";
import { resetPublicAchievementsForTests } from "@/lib/public-achievements";
import { PersonAvatar } from "./MessageAuthor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GIF = "/api/attachments/wave.gif";
const STILL = "/api/people/pr_sam/avatar";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function mount(props: ComponentProps<typeof PersonAvatar>) {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => { root?.render(createElement(PersonAvatar, props)); });
  return container;
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  document.documentElement.removeAttribute("data-reduced-motion");
  resetAchievementsForTests();
  resetPublicAchievementsForTests();
});

const source = () => container?.querySelector<HTMLImageElement>("[data-avatar-source]");

describe("PersonAvatar motion", () => {
  it("plays on the profile and stays still until the pointer is over the face", () => {
    mount({ avatarUrl: STILL, initials: "SR", size: 40, motion: "profile", animatedUrl: GIF });
    expect(source()?.getAttribute("data-avatar-source")).toBe("animated");
    expect(source()?.getAttribute("src")).toBe(GIF);
    act(() => root?.render(createElement(PersonAvatar, { avatarUrl: STILL, initials: "SR", size: 40, animatedUrl: GIF })));
    expect(source()?.getAttribute("data-avatar-source")).toBe("still");
    act(() => { source()?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true })); });
    expect(source()?.getAttribute("data-avatar-source")).toBe("animated");
    act(() => { source()?.dispatchEvent(new PointerEvent("pointerout", { bubbles: true })); });
    expect(source()?.getAttribute("data-avatar-source")).toBe("still");
  });

  it("stays still when the switch is off, motion is still, or reduced motion is on", () => {
    mount({ avatarUrl: STILL, initials: "SR", motion: "profile", animatedUrl: GIF, animate: false });
    expect(source()?.getAttribute("data-avatar-source")).toBe("still");
    act(() => root?.render(createElement(PersonAvatar, { avatarUrl: STILL, initials: "SR", motion: "still", animatedUrl: GIF })));
    expect(source()?.getAttribute("src")).toBe(STILL);
    document.documentElement.dataset.reducedMotion = "true";
    act(() => root?.render(createElement(PersonAvatar, { avatarUrl: STILL, initials: "SR", motion: "profile", animatedUrl: GIF })));
    expect(source()?.getAttribute("data-avatar-source")).toBe("still");
  });

  it("draws initials when there is no still, and a colleague's animation only once the pointer arrives", () => {
    mount({ initials: "SR", motion: "profile", animatedUrl: GIF });
    expect(container?.querySelector("img")?.getAttribute("data-avatar-source")).toBe("animated");
    resetPublicAchievementsForTests({ pr_sam: { points: 1, level: 1, unlocked: [], card: { avatar: { animatedUrl: GIF } } } });
    act(() => root?.render(createElement(PersonAvatar, { avatarUrl: STILL, initials: "SR", presenceId: "pr_sam" })));
    expect(source()?.getAttribute("data-avatar-source")).toBe("still");
    act(() => { source()?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true })); });
    expect(source()?.getAttribute("src")).toBe(GIF);
  });
});
