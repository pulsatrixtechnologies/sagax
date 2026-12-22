// @vitest-environment happy-dom
// The presence tail: the bot's activity line while it works, typing once the
// thread's answer text streams, gone once the reply settles.
import { act, createElement, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StreamingPreview } from "@/state/store";
import { PHRASE_HOLD_MS } from "./BotActivityIndicator";
import { TurnPresence } from "./TurnPresence";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = { name: "Pepper", color: "blue" as const };
const seed = "bot:thread:1";

let host: HTMLDivElement;
let root: Root;

function render(props: Record<string, unknown>) {
  act(() => root.render(createElement(TurnPresence, { bot, visible: true, seed, ...props })));
}

const phrase = () => host.querySelector("[data-presence-phrase]")?.textContent;
const mode = () => host.querySelector("[data-bot-activity]")?.getAttribute("data-bot-activity");

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("TurnPresence", () => {
  it("thinks with its own phrases on a plain thinking step", () => {
    render({ phrases: ["Thinking"], phase: "chat.activity.thinking" });
    expect(mode()).toBe("thinking");
    expect(phrase()).toBe("Thinking it over");
  });

  it("starts a tool step at its plain label and keeps a single phrase steady", () => {
    render({ phrases: ["Running the test suite"], phase: "spoken" });
    act(() => void vi.advanceTimersByTime(PHRASE_HOLD_MS * 10));
    expect(phrase()).toBe("Running the test suite");
  });

  it("types while answer text streams", () => {
    render({ typing: true });
    expect(mode()).toBe("typing");
    expect(phrase()).toBe("Typing…");
  });

  it("leaves at once when the reply hands over, after a fade otherwise", () => {
    render({ answering: true });
    render({ visible: false, answering: true });
    expect(host.querySelector(".turn-presence")).toBeNull();
    render({ visible: true, answering: false });
    render({ visible: false });
    expect(host.querySelector(".turn-mascot-out")).not.toBeNull();
    act(() => void vi.advanceTimersByTime(280));
    expect(host.querySelector(".turn-presence")).toBeNull();
  });

  it("is drawn in the commit that makes it visible, not a frame later", () => {
    // each render's markup, read in a layout effect: what the first paint after that render shows
    const painted: boolean[] = [];
    function Paints({ visible }: { visible: boolean }) {
      useLayoutEffect(() => { painted.push(host.querySelector("[data-bot-activity]") !== null); });
      return createElement(TurnPresence, { bot, visible, seed });
    }
    act(() => root.render(createElement(Paints, { visible: false })));
    act(() => root.render(createElement(Paints, { visible: true })));
    expect(painted).toEqual([false, true]);
    expect(host.querySelector(".turn-mascot-in")).not.toBeNull();
    // gone, then back before its fade ended: it enters again rather than staying on its way out
    act(() => root.render(createElement(Paints, { visible: false })));
    act(() => void vi.advanceTimersByTime(400));
    act(() => root.render(createElement(Paints, { visible: true })));
    expect(painted.at(-1)).toBe(true);
    expect(host.querySelector(".turn-mascot-out")).toBeNull();
  });

  it("counts elapsed time from the turn's start and keeps ticking", () => {
    const since = Date.now() - 13_000;
    render({ since });
    expect(host.querySelector(".turn-presence .tabular-nums")?.textContent).toBe("13s");
    act(() => void vi.advanceTimersByTime(2_000));
    expect(host.querySelector(".turn-presence .tabular-nums")?.textContent).toBe("15s");
  });

  it("hides the elapsed readout once the reply is settling", () => {
    render({ since: Date.now() - 13_000, answering: true });
    expect(host.querySelector(".tabular-nums")).toBeNull();
  });

  // D-20261204-015: the chat bar's Stop moved to this line
  it("holds the small Stop, shown on hover or keyboard focus and always on a touch screen", () => {
    const onStop = vi.fn();
    render({ since: Date.now() - 8_000, onStop });
    const stop = host.querySelector<HTMLButtonElement>("[data-turn-stop]")!;
    expect(stop).not.toBeNull();
    expect(stop.getAttribute("aria-label")).toBe("Stop this turn");
    expect(stop.getAttribute("title")).toBe("Stop");
    // beside the phrase and the timer, never inside the live region
    expect(stop.closest("[role=status]")).toBeNull();
    const row = stop.parentElement!;
    expect(row.contains(host.querySelector("[data-bot-activity]"))).toBe(true);
    // the dock above the bar lets no pointer through: the line takes it
    expect(row.className).toContain("group/turn");
    expect(row.className).toContain("pointer-events-auto");
    for (const reveal of ["opacity-0", "group-hover/turn:opacity-100", "group-focus-within/turn:opacity-100", "focus-visible:opacity-100", "touch:opacity-100"]) {
      expect(stop.className.split(" ")).toContain(reveal);
    }
    act(() => stop.click());
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("draws no Stop where the person cannot stop the turn, nor on a line leaving", () => {
    render({});
    expect(host.querySelector("[data-turn-stop]")).toBeNull();
    expect(host.querySelector(".turn-presence > div")?.className).not.toContain("pointer-events-auto");
    render({ onStop: vi.fn() });
    expect(host.querySelector("[data-turn-stop]")).not.toBeNull();
    render({ onStop: vi.fn(), visible: false });
    expect(host.querySelector(".turn-mascot-out")).not.toBeNull();
    expect(host.querySelector("[data-turn-stop]")).toBeNull();
  });

  it("keeps only its Stop while the reply streams as a bubble, and nothing without a Stop", () => {
    const streaming = { th: "Voici le plan.\n\n- un" };
    const tree = (props: Record<string, unknown>) => createElement(StreamingPreview, { streaming },
      createElement(TurnPresence, { bot, visible: true, seed, streamThreadId: "th", ...props }));
    act(() => root.render(tree({ onStop: vi.fn() })));
    expect(host.querySelector("[data-bot-activity]")).toBeNull();
    const stop = host.querySelector("[data-turn-stop-only] [data-turn-stop]")!;
    expect(stop).not.toBeNull();
    // the whole band where the line was reveals it, not the hidden disc alone
    expect(stop.parentElement!.className).toContain("group/turn");
    expect(stop.parentElement!.className).toContain("w-full");
    expect(stop.className.split(" ")).toContain("touch:opacity-100");
    act(() => root.render(tree({})));
    expect(host.querySelector(".turn-presence")).toBeNull();
  });

  it("still takes a plain label, as the sidebar-era callers pass", () => {
    const markup = renderToStaticMarkup(createElement(TurnPresence, { bot, visible: true, label: "Running a command" }));
    expect(markup).toContain("Running a command");
    expect(markup).toContain("thinking-shimmer");
  });
});

describe("thinking shimmer box", () => {
  const css = readFileSync("src/styles.css", "utf8");

  it("pads the phrase and its sheen past ascenders, descenders and arabic marks without moving the layout", () => {
    const rule = css.match(/\.thinking-shimmer \{[^}]*\}/)?.[0] ?? "";
    expect(rule).toMatch(/padding: 0\.35em 0\.12em/);
    expect(rule).toMatch(/margin: -0\.35em -0\.12em/);
    const copy = css.match(/\.thinking-sheen > span::before \{[^}]*\}/)?.[0] ?? "";
    expect(copy).toMatch(/padding: 0\.35em 0\.12em/);
    expect(copy).toContain("content: attr(data-text) / \"\"");
  });

  it("moves the sheen by transform alone, in steps, so a turn does not redraw the page every display frame", () => {
    for (const name of ["sheen-band", "sheen-letters"]) {
      const frames = css.match(new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? "";
      const properties = [...frames.matchAll(/([a-z-]+):/g)].map((match) => match[1]);
      expect(new Set(properties)).toEqual(new Set(["transform", "animation-timing-function"]));
      expect(frames).toMatch(/steps\(\d+/);
    }
  });

  it("keeps the phrase's text to one copy for screen readers, selection and tests", () => {
    render({ label: "Running a command", since: null });
    const phraseNode = host.querySelector("[data-presence-phrase]")!;
    expect(phraseNode.textContent).toBe("Running a command");
    expect(phraseNode.querySelector(".thinking-sheen")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("stills the wave and the sheen under both reduced-motion switches", () => {
    expect(css).toContain(':root[data-reduced-motion="true"] .bot-activity-wave > span { animation: none; }');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.bot-activity-wave > span \{ animation: none; \}/);
    expect(css).toContain(".thinking-sheen { display: none; }");
  });
});

it("times each startup step in the working line without replacing a tool or typing", () => {
  vi.setSystemTime(10_000);
  const spec = { phase: "chat.activity.thinking", since: 1000 };
  render({ ...spec, timing: { wakeAt: 1000 } });
  expect(phrase()).toBe("Waking up");
  render({ ...spec, timing: { wakeAt: 1000, toolsAt: 4000 } });
  expect(phrase()).toBe("Connecting tools");
  expect(host.textContent).toContain("6s");
  const timing = { wakeAt: 1000, toolsAt: 4000, launchingAt: 8000 };
  render({ ...spec, timing });
  expect(phrase()).toBe("Starting the engine");
  expect(host.textContent).toContain("2s");
  render({ ...spec, timing, phase: "step:read", phrases: ["Reading"] });
  expect(phrase()).toBe("Reading");
  render({ ...spec, timing, typing: true });
  expect(phrase()).toBe("Typing…");
});

it("explains a heartbeat-only connection on the work line until output resumes", () => {
  const at = Date.now() - 120_000;
  render({ since: at, timing: { progressAt: at, stalledAt: at }, typing: true });
  expect(host.textContent).toContain("Connected, but no new output");
  render({ since: at, timing: { progressAt: Date.now() }, typing: true });
  expect(host.textContent).not.toContain("Connected, but no new output");
});

it("keeps the phone pill stable at startup and reveals step details on request", () => {
  const pill = () => host.querySelector("[data-working-pill]");
  render({ pill: true, since: Date.now(), phase: "chat.activity.thinking", timing: { wakeAt: 1, launchingAt: 2 } });
  expect(pill()?.textContent).toBe("Thinking it over");
  expect(pill()?.querySelectorAll("i")).toHaveLength(2);
  act(() => vi.advanceTimersByTime(PHRASE_HOLD_MS * 2));
  expect(host.textContent).toBe("Thinking it over");
  render({ pill: true, phase: "step:readFile:notes.txt", step: { key: "readFile", detail: "notes.txt" }, phrases: ["Reading notes.txt"] });
  expect(pill()?.textContent).toBe("Reading a file");
  act(() => host.querySelector("button")!.click());
  expect(pill()?.textContent).toBe("Reading notes.txt");
  render({ pill: true, phase: "step:memory:", step: { key: "memory" }, quietSince: Date.now() - 125000 });
  expect(pill()?.querySelector("svg")).toBeTruthy();
  expect(host.querySelector("[data-testid=turn-quiet-age]")).toBeTruthy();
});
