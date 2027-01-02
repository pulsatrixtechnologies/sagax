// @vitest-environment happy-dom
// A reply drawn as it is written (LiveReply): the deltas a streaming engine
// sends (the fake Claude CLI's text_delta frames, merged per frame by the
// store's buffer) grow the bubble when "Show replies as they are written" is
// on; off, nothing shows until the settled reply arrives; half-written
// Markdown (an open code fence, a table missing its last cell) never breaks
// the bubble.
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { resetLivePace } from "@/lib/stream-pacer";
import { setStreamReplies, STREAM_REPLIES_KEY } from "@/lib/stream-replies-preference";
import { createStreamDeltaBuffer, StreamingPreview } from "@/state/store";
import { LiveReply } from "./LiveReply";
import { TurnPresence } from "./TurnPresence";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const THREAD = "th_live";
/** What the fake CLI streams, one text_delta each. */
const DELTAS = [
  "Voici ", "le plan.\n\n", "| Étape | Durée |\n", "|---|---|\n", "| Tests | 2 h", " |\n\n",
  "```ts\n", "const x = 1;\n", "\nconst y", " = 2;\n", "```\n\n", "- un\n", "- deux",
];

let host: HTMLDivElement;
let root: Root;
let streaming: Record<string, string> = {};

function draw(extra?: Partial<ComponentProps<typeof LiveReply>>) {
  act(() => root.render(createElement(StreamingPreview, { streaming },
    createElement(LiveReply, { threadId: THREAD, botId: "b1", ...extra }),
    createElement(TurnPresence, { bot: { name: "Wren", color: "orange" }, visible: true, streamThreadId: THREAD, seed: "s" }),
  )));
}

/** Feed the deltas through the store's per-frame buffer, flushing after each. */
function* stream(): Generator<string> {
  const buffer = createStreamDeltaBuffer((entries) => {
    for (const [threadId, delta] of entries) streaming = { ...streaming, [threadId]: (streaming[threadId] ?? "") + delta.text };
  });
  for (const delta of DELTAS) {
    buffer.push(THREAD, "assistant_text", delta);
    buffer.flush();
    yield streaming[THREAD]!;
  }
  buffer.dispose();
}

const bubble = () => host.querySelector("[data-live-reply]");

