// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PANEL_LABEL } from "@/lib/grouped-card";
import { UnfinishedWork } from "./UnfinishedWork";

it("expands only one job and keeps Open separate from Restart and Resume", async () => {
  const rootNode = document.createElement("div");
  const root = createRoot(rootNode);
  const work = ["Sort", "Compare"].map((title, i) => ({
    id: String(i), title, threadId: "conversation", failedAt: Date.now(),
    steps: [{ step: 1, label: "Read", status: "done" }, { step: 2, label: title, status: "failed" }],
  }));
  const fetcher = vi.fn(async () => Response.json({ work }));
  vi.stubGlobal("fetch", fetcher);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const open = vi.fn();
  try {
    await act(async () => root.render(createElement(UnfinishedWork, { botId: "bot", onOpen: open })));
    const heading = rootNode.querySelector("h2, h3")!;
    expect(heading.textContent).toContain("Interrupted runs");
    expect.soft(heading.querySelector("svg")).toBeNull();
    expect.soft(heading.matches("h3")).toBe(true);
    expect.soft(Array.from(heading.classList)).toEqual(expect.arrayContaining(PANEL_LABEL.split(" ")));
    expect(heading.querySelector(".ml-auto")?.textContent).toBe("2");
    const click = async (selector: string) => act(async () => rootNode.querySelector<HTMLButtonElement>(selector)!.click());
    expect(rootNode.querySelectorAll("ol li")).toHaveLength(2);
    await click('[aria-expanded="false"]');
    expect(rootNode.querySelectorAll('[aria-expanded="true"]')).toHaveLength(1);
    expect(rootNode.querySelector("ol")?.textContent).toBe("ReadCompare");
    expect(Array.from(rootNode.querySelectorAll("[data-work-action]"), (button) => button.textContent)).toEqual(["Open", "Restart", "Resume"]);
    await click('[data-work-action="open"]');
    expect(open).toHaveBeenCalledWith("conversation");
    expect(fetcher).toHaveBeenCalledTimes(1);
    await click('[data-work-action="resume"]');
    expect(fetcher).toHaveBeenCalledWith("/api/bots/bot/messages", expect.objectContaining({ body: expect.stringContaining('"action":"resume"') }));
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("takes no place in the panel while nothing is interrupted (#11355)", async () => {
  const rootNode = document.createElement("div");
  const root = createRoot(rootNode);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ work: [] })));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    await act(async () => root.render(createElement(UnfinishedWork, { botId: "bot", onOpen: () => {} })));
    await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
    expect(rootNode.innerHTML).toBe("");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
