// @vitest-environment happy-dom
// The diagram page is ready when it says so, not when its load event fires: in
// any language but English its script still waits for the language pack then
// (#10909). The built app in each language: scripts/testing/diagram-languages-ui.e2e.test.ts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { FRAMED_PAGES } from "../../shared/page-policy.ts";

type Page = { location: { pathname: string }; drawDiagram?: unknown };
let page: Page;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  page = { location: { pathname: FRAMED_PAGES.diagram } };
  // nothing is fetched: each test plays the page's part
  // no page is opened: a plain element stands for the frame, each test plays the page's part
  const createElement = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((name: string) => {
    if (name !== "iframe") return createElement(name);
    return Object.assign(createElement("div"), { contentWindow: page, contentDocument: document.implementation.createHTMLDocument() });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const frames = () => [...document.body.children];
const draws = (svg: string) => { page.drawDiagram = async () => svg; };

/** Starts a diagram and keeps how it ended. */
async function start() {
  const { DIAGRAM_READY_EVENT, renderDiagram } = await import("./diagram-frame.ts");
  const begin = () => {
    const outcome = { svg: "", error: "" };
    void renderDiagram("d", "flowchart LR", {}).then((svg) => { outcome.svg = svg; }, (error: Error) => { outcome.error = error.message; });
    return outcome;
  };
  return { begin, sayReady: () => frames()[0]!.dispatchEvent(new Event(DIAGRAM_READY_EVENT)) };
}

it("waits for the page to say it is ready, long after its load event", async () => {
  const { begin, sayReady } = await start();
  const outcome = begin();
  frames()[0]!.dispatchEvent(new Event("load"));
  await vi.advanceTimersByTimeAsync(5_000);
  expect(outcome).toEqual({ svg: "", error: "" });
  draws("<svg/>");
  sayReady();
  await vi.advanceTimersByTimeAsync(0);
  expect(outcome).toEqual({ svg: "<svg/>", error: "" });
  // the wait is over: the page stays for the next diagram
  await vi.advanceTimersByTimeAsync(120_000);
  expect(frames()).toHaveLength(1);
});

it("draws when the page is ready before its load event", async () => {
  const { begin, sayReady } = await start();
  const outcome = begin();
  draws("<svg/>");
  sayReady();
  frames()[0]!.dispatchEvent(new Event("load"));
  await vi.advanceTimersByTimeAsync(120_000);
  expect(outcome).toEqual({ svg: "<svg/>", error: "" });
  expect(frames()).toHaveLength(1);
});

it("gives up at once on another page, and the next diagram opens a new one", async () => {
  const { begin, sayReady } = await start();
  page.location.pathname = "/error";
  const first = begin();
  frames()[0]!.dispatchEvent(new Event("load"));
  await vi.advanceTimersByTimeAsync(0);
  expect(first.error).toBe("the diagram page did not open");
  expect(frames()).toHaveLength(0);
  page.location.pathname = FRAMED_PAGES.diagram;
  const second = begin();
  draws("<svg/>");
  sayReady();
  await vi.advanceTimersByTimeAsync(0);
  expect(second.svg).toBe("<svg/>");
});

it("does not wait for ever for a page whose script never ran", async () => {
  const { begin } = await start();
  const outcome = begin();
  frames()[0]!.dispatchEvent(new Event("load"));
  await vi.advanceTimersByTimeAsync(120_000);
  expect(outcome.error).toBe("the diagram page did not open");
  expect(frames()).toHaveLength(0);
});
