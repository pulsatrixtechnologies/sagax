// @vitest-environment happy-dom
// #10177: the tools of a message, of a player and of a diagram take the order
// the person gave them in Customize and leave when hidden, in every layout.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { savePositions } from "@/lib/compact-positions";
import { FollowUpComposer } from "@/lib/follow-up-composer";
import { followUpSuggestions } from "@/lib/follow-up-preference";
import { interfaceLayoutChoice, INTERFACE_LAYOUT_IDS } from "@/lib/interface-layout";
import { setLocale } from "@/lib/i18n";
import { hideInZone, moveInZone } from "@/lib/ui-layout/draft";
import { defaultUiLayout, setUiLayout } from "@/lib/ui-layout/preference";
import { MermaidDiagram } from "./ChatMarkdown";
import { RichTable, tableModelFromDelimited } from "./RichTable";
import { WidgetSuggestions } from "./widget/WidgetSuggestions";
import { CodeBlock } from "./CodeBlock";
import { ConfirmProvider } from "./ConfirmProvider";
import { MessageBar } from "./MessageBar";
import { UiCustomizeProvider } from "./ui-customize";
import { VideoPlayerWidget } from "./video/VideoPlayerWidget";

// A pending diagram exposes the real tools without needing a rendering frame.
vi.mock("@/lib/diagram-frame", () => ({ warmDiagramRenderer: () => {} }));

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

it.each([
  ["codeTools", "wrap", "Wrap long lines", createElement(CodeBlock, { code: "42", lang: "text" })],
  ["tableTools", "csv", "Copy as CSV", createElement(RichTable, { model: tableModelFromDelimited("Name,Count\nBlue,2")! })],
  ["diagramTools", "source", "Show diagram source", createElement(MermaidDiagram, { code: "graph TD; A-->B", pending: true, streaming: true })],
] as const)("hides the actual %s button in every layout (#10748)", async (zone, id, label, block) => {
  for (const layout of INTERFACE_LAYOUT_IDS) {
    await act(async () => {
      interfaceLayoutChoice.set(layout);
      setUiLayout(defaultUiLayout());
    });
    await show(block);
    const before = labels("button");
    expect(before, layout).toContain(label);
    await act(async () => setUiLayout(hideInZone(defaultUiLayout(), zone, id)));
    expect(labels("button"), layout).toEqual(before.filter(name => name !== label));
  }
});

it("aligns suggestions on the right and removes them when hidden (#10748)", async () => {
  const reply = { id: "reply", role: "bot", kind: "text", text: "Ready", at: 1 } as const;
  savePositions({ followUpSuggestions: "end" });
  await show(createElement(FollowUpComposer.Provider, { value: { replyId: reply.id, conversation: "demo", send: () => {} } },
    createElement(WidgetSuggestions, { reply: { ...reply, followUpSuggestions: ["Continue"] } })));
  const group = host.querySelector('[role="group"]')!;
  expect(group.textContent).toContain("Continue");
  expect([...group.classList]).toEqual(expect.arrayContaining(["justify-end", "max-sm:items-end"]));
  await act(async () => savePositions({ followUpSuggestions: "hidden" }));
  expect(host.textContent).not.toContain("Continue");
  expect(host.querySelector('[role="group"]')).toBeNull();
});

it("writes the suggestions' own switch, never a second one", () => {
  savePositions({ followUpSuggestions: "hidden" });
  expect(followUpSuggestions.get()).toBe("off");
  savePositions({ followUpSuggestions: "end" });
  expect(followUpSuggestions.get()).toBe("on");
});
