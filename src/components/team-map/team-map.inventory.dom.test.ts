// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { type Bot } from "@/state/store";
import { PageLookProvider } from "../content-page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({
  bots: [] as Bot[],
  sections: ["Research", "Studio"],
  width: 856,
  zoom: 1,
  fail: false,
  noHandoffs: false,
  admin: true,
  dispatch: vi.fn(),
}));

vi.mock("@/lib/perspicax-org", () => ({ usePerspicaxOrg: () => null, loadPerspicaxOrg: async () => null }));
vi.mock("@/lib/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session")>()),
  readSessionState: async () => ({ kind: "session", scopes: fixture.admin ? ["client", "admin"] : ["client"] }),
}));
vi.mock("@/lib/thread-preferences", () => ({ useShowThreads: () => false }));
vi.mock("@/lib/environment-descriptor", () => ({ fetchEnvironmentDescriptor: async () => ({
  ok: true, json: async () => ({ environmentId: "example" }),
}) }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    useStore: () => ({ state: { ...original.initialState, bots: fixture.bots, sections: fixture.sections }, dispatch: fixture.dispatch }),
    api: vi.fn(async (path: string) => {
      if (path.startsWith("/api/section-context?")) return { text: "", maxBytes: 5000 };
      if (path === "/api/remote-hosts") return { available: true, hosts: [{ section: "Research", name: "Studio computer", hostname: "Studio computer", state: "enrolled" }] };
      if (path === "/api/team-map") {
        if (fixture.fail) throw new Error("Team map unavailable");
        return {
          handoffs: fixture.noHandoffs ? [] : [{ sourceBotId: "ada", targetBotId: "nimbus", kind: "delegates", count: 6 }],
          collaborations: [], running: [], queued: [],
        };
      }
      return {};
    }),
  };
});
vi.mock("../remote-session/AddComputerDialog", () => ({ AddComputerDialog: () => createElement("div", { "data-enroll-dialog": "" }) }));

const { TeamMapPage } = await import("../TeamMapPage");

function bot(id: string, name: string, section: string, extra: Partial<Bot> = {}): Bot {
  return {
    id, name, section, title: "", description: "", threadId: `${id}-chat`, color: "blue", notifications: true,
    unread: false, busy: false, messages: [], modelSelection: { instanceId: "demo", model: "", auto: true },
    tasks: [{ threadId: `${id}-chat`, title: "Chat", createdAt: 1 }], ...extra,
  } as Bot;
}

class MapResizeObserver {
  constructor(private readonly callback: () => void) {}
  observe(element: Element) {
    Object.defineProperty(element, "currentCSSZoom", { configurable: true, value: fixture.zoom });
    Object.defineProperty(element, "getBoundingClientRect", { configurable: true, value: () => ({
      width: fixture.width, height: 520, left: 0, right: fixture.width, top: 0, bottom: 520,
    }) });
    this.callback();
  }
  disconnect() {}
}

