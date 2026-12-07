// @vitest-environment happy-dom
// M-20261207-033 (#6664): a group with its own picture shows it on its palette
// row through the group's avatar (GroupAvatarStack), a group of people only
// included, which drew the initials of its name before.
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Action, Group } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import { setAdvancedMode } from "@/lib/interface-mode";
import { openCommandPalette } from "@/lib/command-palette-open";
import { PALETTE_RECENTS_KEY } from "@/lib/palette-commands";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("./GroupPanel", async (importOriginal) => ({
  ...await importOriginal<typeof import("./GroupPanel")>(),
  GroupAvatarStack: (props: { members: { id: string }[]; picture?: string | null }) =>
    createElement("span", { "data-group-avatar-stack": props.members.map((m) => m.id).join(","), "data-picture": props.picture ?? "" }),
}));
vi.mock("@/lib/artifacts", () => ({ useAllArtifacts: () => ({ artifacts: [] }) }));
vi.mock("@/lib/perspicax-org", () => ({ useOrgPeople: () => [] }));

const PICTURE = "/api/attachments/crew-photo.png";
const room = (id: string, avatarUrl: string | null) => ({
  id, threadId: `t-${id}`, name: id === "room-crew" ? "Crew" : "Board", memberIds: [], humanIds: ["pr_demo", "pr_ada"],
  messages: [], unread: false, createdAt: Date.UTC(2026, 10, 1), bulletin: "", avatarUrl,
}) as unknown as Group;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const { StoreProvider, useStore } = await import("@/state/store");
const { CommandPalette } = await import("./CommandPalette");

function Shell() {
  const { dispatch } = useStore();
  useEffect(() => {
    const send = dispatch as (action: Action) => void;
    send({ type: "hydrate", bots: [], groups: [room("room-crew", PICTURE), room("room-board", null)], sections: [], computerControl: {} } as never);
    send({ type: "configStatus", config: { viewer: { canCreateBots: true, actorId: "pr_demo" } } } as never);
  }, [dispatch]);
  return createElement(CommandPalette, null);
}

let host: HTMLDivElement;
let root: Root;
const settle = async () => {
  for (let i = 0; i < 16; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};

beforeAll(() => {
  setLocale("en");
  setAdvancedMode(true);
  (window as { ogb?: Record<string, unknown> }).ogb = {};
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost/");
    if (url.pathname === "/api/search") return Promise.resolve(json({ hits: [] }));
    if (url.pathname === "/api/artifacts") return Promise.resolve(json({ artifacts: [] }));
    return Promise.resolve(json({ error: "not in this gallery" }, 404));
  });
  if (!("scrollIntoView" in Element.prototype)) Object.defineProperty(Element.prototype, "scrollIntoView", { configurable: true, value: () => {} });
});

beforeEach(() => {
  localStorage.setItem(PALETTE_RECENTS_KEY, JSON.stringify(["room:room-crew", "room:room-board"]));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.removeItem(PALETTE_RECENTS_KEY);
});

describe("a group's own picture in the palette", () => {
  it("draws the picture on the row of a group of people, the initials without one", async () => {
    await act(async () => { root.render(createElement(StoreProvider, null, createElement(Shell))); });
    await settle();
    await act(async () => { openCommandPalette(); });
    await settle();
    const crew = host.querySelector<HTMLElement>('[data-palette-row="room:room-crew"]');
    expect(crew?.querySelector("[data-group-avatar-stack]")?.getAttribute("data-picture")).toBe(PICTURE);
    const board = host.querySelector<HTMLElement>('[data-palette-row="room:room-board"]');
    expect(board).not.toBeNull();
    expect(board!.querySelector("[data-group-avatar-stack]")).toBeNull();
  });
});
