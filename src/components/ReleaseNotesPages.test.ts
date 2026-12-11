// @vitest-environment happy-dom
// What's new as pages: one picture, a title, two lines, arrows and Escape.
// "All release notes" is the long notes window, kept for the detail.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WhatsNewPage } from "./ReleaseNotesPages";

vi.mock("@/lib/app-links", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/app-links")>();
  return { ...actual, appVersion: () => "0.9.0" };
});
vi.mock("@/components/DesktopCapabilities", () => ({
  useDesktopCapabilities: () => ({ capabilities: { host: { packaged: true } }, ready: true }),
}));
vi.mock("@/state/store-selector", () => ({
  useStoreSelector: (select: (state: { config: { onboarding: { completedAt: string } } }) => unknown) =>
    select({ config: { onboarding: { completedAt: "2026-01-01T00:00:00Z" } } }),
  useStoreDispatch: () => () => {},
  shallowEqual: (a: unknown, b: unknown) => a === b,
}));
vi.mock("@/lib/bundled-release-highlights", () => ({
  bundledHighlightPages: () => [
    {
      title: "Tools, in the reply",
      lines: ["Each tool call has its own row.", "Open it to read the result."] as const,
      image: "images/0.9.0/tools.svg",
      imageUrl: "data:image/svg+xml,tools",
    },
    {
      title: "Code you can scan",
      lines: ["The file name stays with the code.", "The lines the bot talks about are marked."] as const,
      image: "images/0.9.0/code.svg",
      imageUrl: "data:image/svg+xml,code",
    },
  ],
}));

import { useWhatsNewNotice, WhatsNewPagesDialog } from "./ReleaseNotesPrompt";
import { subscribeReleaseNotes } from "@/lib/release-notes-ui";

const pages: WhatsNewPage[] = [
  {
    title: "Tools, in the reply",
    lines: ["Each tool call has its own row.", "Open it to read the result."],
    imageUrl: "data:image/svg+xml,one",
  },
  {
    title: "Code you can scan",
    lines: ["The file name stays with the code.", "The lines the bot talks about are marked."],
    imageUrl: "data:image/svg+xml,two",
  },
];

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function page(index: number): HTMLElement {
  const node = document.querySelector<HTMLElement>(`[data-whats-new-page="${index}"]`);
  if (!node) throw new Error(`missing page ${index}`);
  return node;
}

describe("WhatsNewPagesDialog", () => {
  async function mount(onClose = vi.fn(), onAllNotes = vi.fn()) {
    await act(async () => root.render(createElement(WhatsNewPagesDialog, {
      pages,
      version: "0.9.0",
      date: "2026-12-10",
      onClose,
      onAllNotes,
    })));
    return { onClose, onAllNotes };
  }

  it("shows the first page, moves with Next, Previous and the dots, and closes on Done", async () => {
    const { onClose } = await mount();
    const frame = document.querySelector("[data-whats-new-pages]");
    expect(frame?.getAttribute("data-whats-new-pages")).toBe("open");
    expect(document.activeElement).toBe(document.querySelector("[data-dialog-close]"));
    expect(page(0).getAttribute("aria-hidden")).toBe("false");
    expect(page(0).getAttribute("aria-roledescription")).toBe("page");
    expect(page(0).getAttribute("aria-label")).toBe("1 of 2");
    expect(page(1).getAttribute("aria-hidden")).toBe("true");
    expect(page(0).textContent).toContain("Tools, in the reply");
    expect(page(0).textContent).toContain("Each tool call has its own row.");
    expect(page(0).querySelector("img")?.getAttribute("alt")).toBe("");
    const track = document.querySelector("[data-whats-new-track] > div");
    expect(track?.className).toContain("duration-enter");
    expect(track?.className).toContain("ease-out-quint");
    expect(track?.className).toContain("motion-reduce:transition-none");
    expect(document.querySelector("[data-whats-new-prev]")).toBeNull();
    expect(document.querySelector("[data-whats-new-position]")?.textContent).toBe("1 of 2");
    expect(document.querySelector("[data-whats-new-dot='0']")?.getAttribute("aria-current")).toBe("true");
    expect(document.querySelector("[data-whats-new-dot='0']")?.className).toContain("w-[18px]");
    expect(document.querySelector("[data-whats-new-next]")?.textContent).toBe("Next");

    await act(async () => document.querySelector<HTMLButtonElement>("[data-whats-new-next]")!.click());
    expect(page(1).getAttribute("aria-hidden")).toBe("false");
    expect(document.querySelector("[data-whats-new-prev]")).not.toBeNull();
    expect(document.querySelector("[data-whats-new-next]")?.textContent).toBe("Done");
    expect(document.querySelector("[data-whats-new-position]")?.textContent).toBe("2 of 2");

    await act(async () => document.querySelector<HTMLButtonElement>("[data-whats-new-prev]")!.click());
    expect(page(0).getAttribute("aria-hidden")).toBe("false");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-whats-new-dot='1']")!.click());
    expect(page(1).getAttribute("aria-hidden")).toBe("false");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-whats-new-next]")!.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("moves with the arrow keys, ignores them in a field, and closes on Escape", async () => {
    const { onClose, onAllNotes } = await mount();
    const right = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
    await act(async () => { window.dispatchEvent(right); });
    expect(right.defaultPrevented).toBe(true);
    expect(page(1).getAttribute("aria-hidden")).toBe("false");
    const left = new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true });
    await act(async () => { window.dispatchEvent(left); });
    expect(page(0).getAttribute("aria-hidden")).toBe("false");
    const clamp = new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true });
    await act(async () => { window.dispatchEvent(clamp); });
    expect(page(0).getAttribute("aria-hidden")).toBe("false");

    const field = document.createElement("input");
    document.body.append(field);
    const typed = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
    await act(async () => { field.dispatchEvent(typed); });
    expect(typed.defaultPrevented).toBe(false);
    expect(page(0).getAttribute("aria-hidden")).toBe("false");
    field.remove();

    await act(async () => document.querySelector<HTMLButtonElement>("[data-whats-new-all]")!.click());
    expect(onAllNotes).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("All release notes");
    expect(document.body.textContent).toContain("Version 0.9.0");

    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => { window.dispatchEvent(escape); });
    expect(escape.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("useWhatsNewNotice", () => {
  it("summarizes the highlighted changes and opens the pages", async () => {
    const slot: { notice: ReturnType<typeof useWhatsNewNotice> } = { notice: null };
    function Probe() {
      slot.notice = useWhatsNewNotice();
      return null;
    }
    await act(async () => root.render(createElement(Probe)));
    expect(slot.notice?.summary).toBe("2 changes, including Tools, in the reply.");
    expect(slot.notice?.thumb).toBe("data:image/svg+xml,tools");
    const opened = vi.fn();
    const stop = subscribeReleaseNotes(opened);
    await act(async () => slot.notice?.open());
    expect(opened).toHaveBeenCalledWith("highlights");
    // The card stays mounted so closing the pages can return focus to its button.
    expect(slot.notice).not.toBeNull();
    stop();
  });

  it("returns focus to the sidebar card after the pages close", async () => {
    const card = document.createElement("button");
    card.className = "sb-notice-action";
    document.body.append(card);
    card.focus();
    await act(async () => root.render(createElement(WhatsNewPagesDialog, {
      pages,
      version: "0.9.0",
      date: "2026-12-10",
      onClose: vi.fn(),
      onAllNotes: vi.fn(),
    })));
    expect(document.activeElement).toBe(document.querySelector("[data-dialog-close]"));
    await act(async () => root.render(null));
    expect(document.activeElement).toBe(card);
    card.remove();
  });
});
