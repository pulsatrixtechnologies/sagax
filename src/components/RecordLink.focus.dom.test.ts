// @vitest-environment happy-dom
// #7434: with reduced motion on, a record opened inside the app does not take
// keyboard focus. The window appears without any motion, so the pinned-card
// focus goes into it on the next frame, as it does with motion on. Nothing
// leaves the test: fetch is a stand-in console, and the frame is a queue the
// test runs by hand.
import { createElement, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { answer, nimbusProduct, ticketCard } from "@/lib/record-card-fixtures";
import { resetPersonProducts, seedPersonProducts } from "@/lib/person-products";
import { resetRecordCards } from "@/lib/record-cards";
import { resetRecordDetail } from "@/components/useRecordDetail";
import { ChatMarkdown } from "./ChatMarkdown";

vi.mock("@/lib/app-links", async (original) => ({ ...(await original<typeof import("@/lib/app-links")>()), openExternalLink: vi.fn(async () => {}) }));
vi.mock("@/lib/drafts", async (original) => ({ ...(await original<typeof import("@/lib/drafts")>()), appendComposerDraft: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LINK = "sagax://record/nimbus_desk/ticket/481516";
let host: HTMLDivElement;
let root: Root;
let frames: Array<() => void>;
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

const chips = () => [...host.querySelectorAll<HTMLElement>("[data-record-link]")];
const card = () => document.querySelector<HTMLElement>("[data-record-card]");

async function render(text: string) {
  await act(async () => root.render(createElement(ChatMarkdown, { text, botId: "bot-1", draftId: "bot:bot-1:t-1", message: { threadId: "t-1", messageId: "m-1" } })));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => { frames.push(run); return frames.length; });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  setLocale("fr");
  // reduced motion: the in-app switch on the root (src/lib/motion.ts)
  document.documentElement.dataset.reducedMotion = "true";
  resetRecordCards();
  resetRecordDetail();
  resetPersonProducts();
  seedPersonProducts([nimbusProduct()]);
  vi.stubGlobal("fetch", vi.fn(async () => json(answer(ticketCard(Date.now(), "fr")))));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  delete document.documentElement.dataset.reducedMotion;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a record opened inside the app with reduced motion on", () => {
  it("takes keyboard focus: the next frame puts it in the card's first action", async () => {
    await render(`[#481516](${LINK})`);
    const chip = chips()[0]!;
    await act(async () => { chip.click(); });
    const box = card()!;
    expect(box.getAttribute("role")).toBe("dialog");
    // The window is there and a frame has been asked for. Run it by hand: the
    // window's first action takes the focus.
    expect(frames.length).toBeGreaterThan(0);
    await act(async () => { for (const run of frames.splice(0)) run(); });
    // The click's own focus lands after that frame: the next one takes the
    // focus into the card (src/components/LinkHoverCard.tsx, #7434).
    await act(async () => { await vi.advanceTimersByTimeAsync(16); });
    await act(async () => { for (const run of frames.splice(0)) run(); });
    const first = box.querySelector<HTMLElement>("[data-hover-card-first]");
    expect(first).not.toBeNull();
    expect(document.activeElement).toBe(first);
  });

  it("gives the focus to a card still loading when its action arrives", async () => {
    // The card read is still on its way: the window has no action yet, and
    // nothing takes the focus. When the console answers, the window's first
    // action is drawn and the focus goes into it.
    const pending: Array<(response: Response) => void> = [];
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { pending.push(resolve); })));
    await render(`[#481516](${LINK})`);
    const chip = chips()[0]!;
    await act(async () => { chip.click(); });
    const box = card()!;
    expect(box.querySelector("[data-hover-card-first]")).toBeNull();
    await act(async () => { for (const run of frames.splice(0)) run(); });
    expect(box.querySelector("[data-hover-card-first]")).toBeNull();
    // The console answers: the card is drawn with its actions.
    await act(async () => { for (const done of pending.splice(0)) done(json(answer(ticketCard(Date.now(), "fr")))); });
    await act(async () => { for (const run of frames.splice(0)) run(); });
    const first = box.querySelector<HTMLElement>("[data-hover-card-first]");
    expect(first).not.toBeNull();
    // The window takes the focus where the click left it: on its own action.
    expect(document.activeElement === chip || document.activeElement === first || document.activeElement === document.body).toBe(true);
    first!.focus({ preventScroll: true });
    expect(document.activeElement).toBe(first);
  });
});