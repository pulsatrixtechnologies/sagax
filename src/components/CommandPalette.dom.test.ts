// @vitest-environment happy-dom
// #5986: palette rows render the entity avatar, the raised-hover band and
// the action icon chip (not a generic chip on recent bot/room rows).
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Action, Bot, Group } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { projectsSwitch } from "@/lib/project-view";
import { setAdvancedMode } from "@/lib/interface-mode";
import { openCommandPalette } from "@/lib/command-palette-open";
import { PALETTE_RECENTS_KEY } from "@/lib/palette-commands";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("./Avatar", () => ({
  BotAvatar: (props: { bot: { id?: string; name?: string }; size?: number }) =>
    createElement("span", { "data-bot-avatar": props.bot.id ?? props.bot.name, "data-avatar-size": String(props.size) }),
  InitialsAvatar: (props: { initials: string; size?: number }) =>
    createElement("span", { "data-initials-avatar": props.initials }),
}));

vi.mock("./MessageAuthor", () => ({
  PersonAvatar: (props: { initials?: string }) =>
    createElement("span", { "data-person-avatar": props.initials ?? "" }),
}));

vi.mock("./GroupPanel", async (importOriginal) => {
  const real = await importOriginal<typeof import("./GroupPanel")>();
  return {
    ...real,
    GroupAvatarStack: (props: { members: { id: string }[]; size: number }) =>
      createElement("span", {
        "data-group-avatar-stack": props.members.map((m) => m.id).join(","),
        "data-avatar-size": String(props.size),
      }),
  };
});

vi.mock("@/lib/artifacts", () => ({
  useAllArtifacts: () => ({ artifacts: [] }),
}));

vi.mock("@/lib/perspicax-org", () => ({
  useOrgPeople: () => [],
}));

const scout = {
  id: "bot-scout",
  threadId: "t-scout",
  name: "Scout",
  title: "Support lead",
  color: "green",
  notifications: true,
  unread: false,
  messages: [],
} as unknown as Bot;

const moss = {
  id: "bot-moss",
  threadId: "t-moss",
  name: "Moss",
  title: "Ops",
  color: "teal",
  notifications: true,
  unread: false,
  messages: [],
} as unknown as Bot;

const launchRoom = {
  id: "room-launch",
  threadId: "t-launch",
  name: "Launch room",
  memberIds: ["bot-scout", "bot-moss"],
  humanIds: ["pr_demo"],
  messages: [],
  unread: false,
  createdAt: Date.UTC(2026, 10, 1),
  bulletin: "",
} as unknown as Group;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const { StoreProvider, useStore } = await import("@/state/store");
const { CommandPalette } = await import("./CommandPalette");

function Shell() {
  const { dispatch, state } = useStore();
  useEffect(() => {
    const send = dispatch as (action: Action) => void;
    send({
      type: "hydrate",
      bots: [scout, moss],
      groups: [launchRoom],
      sections: [],
      computerControl: {},
    } as never);
    send({
      type: "configStatus",
      config: { viewer: { canCreateBots: true, actorId: "pr_demo" } },
    } as never);
    send({ type: "select", id: "bot-scout" } as never);
  }, [dispatch]);
  return createElement("div", { "data-view": state.activeView }, createElement(CommandPalette, null));
}

let host: HTMLDivElement;
let root: Root;
const settle = async () => {
  for (let i = 0; i < 16; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

beforeAll(() => {
  setLocale("en");
  setAdvancedMode(true);
  (window as { ogb?: Record<string, unknown> }).ogb = {};
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      "http://localhost/",
    );
    if (url.pathname === "/api/search") return Promise.resolve(json({ hits: [] }));
    if (url.pathname === "/api/artifacts") return Promise.resolve(json({ artifacts: [] }));
    if (url.pathname === "/api/artifacts/watch") return Promise.resolve(json({ ok: true }));
    return Promise.resolve(json({ error: "not in this gallery" }, 404));
  });
  if (!("scrollIntoView" in Element.prototype)) {
    Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: () => {} });
  }
});

beforeEach(() => {
  localStorage.setItem(PALETTE_RECENTS_KEY, JSON.stringify(["bot:bot-moss", "room:room-launch", "cmd:settings"]));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.removeItem(PALETTE_RECENTS_KEY);
});

describe("CommandPalette rendering (#5986)", () => {
  it("opens the Projects view when its row is picked", async () => {
    projectsSwitch.set("on");
    try {
      localStorage.setItem(PALETTE_RECENTS_KEY, JSON.stringify(["cmd:projects"]));
      await act(async () => { root.render(createElement(StoreProvider, null, createElement(Shell))); });
      await settle();
      await act(async () => { openCommandPalette(); });
      await settle();
      act(() => host.querySelector<HTMLElement>('[data-palette-row="cmd:projects"]')!.click());
      expect(host.querySelector("[data-view]")?.getAttribute("data-view")).toBe("projects");
    } finally {
      act(() => { projectsSwitch.set("off"); });
    }
  });

  it("updates Recent while open when another browser selects a room", async () => {
    await act(async () => {
      root.render(createElement(StoreProvider, null, createElement(Shell)));
    });
    await settle();
    await act(async () => { openCommandPalette(); });
    await settle();
    const firstRow = () => host.querySelector("[data-palette-row]")?.getAttribute("data-palette-row");
    expect(firstRow()).toBe("bot:bot-moss");
    act(() => {
      localStorage.setItem(PALETTE_RECENTS_KEY, JSON.stringify(["room:room-launch"]));
      window.dispatchEvent(new StorageEvent("storage", { key: PALETTE_RECENTS_KEY }));
    });
    expect(firstRow()).toBe("room:room-launch");
  });

  it("shows the bot avatar on a recent bot row, the room stack on a room row, the raised-hover band and an action chip", async () => {
    await act(async () => {
      root.render(createElement(StoreProvider, null, createElement(Shell)));
    });
    await settle();
    await act(async () => {
      openCommandPalette();
    });
    await settle();

    const dialog = host.querySelector('[role="dialog"][data-command-palette]');
    expect(dialog).not.toBeNull();

    const recentBot = host.querySelector<HTMLElement>('[data-palette-row="bot:bot-moss"]');
    expect(recentBot).not.toBeNull();
    expect(recentBot!.querySelector('[data-bot-avatar="bot-moss"]')).not.toBeNull();
    expect(recentBot!.querySelector("[data-palette-icon-chip]")).toBeNull();

    const roomRow = host.querySelector<HTMLElement>('[data-palette-row="room:room-launch"]');
    expect(roomRow).not.toBeNull();
    expect(roomRow!.querySelector('[data-group-avatar-stack="bot-scout,bot-moss"]')).not.toBeNull();

    const selected = host.querySelector<HTMLElement>("[data-palette-selected]");
    expect(selected).not.toBeNull();
    expect(selected!.className).toContain("bg-raised-hover");

    const settings = host.querySelector<HTMLElement>('[data-palette-row="cmd:settings"]');
    expect(settings).not.toBeNull();
    expect(settings!.querySelector("[data-palette-icon-chip]")).not.toBeNull();
    expect(settings!.querySelector("[data-palette-icon-chip]")!.className).toContain("bg-raised-hover");
  });
});
