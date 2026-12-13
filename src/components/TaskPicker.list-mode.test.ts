// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { hideSettledThreads } from "@/lib/hide-settled-threads";

const fixture = vi.hoisted(() => ({
  showThreads: true,
  botThreads: false,
  personWorkThreads: false,
  location: "header" as "header" | "sidebar",
  queued: {} as Record<string, unknown[]>,
  bots: [] as Bot[],
  groups: [] as unknown[],
  threadReturn: null as null | { ownerId: string; threadId: string },
  dispatch: vi.fn(),
}));
vi.mock("@/lib/sidebar-bot-threads", () => ({ useSidebarBotThreads: () => fixture.botThreads }));
vi.mock("@/lib/person-work-threads", () => ({ usePersonWorkThreads: () => fixture.personWorkThreads }));
vi.mock("@/lib/thread-preferences", () => ({ useShowThreads: () => fixture.showThreads, useThreadsLocationChoice: () => fixture.location, useThreadsMode: () => (fixture.showThreads ? fixture.location : "one") as "one" | "header" | "sidebar" }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  useStore: () => ({
    state: { bots: fixture.bots, groups: fixture.groups, pendingQueued: fixture.queued, threadReturn: fixture.threadReturn },
    dispatch: fixture.dispatch,
  }),
}));

const { TaskPicker, botPickerThreads } = await import("./TaskPicker");

const pepper: Bot = {
  id: "pepper", name: "Pepper", color: "green", threadId: "current", title: "", description: "",
  notifications: true, unread: false, busy: false, messages: [], modelSelection: { instanceId: "fake", model: "fake" },
  tasks: [],
};

beforeEach(() => {
  fixture.showThreads = true;
  fixture.botThreads = false;
  fixture.personWorkThreads = false;
  fixture.location = "header";
  fixture.queued = {};
  fixture.bots = [];
  fixture.groups = [];
  fixture.threadReturn = null;
  fixture.dispatch.mockClear();
  hideSettledThreads.set("on");
});

describe("header thread list modes", () => {
  it("opens Archived from Show background and browses a swept thread with the hide choice off", () => {
    // Show background was covering the checked Archived control. With Hide archived and closed off, the default list still draws the swept ticket open, and Archived reads the original archive.
    hideSettledThreads.set("off");
    fixture.botThreads = true;
    const filed: Bot = { ...pepper, tasks: [
      { threadId: "current", title: "Current chat", createdAt: 1 },
      { threadId: "ticket-swept", title: "Printer ticket", createdAt: 4, archivedAt: 60, autoArchived: true, openedBy: { botId: "talon", name: "Talon", kind: "work", at: 4 } },
      { threadId: "client", title: "From a client", createdAt: 5, openedBy: { botId: "agent:acme", name: "Acme", kind: "agent", at: 5 } },
    ] };
    const choice = { botThreads: true, hideSettled: false as const };
    expect(botPickerThreads(filed, choice).find((task) => task.threadId === "ticket-swept")?.archivedAt).toBeUndefined();
    expect(botPickerThreads(filed, choice, "archived").find((task) => task.threadId === "ticket-swept")?.archivedAt).toBe(60);
    const host = document.createElement("div");
    document.body.append(host);
    const root: Root = createRoot(host);
    try {
      act(() => { root.render(createElement(TaskPicker, { bot: filed, initialOpen: true })); });
      expect(document.querySelector('[data-sidebar-thread-row="ticket-swept"]')).not.toBeNull();
      act(() => { document.querySelector<HTMLButtonElement>("[data-picker-background]")?.click(); });
      expect(document.querySelector("[data-picker-background]")?.getAttribute("aria-checked")).toBe("true");
      expect(document.querySelector('[data-sidebar-thread-row="client"]')).not.toBeNull();
      expect(document.querySelector("[data-picker-settled-view]")?.getAttribute("aria-checked")).toBe("false");
      act(() => { document.querySelector<HTMLButtonElement>("[data-picker-settled-view]")?.click(); });
      expect(document.querySelector("[data-picker-settled-view]")?.getAttribute("aria-checked")).toBe("true");
      expect(document.querySelector("[data-picker-background]")?.getAttribute("aria-checked")).toBe("false");
      expect(document.querySelector('[data-sidebar-thread-row="ticket-swept"]')).not.toBeNull();
      expect(document.querySelector('[data-sidebar-thread-row="client"]')).toBeNull();
      expect(document.querySelector('[data-sidebar-thread-row="current"]')).toBeNull();
    } finally {
      act(() => { root.unmount(); });
      host.remove();
      hideSettledThreads.set("on");
    }
  });
});
