// @vitest-environment happy-dom
// One hover card for a file and for an app, opened from the row.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadFile } from "@/lib/chat-files";
import { setLocale } from "@/lib/i18n";
import { api, BotEditorStore, initialState, type ConfigStatus, type Group } from "@/state/store";
import { HOVER_CLOSE_GRACE_MS, HOVER_OPEN_DELAY_MS } from "../LinkHoverCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, api: vi.fn(async () => ({})) };
});

const { GroupLibraryTab, LibraryBody } = await import("./LibraryTab");

let root: Root;
let container: HTMLDivElement;
const now = Date.parse("2026-12-07T15:00:00Z");
beforeEach(() => {
  setLocale("en");
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.mocked(api).mockReset();
  vi.useRealTimers();
});

const file: ThreadFile = {
  id: "a".repeat(24), messageId: "m1", source: "written", path: "chart.png", name: "chart.png",
  mime: "image/png", at: now - 2 * 3_600_000, size: 2048, available: true,
};
const page = {
  id: "pageAAAA1111", title: "Quarterly overview", status: "draft" as const, access: "private" as const,
  expiresAt: null, currentVersion: null, botId: "gallery-bot", threadId: "t1",
  createdAt: now, updatedAt: now - 3 * 86_400_000, expired: false, versions: [], pinned: false,
};
const list = { artifacts: [], error: false, reload: () => {}, patch: () => {} };

function hover(button: Element) {
  act(() => { button.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" })); });
  act(() => { button.dispatchEvent(new PointerEvent("pointerenter", { bubbles: false, pointerType: "mouse" })); });
  act(() => { vi.advanceTimersByTime(HOVER_OPEN_DELAY_MS + 20); });
}

describe("library hover card", () => {
  it("opens one card for a file and for an app", async () => {
    await act(async () => root.render(createElement(LibraryBody, {
      threadId: "t1",
      files: [file],
      list,
      pages: [page],
      now,
      cardBot: { id: "gallery-bot", name: "Nimbus", color: "green" },
    })));
    const fileButton = container.querySelector("[data-library-file] button")!;
    hover(fileButton);
    const card = document.querySelector("[data-file-preview]");
    expect(card?.querySelector("[data-library-card-kind]")?.textContent).toBe("Image");
    expect(card?.querySelector("[data-library-card-title]")?.textContent).toBe("chart.png");
    expect(card?.textContent).toContain("Nimbus");
    expect(card?.textContent).not.toContain("2.0 KB");
    // React's onPointerLeave listens for pointerout.
    act(() => { fileButton.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse", relatedTarget: document.body })); });
    act(() => { vi.advanceTimersByTime(HOVER_CLOSE_GRACE_MS + 20); });
    expect(document.querySelector("[data-file-preview]")).toBeNull();

    const pageButton = container.querySelector("[data-library-page] button")!;
    hover(pageButton);
    const app = document.querySelector("[data-file-preview]");
    expect(app?.querySelector("[data-library-card-kind]")?.textContent).toBe("App");
    expect(app?.querySelector("[data-library-card-title]")?.textContent).toBe("Quarterly overview");
    expect(app?.querySelector("[data-page-glyph]")).not.toBeNull();
    expect(app?.textContent).toContain("Nimbus");
  });
});

describe("group Library", () => {
  const group: Group = {
    id: "project-room", threadId: "room-thread", name: "Project room",
    memberIds: [], humanIds: ["ada", "quinn"], defaultResponder: { kind: "auto" },
    bulletin: "", unread: false, createdAt: now, messages: [],
  };
  const viewer = { principalId: "ada", name: "Ada", role: "member", operator: false, email: "", canCreateBots: false } as const;
  const value = {
    state: { ...initialState, config: { viewer } as ConfigStatus },
    dispatch: vi.fn(),
    flushBotPatches: async () => null,
    refreshInstances: async () => {},
    refreshModels: async () => {},
  };

  async function mountGroup(files: ThreadFile[]) {
    vi.mocked(api).mockImplementation(async (path) => path === "/api/threads/room-thread/files"
      ? { files }
      : { catalog: true, pages: [] });
    await act(async () => root.render(createElement(BotEditorStore, {
      value,
      children: createElement(GroupLibraryTab, { group }),
    })));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  }

  it("describes the chat when its Library is empty", async () => {
    await mountGroup([]);
    expect(container.querySelector("[data-library-empty]")?.textContent).toBe("Files and apps from this chat show up here.");
  });

  it("uses a neutral upload byline in a shared room with a signed-in viewer", async () => {
    await mountGroup([{ ...file, source: "upload" }]);
    const fileButton = container.querySelector("[data-library-file] button")!;
    hover(fileButton);
    const byline = document.querySelector("[data-library-card-byline]")?.textContent;
    expect(byline).toContain("Upload");
    expect(byline).not.toContain("Ada");
  });
});
