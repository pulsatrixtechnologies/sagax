// @vitest-environment happy-dom
// A declined update is an answer. Later closes the offer; the next start of
// the app must not offer that version again. The next version is offered.
// A start is a fresh page: the prompt counters reset with the module, and
// only the answer kept on this computer remains.
import { act, createElement, type FunctionComponent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UpdaterState } from "@/lib/updater";

const fixture = vi.hoisted(() => ({ state: { status: "idle" } as UpdaterState }));
vi.mock("@/lib/updater", () => ({ useUpdaterState: () => (window.ogb?.updater ? fixture.state : null) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let UpdateBanner: FunctionComponent;
let openUpdatePrompt: () => void;
let requestUpdateCheck: () => void;

function offered(): boolean {
  return document.body.textContent?.includes("Update ready") ?? false;
}

function mount(): void {
  act(() => {
    root.render(createElement(UpdateBanner));
  });
}

/** A start of the app: the page's module state is gone, the answer kept on
 * this computer is not. */
async function restart(): Promise<void> {
  act(() => root.unmount());
  vi.resetModules();
  ({ UpdateBanner } = await import("./UpdateBanner"));
  ({ openUpdatePrompt, requestUpdateCheck } = await import("@/lib/update-prompt"));
  root = createRoot(host);
  mount();
}

function clickLater(): void {
  const button = Array.from(document.body.querySelectorAll("button")).find((el) => el.textContent?.trim() === "Later");
  expect(button).toBeTruthy();
  act(() => button!.click());
}

beforeEach(async () => {
  vi.resetModules();
  ({ UpdateBanner } = await import("./UpdateBanner"));
  ({ openUpdatePrompt, requestUpdateCheck } = await import("@/lib/update-prompt"));
  localStorage.clear();
  fixture.state = { status: "downloaded", version: "1.2.0" };
  Object.assign(window, { ogb: { updater: { check: vi.fn(async () => undefined) } } });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
});

describe("a declined update", () => {
  it("is not offered again after a restart, while the next version is", async () => {
    mount();
    expect(offered()).toBe(true);
    clickLater();
    expect(offered()).toBe(false);
    await restart();
    expect(offered()).toBe(false);
    fixture.state = { status: "downloaded", version: "1.3.0" };
    await restart();
    expect(offered()).toBe(true);
  });

  it("still opens from the sidebar button in the same session", () => {
    mount();
    clickLater();
    expect(offered()).toBe(false);
    act(() => openUpdatePrompt());
    expect(offered()).toBe(true);
  });

  it("still opens when the person asks to check, after a restart", async () => {
    mount();
    clickLater();
    await restart();
    expect(offered()).toBe(false);
    await act(async () => {
      requestUpdateCheck();
    });
    expect(offered()).toBe(true);
  });
});
