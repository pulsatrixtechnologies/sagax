// @vitest-environment happy-dom
// M-20261216-012, lots L1b and L1d: with the side-panel switch on, a wide
// window and a side host for the bot (its conversation or its panel on
// screen), a page reads in that bot's panel (place "side") and a claude.ai
// artifact reads there live. Off, narrow, or without a side host, every
// opening is exactly as before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ownWindow = vi.hoisted(() => vi.fn(async () => true));
vi.mock("./page-windows", () => ({ openPageInOwnWindow: ownWindow }));

import {
  closeSideReading,
  currentOpenPage,
  currentSideArtifact,
  openPage,
  openSideArtifact,
  pageOpenWay,
  registerBotPanelHost,
  registerPagePanelHost,
  registerSideHost,
  resetOpenPage,
  sidePanelReady,
} from "./open-page";

const page = { pageId: "abcdefgh12345678", botId: "b1", threadId: "t1", title: "Bilan" };
const artifact = { url: "https://claude.ai/artifact/AbCdEf123456", title: "Quarter plan", botId: "b1", threadId: "t1" };
const SIDE_KEY = "sagax.sidePanelLibrary.v1";

const width = (px: number) => Object.defineProperty(window, "innerWidth", { configurable: true, value: px });
const tick = () => new Promise<void>((resolve) => queueMicrotask(resolve));

beforeEach(() => { localStorage.clear(); width(1280); });
afterEach(() => { resetOpenPage(); width(1280); ownWindow.mockClear(); });

describe("reading a page in the bot panel (M-20261216-012)", () => {
  it("says the way purely: side only when asked for the panel and the side is ready", () => {
    expect(pageOpenWay("panel", true)).toBe("panel");
    expect(pageOpenWay("panel", false)).toBe("window");
    expect(pageOpenWay("panel", true, true)).toBe("side");
    expect(pageOpenWay("panel", false, true)).toBe("side");
    expect(pageOpenWay("window", true, true)).toBe("window");
  });

  it("off: a page opens over its conversation, as today, and carries no place", async () => {
    registerPagePanelHost("b1");
    registerSideHost("b1");
    expect(sidePanelReady("b1")).toBe(false);
    expect(await openPage(page)).toBe("panel");
    expect(currentOpenPage()?.place).toBeUndefined();
  });

  it("on: a wide window with a side host reads the page in the panel", async () => {
    localStorage.setItem(SIDE_KEY, "on");
    registerPagePanelHost("b1");
    registerSideHost("b1");
    expect(await openPage(page)).toBe("side");
    expect(currentOpenPage()?.place).toBe("side");
    expect(ownWindow).not.toHaveBeenCalled();
  });

  it("on: a narrow window keeps today's path over the conversation", async () => {
    localStorage.setItem(SIDE_KEY, "on");
    width(1023);
    registerPagePanelHost("b1");
    registerSideHost("b1");
    expect(await openPage(page)).toBe("panel");
    expect(currentOpenPage()?.place).toBeUndefined();
  });

  it("on: another bot's side host does not count, and without one the page opens as today", async () => {
    localStorage.setItem(SIDE_KEY, "on");
    registerPagePanelHost("b1");
    registerSideHost("b2");
    expect(await openPage(page)).toBe("panel");
    expect(currentOpenPage()?.place).toBeUndefined();
  });

  it("on: without any conversation or panel on screen, the page goes to its own window", async () => {
    localStorage.setItem(SIDE_KEY, "on");
    expect(await openPage(page)).toBe("window");
    expect(ownWindow).toHaveBeenCalledOnce();
  });

  it("a host counts each holder: one leaving keeps the other", () => {
    localStorage.setItem(SIDE_KEY, "on");
    const chat = registerSideHost("b1");
    const panel = registerBotPanelHost("b1");
    chat();
    expect(sidePanelReady("b1")).toBe(true);
    panel();
    expect(sidePanelReady("b1")).toBe(false);
  });
});

describe("a claude.ai artifact read in the bot panel (M-20261216-012, L1d)", () => {
  it("off: never opens in the panel", () => {
    registerSideHost("b1");
    expect(openSideArtifact(artifact)).toBe(false);
    expect(currentSideArtifact()).toBeNull();
  });

  it("on: opens with a side host, and the panel shows one reading at a time", async () => {
    localStorage.setItem(SIDE_KEY, "on");
    registerPagePanelHost("b1");
    registerSideHost("b1");
    await openPage(page);
    expect(currentOpenPage()?.place).toBe("side");
    expect(openSideArtifact(artifact)).toBe(true);
    expect(currentSideArtifact()).toMatchObject({ url: artifact.url, title: "Quarter plan", botId: "b1" });
    expect(currentOpenPage(), "the artifact takes the page's place").toBeNull();
    await openPage(page);
    expect(currentSideArtifact(), "a page takes the artifact's place").toBeNull();
  });

  it("on: a narrow window or no side host leaves today's path (the browser)", () => {
    localStorage.setItem(SIDE_KEY, "on");
    expect(openSideArtifact(artifact)).toBe(false);
    registerSideHost("b1");
    width(900);
    expect(openSideArtifact(artifact)).toBe(false);
  });

  it("closing the bot's reading closes its page and its artifact, never another bot's", async () => {
    localStorage.setItem(SIDE_KEY, "on");
    registerSideHost("b1");
    openSideArtifact(artifact);
    closeSideReading("b2");
    expect(currentSideArtifact()).not.toBeNull();
    closeSideReading("b1");
    expect(currentSideArtifact()).toBeNull();
    await openPage(page);
    closeSideReading("b1");
    expect(currentOpenPage()).toBeNull();
  });

  it("the panel leaving closes its reading; a panel back in the same tick (a remount) keeps it", async () => {
    localStorage.setItem(SIDE_KEY, "on");
    const first = registerBotPanelHost("b1");
    openSideArtifact(artifact);
    first();
    registerBotPanelHost("b1");
    await tick();
    expect(currentSideArtifact(), "a remount keeps the reading").not.toBeNull();
    resetOpenPage();
    localStorage.setItem(SIDE_KEY, "on");
    const only = registerBotPanelHost("b1");
    openSideArtifact(artifact);
    only();
    await tick();
    expect(currentSideArtifact(), "the panel closed: its reading goes with it").toBeNull();
  });
});
