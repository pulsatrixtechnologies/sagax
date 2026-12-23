// @vitest-environment happy-dom
// Conversation cards that #10154 reworded: a dismissed key card leaves without
// an error, and the words that now read longer are never the part cut off.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StoreProvider, type Message } from "@/state/store";

vi.mock("mermaid", () => ({ default: { initialize: () => {}, render: async () => { throw new Error("no"); } } }));

const { SecretRequestCard } = await import("./SecretRequestCard");
const { StepRow } = await import("./StepRow");
const { MermaidDiagram } = await import("./ChatMarkdown");
const { ComposerAttachments } = await import("./ComposerAttachments");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const show = async (element: ReactElement) => {
  await act(async () => { root.render(createElement(StoreProvider, { children: element })); });
};
const card = (state: Record<string, unknown> = {}) => createElement(SecretRequestCard, {
  botId: "bot", threadId: "thread",
  message: {
    id: "secret", role: "bot", kind: "secret", at: 1,
    secret: { target: "customSecret", label: "Acme", description: "d", placeholder: "p", helpUrl: "", reason: "r", delivery: "ref", requestKey: "k", ...state },
  } as Message,
});

describe("conversation card layout", () => {
  it("removes a dismissed key card without an error", async () => {
    await show(card());
    await show(card({ dismissed: true }));
    expect(host.textContent).toBe("");
  });

  it("cuts the label of a stopped key card, never its state", async () => {
    await show(card({ stopped: true }));
    const state = [...host.querySelectorAll("span")].find((node) => node.textContent === " · Stopped");
    expect(state?.className).toContain("shrink-0");
  });

  it("keeps a settled card's status whole when asked", async () => {
    await show(createElement(StepRow, { label: "Team setup applied", target: "a long target", keepLabel: true }));
    expect(host.querySelector("[data-step-label]")?.className).toContain("shrink-0");
    await show(createElement(StepRow, { label: "Read a file", target: "a long target" }));
    expect(host.querySelector("[data-step-label]")?.className).not.toContain("shrink-0");
  });

  it("lets a failed file chip grow with its error", async () => {
    await show(createElement(ComposerAttachments, {
      items: [{ kind: "file", id: "f", name: "notes.txt", path: "/notes.txt", size: 3, uploadError: "upload failed" }],
      onRemove: () => {}, onAdd: () => {}, onNotice: () => {}, onDisplayInChatbox: () => {},
    } as never));
    const row = host.querySelector('[role="status"]')!.parentElement!.parentElement!;
    expect(row.className).toContain("min-h-[76px]");
    expect(row.className.split(" ")).not.toContain("h-[76px]");
  });

  it("wraps the diagram actions rather than cutting the title", async () => {
    await show(createElement(MermaidDiagram, { code: "flowchart LR\n  A-->B" }));
    const title = host.querySelector("span[title]")!;
    expect(title.className.split(" ")).toContain("shrink-0");
    expect(title.parentElement!.className.split(" ")).toContain("flex-wrap");
  });
});
