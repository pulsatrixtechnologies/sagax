// @vitest-environment happy-dom
// D-20261209-004: the live bubble gains the phases a bot declared for a piece
// of writing, and nothing else. An ordinary reply keeps today's bubble; the
// phases show only what is known (the bot's states, a duration seen from start
// to end, the words received), never a bar or a percentage; they go with the
// turn, leaving the plain answer.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { clearWritingLive, resetWritingLive, setWritingLive } from "@/lib/writing-live";
import { StreamingPreview } from "@/state/store";
import { LiveReply } from "./LiveReply";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const THREAD = "th_writing";
const TEXT = "Dear team, this is the first paragraph of the update.\n\nAnd a second one follows.";
let host: HTMLDivElement;
let root: Root;

function draw(streaming: Record<string, string> = { [THREAD]: TEXT }) {
  act(() => root.render(createElement(StreamingPreview, { streaming }, createElement(LiveReply, { threadId: THREAD, botId: "b1" }))));
}

beforeEach(() => {
  resetWritingLive();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  resetWritingLive();
});

describe("LiveReply with declared writing phases", () => {
  it("adds nothing to an ordinary reply", () => {
    draw();
    expect(host.querySelector("[data-live-reply]")).toBeTruthy();
    expect(host.querySelector("[data-live-writing]")).toBeNull();
  });

  it("shows the declared phases, the measured duration and the words received", () => {
    draw();
    act(() => setWritingLive(THREAD, [
      { label: "Outline", state: "done", durationMs: 12_000 },
      { label: "Draft", state: "active" },
      { label: "Polish", state: "waiting" },
    ]));
    const card = host.querySelector("[data-live-writing]")!;
    expect(card).toBeTruthy();
    expect([...card.querySelectorAll("li")].map((li) => li.getAttribute("data-phase-state"))).toEqual(["done", "active", "waiting"]);
    expect(card.querySelectorAll("li")[0]!.textContent).toContain("12s");
    // the figures that are not measured are not drawn
    expect(card.querySelectorAll("li")[2]!.textContent).not.toMatch(/\d/);
    expect(card.querySelector("[role='progressbar'], progress")).toBeNull();
    expect(card.textContent).not.toContain("%");
    // 15 words in the text received so far
    expect(card.querySelector("[data-writing-words]")!.textContent).toBe("Words written: 15");
    // the words still sit under the phases, in the same bubble
    expect(host.querySelector("[data-chat-bubble]")!.textContent).toContain("first paragraph");
    expect(host.querySelectorAll("[data-live-reply]").length).toBe(1);
  });

  it("does not show a duration for a phase that was not seen from start to end", () => {
    draw();
    act(() => setWritingLive(THREAD, [{ label: "Draft", state: "done" }, { label: "Polish", state: "active" }]));
    expect(host.querySelectorAll("[data-live-writing] li")[0]!.textContent).not.toMatch(/\d/);
  });

  it("leaves the plain bubble when the turn ends", () => {
    draw();
    act(() => setWritingLive(THREAD, [{ label: "Draft", state: "active" }, { label: "Polish", state: "waiting" }]));
    expect(host.querySelector("[data-live-writing]")).toBeTruthy();
    act(() => clearWritingLive(THREAD));
    expect(host.querySelector("[data-live-writing]")).toBeNull();
    expect(host.querySelector("[data-chat-bubble]")!.textContent).toContain("first paragraph");
  });

  it("does not draw another conversation's phases", () => {
    draw();
    act(() => setWritingLive("th_other", [{ label: "Draft", state: "active" }, { label: "Polish", state: "waiting" }]));
    expect(host.querySelector("[data-live-writing]")).toBeNull();
  });
});