beforeEach(() => {
  localStorage.removeItem(STREAM_REPLIES_KEY);
  streaming = {};
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("LiveReply", () => {
  it.each(["sagax", "grok", "claude", "dots"] as const)("reserves a known rich block before pacing reaches it in %s", (layout) => {
    act(() => interfaceLayoutChoice.set(layout));
    try {
      for (const kind of ["chart", "mermaid"]) {
        resetLivePace();
        streaming = { [THREAD]: "The next steps. ".repeat(20) + "\n\n```" + kind + "\n" };
        draw();
        const reply = bubble()!.querySelector("[data-chat-bubble]")!;
        expect(reply.textContent).not.toContain("The next steps. ".repeat(20));
        expect(reply.className).toContain("w-full");
      }
    } finally {
      act(() => interfaceLayoutChoice.set("sagax"));
      resetLivePace();
    }
  });

  it("opens a late chart from the last painted prose box without resizing the plot", () => {
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    let observe: ResizeObserverCallback | undefined;
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: ResizeObserverCallback) { observe = callback; }
      observe() {}
      disconnect() {}
    });
    try {
      resetLivePace();
      streaming = { [THREAD]: "Here." };
      draw();
      const reply = bubble()!.querySelector<HTMLElement>("[data-chat-bubble]")!;
      Object.defineProperties(reply, { animate: { value: animate }, offsetWidth: { value: 360 }, offsetHeight: { value: 240 } });
      observe?.([{ borderBoxSize: [{ inlineSize: 120, blockSize: 40 }] } as unknown as ResizeObserverEntry], {} as ResizeObserver);
      streaming = { [THREAD]: "Here.\n\n```chart\n" };
      draw();
      expect(animate).toHaveBeenCalledWith([
        expect.objectContaining({ maxHeight: "40px", clipPath: "inset(0 240px 0 0 round 18px)" }),
        expect.objectContaining({ maxHeight: "240px" }),
      ], expect.objectContaining({ duration: 320 }));
    } finally {
      vi.unstubAllGlobals();
      resetLivePace();
    }
  });

  it("gives every block the reading width from the first chart or table, as the settled reply does (#10845)", () => {
    resetLivePace();
    streaming = { [THREAD]: "```mermaid\nflowchart LR\n  A-->B\n```\n\nHere.\n" };
    draw();
    const around = () => [...bubble()!.querySelectorAll(".chat-md")].map((block) => block.parentElement!.parentElement!.closest(".chat-wide") !== null);
    expect(around().length).toBeGreaterThan(0);
    expect(around()).not.toContain(true);
    resetLivePace();
    streaming = { [THREAD]: "```chart\n" };
    draw();
    expect(around().length).toBeGreaterThan(0);
    expect(around()).not.toContain(false);
    streaming = { [THREAD]: `${streaming[THREAD]}\n| A | B |\n| --- | --- |\n| 1 | 2 |\n` };
    draw();
    expect(around()).not.toContain(false);
    resetLivePace();
  });

  it("opens the bubble with a table, not after its rule is written (#10845)", () => {
    resetLivePace();
    streaming = { [THREAD]: "| Team | Open | Closed |\n| --- " };
    draw();
    expect(bubble()!.querySelector("table")).not.toBeNull();
    expect(bubble()!.querySelector("[data-chat-bubble]")!.className).toContain("w-full");
    expect(bubble()!.querySelector(".chat-md")!.parentElement!.parentElement!.closest(".chat-wide")).not.toBeNull();
    resetLivePace();
  });

  it("reserves the speak control's width so the reply does not narrow when it lands (#10178)", () => {
    resetLivePace();
    act(() => interfaceLayoutChoice.set("sagax"));
    streaming = { [THREAD]: "```mermaid\nflowchart LR\n  A-->B\n```" };
    draw();
    const wide = bubble()!.querySelector("[data-chat-bubble]")!;
    expect(wide.className).toContain("calc(100%-108px)");
    expect(wide.className).not.toContain("82px");

    resetLivePace();
    streaming = { [THREAD]: "A short prose reply." };
    draw();
    const fit = bubble()!.querySelector("[data-chat-bubble]")!;
    expect(fit.className).toContain("w-fit");
    expect(fit.className).toContain("calc(100%-108px)");

    resetLivePace();
    act(() => interfaceLayoutChoice.set("claude"));
    streaming = { [THREAD]: "A short prose reply." };
    draw();
    const beneath = bubble()!.querySelector("[data-chat-bubble]")!;
    expect(beneath.className).toContain("82px");
    expect(beneath.className).not.toContain("108px");

    resetLivePace();
    streaming = { [THREAD]: "```mermaid\nflowchart LR\n  A-->B\n```" };
    draw({ room: true });
    const roomWide = bubble()!.querySelector("[data-chat-bubble]")!;
    expect(roomWide.className).toContain("calc(100%-108px)");
    act(() => interfaceLayoutChoice.set("sagax"));
    resetLivePace();
  });

  it("is on by default and grows with every delta, partial Markdown included", () => {
    const lengths: number[] = [];
    let opened = false;
    for (const text of stream()) {
      draw();
      // #3696: the first short words are written in the working line; the
      // bubble opens once the text grows past it, and then stays
      if (!bubble()) {
        expect(opened).toBe(false);
        expect(host.querySelector("[data-presence-phrase]")?.textContent).toContain(text.trim());
        continue;
      }
      opened = true;
      lengths.push(bubble()!.textContent!.length);
      // the words are on screen: no "Typing…" line under them
      expect(host.querySelector(".turn-presence")).toBeNull();
    }
    expect(opened).toBe(true);
    // it grew, frame after frame
    expect(lengths.at(-1)).toBeGreaterThan(lengths[0]!);
    expect(new Set(lengths).size).toBeGreaterThan(DELTAS.length / 3);
    const html = bubble()!.innerHTML;
    expect(html).toContain("<table");
    expect(html).toContain("<li");
    expect(bubble()!.textContent).toContain("const y = 2;");
  });

  it("keeps local citations as text in a streaming room and keeps web links usable", () => {
    // A reply longer than one steady chunk is revealed in pieces. This case
    // waits until the piece that holds the citation, then checks the link.
    const path = "/work/reports/weekly.pdf";
    const picture = "/work/reports/weekly.png";
    const reveal = vi.fn(async () => "shown");
    const frames: FrameRequestCallback[] = [];
    let stamp = 0;
    vi.stubGlobal("ogb", { platform: "darwin", revealInFolder: reveal });
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    });
    vi.stubGlobal("performance", { now: () => stamp });
    try {
      resetLivePace();
      streaming = { [THREAD]: "Read " + path + ", `" + path + "`, [report](file://" + path + "), "
        + "![chart](" + picture + ") and [website](https://example.test/report)." };
      draw({ room: true });
      let guard = 0;
      while (!bubble()?.querySelector("a[href='https://example.test/report']") && guard < 80) {
        const pending = frames.splice(0);
        stamp += 16;
        act(() => {
          for (const cb of pending) cb(stamp);
        });
        guard += 1;
      }
      const room = bubble()!;
      expect(room.textContent).toContain(path);
      expect(room.textContent).toContain("report");
      expect(room.textContent).toContain("chart");
      expect(room.querySelector("a[href='https://example.test/report']")).toBeTruthy();
      expect(room.querySelector("button, img")).toBeNull();

      // The legacy direct-chat reveal remains available, even for a memoized block.
      draw({ room: false });
      const button = bubble()!.querySelector<HTMLButtonElement>('button[title="' + path + '"]');
      expect(button).toBeTruthy();
      act(() => button!.click());
      expect(reveal).toHaveBeenCalledWith(path);
      draw({ room: true });
      expect(bubble()!.querySelector("button, img")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps an open code fence readable as code", () => {
    streaming = { [THREAD]: "Le code :\n\n```python\ndef f():\n    return" };
    draw();
    expect(bubble()!.querySelector("pre, code")).not.toBeNull();
    expect(bubble()!.textContent).toContain("def f():");
    expect(bubble()!.textContent).not.toContain("```");
  });

  it("shows nothing when the setting is off: the reply comes whole", () => {
    setStreamReplies(false);
    for (const _text of stream()) {
      draw();
      expect(bubble()).toBeNull();
    }
    // the working line stays instead
    expect(host.querySelector(".turn-presence")).not.toBeNull();
  });

  it("follows a change made elsewhere (another window, a bot) live", () => {
    streaming = { [THREAD]: "Bonjour.\n\nVoici le plan de la semaine." };
    draw();
    expect(bubble()).not.toBeNull();
    act(() => {
      localStorage.setItem(STREAM_REPLIES_KEY, "off");
      window.dispatchEvent(new StorageEvent("storage", { key: STREAM_REPLIES_KEY }));
    });
    expect(bubble()).toBeNull();
  });

  it("marks the reply as drawn live, and draws nothing on a call or without text", () => {
    const shownRef = { current: false };
    draw({ shownRef });
    expect(shownRef.current).toBe(false);
    // #4437: a short text is a bubble from its first word too
    streaming = { [THREAD]: "Oui." };
    draw({ shownRef });
    expect(shownRef.current).toBe(true);
    expect(bubble()?.textContent).toContain("Oui.");
    draw({ hidden: true });
    expect(bubble()).toBeNull();
    for (const internal of ["<SYSTEM_MESSAGE>internal", "[What Scout"]) {
      streaming = { [THREAD]: internal };
      draw();
      expect(bubble()).toBeNull();
    }
  });
});
