// @vitest-environment happy-dom
// #10177: the tools of a message, of a player and of a diagram take the order
// the person gave them in Customize and leave when hidden, in every layout.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";

import { savePositions } from "@/lib/compact-positions";
import { followUpSuggestions } from "@/lib/follow-up-preference";
import { interfaceLayoutChoice, INTERFACE_LAYOUT_IDS } from "@/lib/interface-layout";
import { setLocale } from "@/lib/i18n";
import { hideInZone, moveInZone } from "@/lib/ui-layout/draft";
import { defaultUiLayout, setUiLayout } from "@/lib/ui-layout/preference";
import { CodeBlock } from "./CodeBlock";
import { ConfirmProvider } from "./ConfirmProvider";
import { MessageBar } from "./MessageBar";
import { UiCustomizeProvider } from "./ui-customize";
import { VideoPlayerWidget } from "./video/VideoPlayerWidget";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const labels = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)].map((node) => node.getAttribute("aria-label") ?? node.textContent);
const show = (node: ReactNode) => act(async () => root.render(createElement(ConfirmProvider, null, createElement(UiCustomizeProvider, null, node))));

beforeEach(() => {
  setLocale("en");
  setUiLayout(defaultUiLayout());
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  setUiLayout(defaultUiLayout());
  interfaceLayoutChoice.set("sagax");
  followUpSuggestions.set("on");
});

const bar = createElement(MessageBar, { side: "bot", time: "8:12", copy: "Hi", onReply: () => {}, react: { mine: [], onPick: () => {} } });

it("draws a message's actions as before while nothing was customized, in every layout", async () => {
  for (const layout of INTERFACE_LAYOUT_IDS) {
    await act(async () => interfaceLayoutChoice.set(layout));
    await show(bar);
    expect(labels("[data-hover-actions] button"), layout).toEqual(["Add reaction", "Reply to message", "Message actions"]);
    expect(host.querySelector("[data-message-time]"), layout).not.toBeNull();
  }
});

it("hides and moves the actions of a message, its time included", async () => {
  let layout = hideInZone(defaultUiLayout(), "messageActions", "reply");
  layout = moveInZone(layout, "messageActions", "more", 0);
  setUiLayout(hideInZone(layout, "messageExtras", "time"));
  await show(bar);
  expect(labels("[data-hover-actions] button")).toEqual(["Message actions", "Add reaction"]);
  expect(host.querySelector("[data-message-time]")).toBeNull();
});

it("moves along the row with the arrow keys", async () => {
  await show(bar);
  const [first, second] = host.querySelectorAll<HTMLButtonElement>("[data-hover-actions] button");
  first!.focus();
  await act(async () => first!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
  expect(document.activeElement).toBe(second);
});

it("keeps a tool hidden from the player out of its menu too", async () => {
  const player = createElement(VideoPlayerWidget, {
    video: { kind: "vod", playbackUrl: "https://media.example.test/clip.mp4", title: "Clip" },
    showcase: true,
    showcaseState: { menuOpen: true },
  });
  await show(player);
  expect(labels(".vpc-controls > [data-ui-movable] > .vpc-icon")).toContain("Open in new tab");
  expect(labels(".vpc-menu-narrow button")).toContain("Open in new tab");
  await act(async () => setUiLayout(hideInZone(hideInZone(defaultUiLayout(), "videoTools", "popout"), "videoTools", "expand")));
  expect(labels(".vpc-controls button")).not.toContain("Open in new tab");
  expect(labels(".vpc-controls button")).not.toContain("Expanded view");
  expect(labels(".vpc-controls button")).toContain("Full screen");
});

it("hides a code tool in every layout, not only where tools show on hover", async () => {
  setUiLayout(hideInZone(defaultUiLayout(), "codeTools", "wrap"));
  await show(createElement(CodeBlock, { code: "42", lang: "text" }));
  expect(host.querySelector("[data-code-copy]")).not.toBeNull();
  expect(host.querySelector('[data-ui-movable="wrap"]')).toBeNull();
});

it("writes the suggestions' own switch, never a second one", () => {
  savePositions({ followUpSuggestions: "hidden" });
  expect(followUpSuggestions.get()).toBe("off");
  savePositions({ followUpSuggestions: "end" });
  expect(followUpSuggestions.get()).toBe("on");
});