describe("Team map inventory in My profile", () => {
  let root: Root;
  let host: HTMLDivElement;
  const query = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);
  const click = async (selector: string) => {
    const element = query(selector);
    expect(element, selector).toBeTruthy();
    await act(async () => element!.click());
  };
  const button = (label: string) => [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === label);
  const clickText = async (label: string) => {
    const element = button(label);
    expect(element, label).toBeTruthy();
    await act(async () => element!.click());
  };
  const type = async (selector: string, value: string) => {
    const input = query<HTMLInputElement>(selector)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const mount = async () => {
    await act(async () => root.render(createElement(PageLookProvider, { value: "profile" }, createElement(TeamMapPage))));
  };

  beforeEach(() => {
    setLocale("en");
    fixture.width = 856;
    fixture.zoom = 1;
    fixture.sections = ["Research", "Studio"];
    fixture.fail = fixture.noHandoffs = false;
    fixture.admin = true;
    fixture.dispatch.mockClear();
    fixture.bots = [
      bot("ada", "Ada", "", { chiefOfStaff: true, busy: true }),
      bot("nimbus", "Nimbus", "Research", { activity: "waiting-on-you" }),
      bot("orion", "Orion", "Research"),
      bot("pixel", "Pixel", ""),
    ];
    vi.stubGlobal("ResizeObserver", MapResizeObserver);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("moves through Add with arrows and returns focus on Escape", async () => {
    await mount();
    const menu = query<HTMLDetailsElement>("[data-team-map-add]")!;
    const trigger = menu.querySelector("summary")!;
    trigger.focus();
    menu.open = true;
    const key = async (key: string) => act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    });
    await key("ArrowDown");
    expect(document.activeElement === menu.querySelector("[role=menuitem]")).toBe(true);
    await key("Escape");
    expect(menu.open).toBe(false);
    expect(document.activeElement === trigger).toBe(true);
  });

  it("closes shared instructions when the team disappears", async () => {
    await mount();
    await click("[data-team-key='Studio'] [data-team-map-team-more]");
    await clickText("Shared instructions");
    expect(query("[data-section-context-panel]")).toBeTruthy();
    fixture.sections = ["Research"];
    await mount();
    expect(query("[data-section-context-panel]")).toBeNull();
  });

  it("keeps the counts, the single Add menu, and the same enrollment dialog", async () => {
    await mount();
    expect(query("[data-page-subtitle]")?.textContent).toBe("4 bots · 2 teams · 6 handoffs in the last 7 days");
    expect(query("[data-team-map-computers]")).toBeNull();
    expect(query("[data-team-map-add] [role=menu]")?.textContent).toMatch(/Create team.*Import a plugin as a team.*Unattended computer.*Local VM/);
    await click("[data-team-map-unattended]");
    expect(query("[data-enroll-dialog]")).toBeTruthy();
  });

  it("filters bots, keeps team search in More, and reports both empty searches", async () => {
    await mount();
    await clickText("Waiting 1");
    expect(query("[data-bot-id=nimbus]")).toBeTruthy();
    expect(query("[data-bot-id=ada]")).toBeNull();
    expect(query("[data-bot-id=orion]")).toBeNull();
    await clickText("All 4");
    await type("[data-team-map-search]", "missing");
    expect(host.textContent).toContain("No bot matches this search.");
    await click("[data-team-map-menu] summary");
    await type("[aria-label='Find a team']", "missing");
    expect(query("[data-team-map-menu]")?.textContent).toContain("No team matches.");
    await type("[aria-label='Find a team']", "");
    await clickText("Research2");
    expect(query("[data-team-key='Studio']")).toBeNull();
    expect(query("[data-team-key='Research']")).toBeTruthy();
  });

  it("puts zoom and fit on the chart, and shows the legend, minimap, export and keyboard in More", async () => {
    await mount();
    const corner = query("[data-team-map-corner]");
    expect(corner?.querySelectorAll("button")).toHaveLength(3);
    const zoom = query("[data-team-map-zoom]")?.textContent;
    await click("[data-team-map-corner] button:nth-of-type(2)");
    expect(query("[data-team-map-zoom]")?.textContent).not.toBe(zoom);
    await click("[data-team-map-corner] button:nth-of-type(3)");
    expect(query("[data-team-map-menu]")?.textContent).toMatch(/Team.*Show handoffs.*Minimap.*Export image.*Keyboard.*Legend.*Delegates.*Reviews.*Running now/);
    await click("[data-team-map-menu] summary");
    await clickText("Minimap");
    expect(query("[data-team-map-minimap]")).toBeTruthy();
    await click("[data-team-map-busiest]");
    expect(query("[data-pair='ada:nimbus']")).toBeTruthy();
    expect(query("[aria-label='Open the handoff from Ada to Nimbus']")).toBeTruthy();
  });

  it("keeps the full bot card inside the canvas at extra large text size", async () => {
    fixture.zoom = 1.25;
    await mount();
    await click("[data-bot-id=ada]");
    const { left, top, width } = query("[data-team-map-popover]")!.style;
    expect((parseFloat(left) + parseFloat(width)) * fixture.zoom).toBeLessThanOrEqual(fixture.width);
    expect((parseFloat(top) + 294) * fixture.zoom).toBeLessThanOrEqual(520);
  });

  it("opens the bot popover, its handoffs, and each team's menu and computer", async () => {
    await mount();
    await click("[data-bot-id=ada]");
    const popover = query("[data-team-map-popover]")!;
    expect(popover.textContent).toMatch(/Ada.*Primary Bot.*Working.*Default model.*Auto.*Computer.*Show its handoffs.*Open chat.*Open page/);
    await click("[data-team-map-show-handoffs]");
    expect(query("[data-team-map-popover]")).toBeNull();
    expect(query("[data-team-map-detail]")?.textContent).toContain("Sent · 1");
    await click("[data-team-key='Research'] [data-team-map-team-more]");
    expect(query("[data-anchored-menu]")?.textContent).toMatch(/Move bots to Research.*Shared instructions.*Team memory.*Rename team.*Delete team/);
    await click("[aria-label='Computer for Research team: Studio computer']");
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "showRemoteSessions" });
  });

  it("keeps the per-team phone list, its row menus and its move confirmation", async () => {
    fixture.width = 358;
    await mount();
    expect(query("[data-team-map-mobile]")).toBeTruthy();
    expect(query("[data-team-map-corner]")).toBeNull();
    expect(query("[data-team-key='Research'] [data-team-map-team-more]")).toBeTruthy();
    expect(query("[data-team-key=''] [data-bot-id=pixel]")).toBeTruthy();
    expect(query("[data-pair='ada:nimbus']")?.textContent).toContain("· 6");
    await click("[aria-label='More for Nimbus']");
    const menu = query("[data-anchored-menu]")!;
    expect(menu.textContent).toMatch(/Open chat.*Move down.*Move to team.*Open page/);
    expect(menu.textContent).not.toContain("Move up");
    await clickText("Move down");
    expect([...document.querySelectorAll("[data-team-key='Research'] [data-bot-id]")].map((item) => item.getAttribute("data-bot-id"))).toEqual(["orion", "nimbus"]);
    await click("[aria-label='More for Nimbus']");
    await clickText("Move to team");
    await clickText("Studio");
    expect(document.body.textContent).toContain("Move Nimbus to Studio?");
  });

  it("keeps the empty team, empty handoffs, solo member notice, and dismissible error", async () => {
    fixture.admin = false;
    fixture.fail = true;
    await mount();
    expect(query("[data-team-key='Studio']")?.textContent).toContain("Drag bots here");
    expect(query("[data-team-map-admin-only]")).toBeTruthy();
    expect(query("[data-team-map-add]")?.textContent).not.toContain("Local VM");
    expect(query("[data-team-map-add]")?.textContent).not.toContain("Create team");
    expect(query("[role=alert]")?.textContent).toContain("Team map unavailable");
    await click("[role=alert] button");
    expect(query("[role=alert]")).toBeNull();
    await click("[data-team-map-busiest]");
    expect(query("[data-team-map-detail]")?.textContent).toContain("No handoffs in the last 7 days.");
  });
});
