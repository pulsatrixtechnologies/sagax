// @vitest-environment happy-dom
// The Tailcat screen in the chat (owner 2026-10-22, session 8F2NZU: "c'est 0 le
// comportement voulu"): the bot computer's own screen card and window, with
// a remote session as their source. Take control never opens the Computer
// tab; the window drives #950's live control WebSocket.
import { Fragment, act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RemoteSessionView } from "../../../shared/remote-session";
import { setLocale, t } from "@/lib/i18n";
import { useFocusedRemoteSession } from "@/lib/remote-session-focus";
import { StoreProvider } from "@/state/store";
import { toAdminRow } from "../../../shared/remote-session-admin";
import { RemoteSessionCard } from "./RemoteSessionCard";
import { viewFromRow } from "./RemoteSessionsTable";
import {
  RemoteLiveScreen,
  RemoteScreenCard,
  remoteControllable,
  remoteHasScreen,
  remoteScreenCaption,
  remoteScreenProblem,
  remoteScreenState,
} from "./RemoteScreenCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ADDRESS = "tcABCDEFGHJKMNPQRSTUVWXYZ234567890abcd";
const view: RemoteSessionView = {
  id: "8f2a0c1d2e3f",
  code: "8F2NZU",
  state: "connected",
  os: "windows",
  elevated: false,
  endAt: "2026-10-22T17:00:00.000Z",
  hostname: "POSTE-02",
  osName: "Windows 11 Professionnel",
  user: "exemple\\usager",
  inventory: "ready",
  suggestions: [],
};

/** A WebSocket the test drives: records what the page sends. */
class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket | null = null;
  readyState = 0;
  binaryType = "blob";
  sent: string[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((message: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) { FakeSocket.last = this; }
  send(data: string) { this.sent.push(data); }
  close() { this.closed = true; this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
}

let host: HTMLDivElement;
let root: Root;
let requests: Array<{ url: string; method: string }>;
let screenOk: boolean;

beforeEach(() => {
  setLocale("fr");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  requests = [];
  screenOk = true;
  FakeSocket.last = null;
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:screen-1", revokeObjectURL: () => undefined }));
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, method: init?.method ?? "GET" });
    if (url.endsWith("/screen")) {
      return screenOk
        ? new Response(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" }), { status: 200 })
        : new Response(JSON.stringify({ error: "The screen is not available." }), { status: 404 });
    }
    if (url.endsWith("/close")) return new Response(JSON.stringify({ session: { ...view, state: "ended" } }), { status: 200 });
    return new Response("{}", { status: 200 });
  }));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setLocale("en");
});

const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
const click = async (selector: string) => {
  const element = $(selector);
  if (!element) throw new Error(`missing ${selector}`);
  await act(async () => { element.click(); });
};
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((entry) => entry.getAttribute("aria-label") === label || entry.textContent?.trim() === label);

describe("the screen's state and words", () => {
  it("names the computer, and says why there is no picture instead of n/a", () => {
    expect(remoteScreenCaption(view)).toBe("Écran de POSTE-02");
    expect(remoteScreenCaption({ ...view, hostname: `${ADDRESS}` })).toBe("Écran de 8F2NZU");
    expect(remoteScreenState(view, { shot: "blob:1", missed: false, paused: false })).toBe("running");
    expect(remoteScreenState(view, { shot: "blob:1", missed: false, paused: true })).toBe("paused");
    expect(remoteScreenState(view, { shot: null, missed: false, paused: false })).toBe("starting");
    expect(remoteScreenState({ ...view, state: "ended" }, { shot: null, missed: false, paused: false })).toBe("off");
    const outside = { ...view, inventory: "no-tunnel" as const };
    expect(remoteScreenState(outside, { shot: null, missed: true, paused: false })).toBe("error");
    expect(remoteScreenProblem(outside, true)).toBe(t("remoteSession.inventory.no-tunnel"));
    expect(remoteScreenProblem({ ...view, inventory: "no-answer" }, true)).toBe("Le poste ne répond pas. Sagax réessaie.");
    // D-20261206-089: the denied line was the long macOS paragraph; mockup B
    // (D-20261216-019) shortened it to the blocking fact, the fix moved to the
    // button, and a Wayland-only computer gets its own read-only line.
    expect(remoteScreenProblem({ ...view, os: "macos", screenDenied: true }, true)).toBe(t("remoteSession.screenDenied"));
    expect(remoteScreenProblem({ ...view, os: "linux", screenReadOnly: true }, true)).toBe(t("remoteSession.screenReadOnly"));
    expect(remoteScreenProblem(view, true)).toBe(t("remoteSession.screenFailed"));
    expect(remoteScreenProblem({ ...view, inventory: "pending" }, true)).toBeUndefined();
  });

  it("offers Take control on Windows once the OS is known, and no screen on a server without a desktop", () => {
    expect(remoteControllable(view)).toBe(true);
    expect(remoteControllable({ ...view, os: "macos" })).toBe(false);
    expect(remoteControllable({ ...view, osKnown: false })).toBe(false);
    expect(remoteControllable({ ...view, os: "linux", client: "app", screenReadOnly: true })).toBe(false);
    expect(remoteControllable({ ...view, os: "macos", client: "app", screenDenied: true })).toBe(false);
    expect(remoteHasScreen(view)).toBe(true);
    expect(remoteHasScreen({ ...view, headless: true })).toBe(false);
    expect(remoteHasScreen({ ...view, state: "ended" })).toBe(false);
  });
});

describe("the chat screen card", () => {
  it("is the bot computer's screen card with the remote session as its source", async () => {
    act(() => root.render(createElement(RemoteScreenCard, { botId: "wren", view })));
    await flush();
    const figure = $("[data-computer-screen]")!;
    expect(figure.dataset.computerSource).toBe("remote");
    expect(figure.dataset.computerScreen).toBe("running");
    expect($("figcaption")!.textContent).toBe("Écran de POSTE-02");
    expect($("[data-remote-session-shot]")!.getAttribute("src")).toBe("blob:screen-1");
    // the bot computer's centered pill and bottom bar
    expect($("[data-take-control]")!.textContent).toContain(t("sandboxDesktop.takeControl"));
    expect($("[data-screen-controls]")).not.toBeNull();
    expect(requests.filter((request) => request.url.endsWith("/screen"))).toHaveLength(1);
    expect(document.body.innerHTML).not.toContain(ADDRESS);
  });

  it("is a compact screen in the chat, enlarged to the chat width on demand (#1499)", async () => {
    act(() => root.render(createElement(RemoteScreenCard, { botId: "wren", view })));
    await flush();
    const card = $("[data-remote-screen-card]")!;
    expect(card.className).toContain("max-w-md");
    const toggle = $("[data-remote-screen-size]")!;
    expect(toggle.dataset.remoteScreenSize).toBe("compact");
    expect(toggle.getAttribute("aria-label")).toBe(t("remoteSession.screenExpand"));
    await click("[data-remote-screen-size]");
    expect($("[data-remote-screen-card]")!.className).not.toContain("max-w-md");
    expect($("[data-remote-screen-size]")!.getAttribute("aria-label")).toBe(t("remoteSession.screenShrink"));
    await click("[data-remote-screen-size]");
    expect($("[data-remote-screen-card]")!.className).toContain("max-w-md");
  });

  it.each(["macos", "linux"] as const)("offers control over an enrolled %s app picture but not a script picture", async (os) => {
    const render = (client: "app" | "script") => act(() => root.render(createElement(RemoteScreenCard, {
      botId: "wren", view: { ...view, os, client },
    })));
    render("script");
    await flush();
    expect($("[data-remote-session-shot]")).not.toBeNull();
    expect($("[data-take-control]")).toBeNull();
    render("app");
    await flush();
    expect($("[data-take-control]")).not.toBeNull();
  });

  it("says why a Mac without a tunnel has no picture", async () => {
    screenOk = false;
    act(() => root.render(createElement(RemoteScreenCard, { botId: "wren", view: { ...view, os: "macos", inventory: "no-tunnel" } })));
    await flush();
    expect($("[data-computer-screen]")!.dataset.computerScreen).toBe("error");
    expect($("[data-take-control]")).toBeNull();
    expect(document.body.textContent).toContain(t("remoteSession.inventory.no-tunnel"));
    expect(document.body.textContent).not.toContain("n/a");
  });

  it("says what blocks a denied Mac screen and opens the settings pane (mockup B)", async () => {
    screenOk = false;
    const open = vi.fn(async () => undefined);
    (window as unknown as { ogb?: { permOpenSettings: typeof open } }).ogb = { permOpenSettings: open };
    act(() => root.render(createElement(RemoteScreenCard, { botId: "wren", view: { ...view, os: "macos", screenDenied: true } })));
    await flush();
    expect($("[data-computer-screen]")!.dataset.computerScreen).toBe("error");
    expect($("[data-screen-empty] [role=status]")!.textContent).toBe("Le Mac refuse la capture : deux permissions manquent.");
    expect($("[data-screen-hint]")!.textContent).toBe(t("remoteSession.screenDeniedHint"));
    expect($("[data-computer-screen] [data-controls]")!.className).not.toContain("aspect-[16/10]");
    const settings = button(t("remoteSession.openMacSettings"));
    expect(settings).toBeDefined();
    await act(async () => { settings!.click(); });
    expect(open).toHaveBeenCalledWith("screen");
    (window as unknown as { ogb?: unknown }).ogb = undefined;
  });

  it.each([false, true])("shows Read only with Retry on Wayland (asks each time: %s)", async (screenAsks) => {
    screenOk = false;
    act(() => root.render(createElement(RemoteScreenCard, { botId: "wren", view: { ...view, os: "linux", screenReadOnly: true, screenAsks } })));
    await flush();
    expect($("[data-computer-screen]")!.dataset.computerScreen).toBe("error");
    expect($("[data-power=custom]")!.textContent).toContain(t("remoteSession.readOnlyState"));
    expect(document.body.textContent).toContain(t("remoteSession.screenReadOnlyHint"));
    const before = requests.filter((request) => request.url.endsWith("/screen")).length;
    await act(async () => { button(t("remoteSession.retry"))!.click(); });
    expect(requests).toContainEqual({ url: `/api/bots/wren/remote-sessions/${view.id}/os`, method: "POST" });
    if (screenAsks) {
      expect(requests.some((request) => request.url.endsWith("/screen"))).toBe(false);
      return;
    }
    await flush();
    expect(requests.filter((request) => request.url.endsWith("/screen")).length).toBeGreaterThan(before);
  });

  it("pauses and resumes the live picture", async () => {
    act(() => root.render(createElement(RemoteScreenCard, { botId: "wren", view })));
    await flush();
    await act(async () => { button(t("computerScreen.pause"))!.click(); });
    expect($("[data-computer-screen]")!.dataset.computerScreen).toBe("paused");
    const polled = requests.length;
    await flush();
    expect(requests.length).toBe(polled);
    await act(async () => { button(t("computerScreen.resume"))!.click(); });
    await flush();
    expect($("[data-computer-screen]")!.dataset.computerScreen).toBe("running");
    expect(requests.length).toBeGreaterThan(polled);
  });

  it("ends the session on a second Stop only", async () => {
    act(() => root.render(createElement(RemoteScreenCard, { botId: "wren", view })));
    await flush();
    await act(async () => { button(t("computerScreen.stop"))!.click(); });
    expect($("[data-remote-stop-confirm]")!.textContent).toBe(t("remoteSession.confirmStop"));
    expect(requests.some((request) => request.url.endsWith("/close"))).toBe(false);
    await act(async () => { button(t("computerScreen.stop"))!.click(); });
    await flush();
    expect(requests.filter((request) => request.url.endsWith(`/remote-sessions/${view.id}/close`) && request.method === "POST")).toHaveLength(1);
  });
});

describe("Take control: the bot computer's window over the live control socket", () => {
  it("switches the picture and its pointer surface to actual size and back to fit", async () => {
    act(() => root.render(createElement(RemoteScreenCard, { botId: "wren", view })));
    await flush();
    await click("[data-take-control]");
    await flush();
    const surface = $("[data-remote-control-viewport]")!;
    const image = surface.querySelector("img")!;
    expect(image.classList.contains("object-contain")).toBe(true);

    await click("[data-remote-view-actual]");
    expect(image.classList.contains("max-w-none")).toBe(true);
    expect(surface.classList.contains("w-max")).toBe(true);
    expect($("[data-remote-live-screen]")!.classList.contains("overflow-auto")).toBe(true);

    await click("[data-remote-view-fit]");
    expect(image.classList.contains("object-contain")).toBe(true);
    expect(surface.classList.contains("w-max")).toBe(false);
    expect($("[data-remote-live-screen]")!.classList.contains("overflow-auto")).toBe(false);
  });

  it("opens the window (never the Computer tab), grants control, releases it and closes the socket", async () => {
    act(() => root.render(createElement(RemoteScreenCard, { botId: "wren", view })));
    await flush();
    await click("[data-take-control]");
    const dialog = $("[data-sandbox-takeover]")!;
    expect(dialog).not.toBeNull();
    // #3386: the full window is itself the dialog
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-label")).toBe("Écran de POSTE-02");
    expect(dialog.getAttribute("data-power")).toBe("running");
    expect(dialog.textContent).toContain(t("sandboxDesktop.controlling"));
    expect(dialog.textContent).toContain(t("sandboxDesktop.watching"));
    expect($("[data-takeover-control='release']")).not.toBeNull();
    // the chat card shows no second picture while the window has it
    expect($("[data-remote-takeover-open]")).not.toBeNull();

    const socket = FakeSocket.last!;
    expect(socket.url).toBe(`ws://${window.location.host}/api/bots/wren/remote-sessions/${view.id}/control`);
    await act(async () => { socket.open(); });
    // the v4 handshake goes out first, then the grant
    expect(socket.sent).toEqual([JSON.stringify({ t: "hello", caps: ["typed", "screens"] }), JSON.stringify({ t: "grant", on: true })]);
    expect($("[data-remote-live-screen]")!.dataset.remoteInput).toBe("none");
    await act(async () => { socket.onmessage?.({ data: new Uint8Array([255, 216]).buffer }); });
    expect($("[data-remote-live-screen]")!.dataset.remoteInput).toBe("control");

    await click("[data-takeover-control='release']");
    expect(socket.sent.at(-1)).toBe(JSON.stringify({ t: "grant", on: false }));
    expect($("[data-remote-live-screen]")!.dataset.remoteInput).toBe("none");
    expect(socket.closed).toBe(false);

    await click("[data-takeover-close]");
    expect($("[data-sandbox-takeover]")).toBeNull();
    expect(socket.closed).toBe(true);
  });

  it("fills the window's bar once the caps announce the pieces", async () => {
    act(() => root.render(createElement(RemoteScreenCard, { botId: "wren", view })));
    await flush();
    await click("[data-take-control]");
    const toolbar = $("[data-remote-toolbar]")!;
    expect(toolbar).not.toBeNull();
    // no caps yet: only the Fit / Actual size toggle stays in the bar
    expect(toolbar.querySelector("[data-remote-view-toggle]")).not.toBeNull();
    expect(toolbar.querySelector("[data-remote-screen-picker]")).toBeNull();
    expect(toolbar.querySelector("[data-remote-clipboard-chip]")).toBeNull();
    expect(toolbar.querySelector("[data-remote-sound-button]")).toBeNull();

    const socket = FakeSocket.last!;
    await act(async () => {
      socket.open();
      socket.onmessage?.({ data: JSON.stringify({ t: "caps", caps: ["typed", "screens", "clip", "audio"] }) });
    });
    expect(toolbar.querySelector("[data-remote-screen-picker]")).toBeNull();
    await act(async () => {
      socket.onmessage?.({ data: JSON.stringify({
        t: "meta", w: 800, h: 600, screen: "left",
        screens: [{ id: "left", name: "Left" }, { id: "right", name: "Right" }],
      }) });
    });
    expect(toolbar.querySelector("[data-remote-screen-picker]")).not.toBeNull();
    await click("[data-remote-screen-picker] button:last-child");
    expect(socket.sent.at(-1)).toBe(JSON.stringify({ t: "screen", id: "right" }));
    expect(toolbar.querySelector("[data-remote-clipboard-chip]")).not.toBeNull();
    expect(toolbar.querySelector("[data-remote-sound-button]")).not.toBeNull();
  });
});

describe("a computer whose person accepts each viewing", () => {
  const asks: RemoteSessionView = { ...view, screenAsks: true };
  const pictures = () => requests.filter((request) => request.url.endsWith("/screen")).length;
  const window_ = () => act(() => root.render(createElement(RemoteLiveScreen, { botId: "wren", view: asks, control: true })));
  const say = (message: unknown) => act(async () => { FakeSocket.last!.onmessage?.({ data: JSON.stringify(message) }); });

  it("draws nothing in the window until the stream's first frame, and nothing after its end", async () => {
    window_();
    await flush();
    await act(async () => { FakeSocket.last!.open(); });
    expect($("[data-remote-session-shot]")).toBeNull();
    expect(document.body.textContent).toContain(t("remoteSession.screenLoading"));
    await act(async () => { FakeSocket.last!.onmessage?.({ data: new Uint8Array([255, 216]).buffer }); });
    expect($("[data-remote-session-shot]")).not.toBeNull();
    await say({ t: "closed", reason: "host_closed" });
    await flush();
    expect($("[data-remote-session-shot]")).toBeNull();
    expect(document.body.textContent).toContain(t("remoteControl.ended"));
    expect(document.body.textContent).not.toContain(t("remoteSession.screenLoading"));
    expect(pictures()).toBe(0);
  });

  it("draws nothing after a refusal", async () => {
    window_();
    await act(async () => { FakeSocket.last!.open(); });
    await say({ t: "closed", reason: "host_closed" });
    await flush();
    expect($("[data-remote-session-shot]")).toBeNull();
    expect(pictures()).toBe(0);
  });

  it.each(["windows", "macos", "linux"] as const)("opens Take control on %s without requesting a picture first", async (os) => {
    act(() => root.render(createElement(RemoteScreenCard, { botId: "wren", view: { ...asks, os } })));
    await flush();
    expect($("[data-computer-screen]")!.dataset.computerScreen).toBe("running");
    expect($("[data-remote-session-shot]")).toBeNull();
    await act(async () => { button(t("remoteSession.takeControl"))!.click(); });
    await flush();
    expect($("[data-sandbox-takeover]")).not.toBeNull();
    expect(pictures()).toBe(0);
  });

  it("opens the same window from the Remote sessions page", () => {
    const row = toAdminRow({
      id: view.id, code: view.code, os: "windows", elevated: false, endAt: view.endAt, state: "connected",
      createdAt: 0, ownerId: "a", botId: "wren", reachable: true, screenAsks: true,
    }, { botLabel: "Wren", now: 0 });
    expect(viewFromRow(row).screenAsks).toBe(true);
  });

  it("still has the computer read again while its facts are missing, and draws no picture from it", async () => {
    act(() => root.render(createElement(RemoteScreenCard, { botId: "wren", view: { ...asks, inventory: "no-answer" } })));
    await flush();
    expect(pictures()).toBe(1);
    expect($("[data-remote-session-shot]")).toBeNull();
    act(() => root.render(createElement(RemoteScreenCard, { botId: "wren", view: asks })));
    await flush();
    expect(pictures()).toBe(1);
    expect($("[data-computer-screen]")!.dataset.computerScreen).toBe("running");
  });
});

describe("the chat card for a remote session", () => {
  it("puts the screen card first and the facts card under it", async () => {
    act(() => root.render(createElement(StoreProvider, null, createElement(RemoteSessionCard, { botId: "wren", threadId: "thread-1", view }))));
    await flush();
    const order = [...document.querySelectorAll("[data-remote-screen-card], [data-remote-session-card]")].map((node) => node.hasAttribute("data-remote-screen-card") ? "screen" : "facts");
    expect(order).toEqual(["screen", "facts"]);
    // the facts card keeps its details folded and carries no Take control of its own
    expect($("[data-remote-details]")).toBeNull();
    expect($("[data-remote-session-card] [data-remote-take-control]")).toBeNull();
  });

  it("shows no screen on a server without a desktop and says shell only", async () => {
    act(() => root.render(createElement(StoreProvider, null, createElement(RemoteSessionCard, { botId: "wren", threadId: "thread-1", view: { ...view, headless: true } }))));
    await flush();
    expect($("[data-remote-screen-card]")).toBeNull();
    expect($("[data-remote-headless]")!.textContent).toBe("Serveur sans interface : shell seulement");
    expect(requests.some((request) => request.url.endsWith("/screen"))).toBe(false);
  });

  it("says why the facts are missing and lets the technician name an unknown OS", async () => {
    act(() => root.render(createElement(StoreProvider, null, createElement(RemoteSessionCard, {
      botId: "wren", threadId: "thread-1", view: { ...view, hostname: undefined, osName: undefined, user: undefined, os: "windows", osKnown: false, inventory: "os-unknown" },
    }))));
    await flush();
    expect($("[data-remote-facts-notice]")!.dataset.remoteFactsNotice).toBe("os-unknown");
    // the poste row says OS inconnu, never a guessed Windows (8F2NZU was a Mac)
    expect($("[data-remote-field=poste]")!.textContent).toContain("OS inconnu");
    expect($("[data-remote-field=poste]")!.textContent).not.toContain("Windows");
    expect(document.body.textContent).not.toContain("n/a");
    await click("[data-remote-os=macos]");
    await flush();
    expect(requests).toContainEqual({ url: `/api/bots/wren/remote-sessions/${view.id}/os`, method: "POST" });
  });
});

describe("the replacement session (review of #9131)", () => {
  const REPLACEMENT = "111111111111";
  const focused: (string | null)[] = [];
  function Probe() {
    const id = useFocusedRemoteSession("wren");
    useEffect(() => { focused.push(id); }, [id]);
    return null;
  }
  /** Mount the card the same way every time (one Fragment child, never a bare
   * card), so a second mount hands the SAME instance another session. */
  async function mount(next: RemoteSessionView = view) {
    act(() => root.render(createElement(Fragment, null, createElement(Probe), createElement(RemoteScreenCard, { botId: "wren", view: next }))));
    await flush();
  }
  /** One card with its window open while the link drops and recovery renews
   * the session: the replacement is live and the shared choice followed it. */
  async function renewToReplacement() {
    focused.length = 0;
    const statuses: unknown[] = [
      { renewable: true },
      { session: null },
      { session: { id: REPLACEMENT, state: "connected" } },
    ];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, method: init?.method ?? "GET" });
      if (url.endsWith("/screen")) return new Response(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" }), { status: 200 });
      if (url.endsWith("/resume")) return new Response(JSON.stringify({ session: REPLACEMENT, botId: "wren" }), { status: 200 });
      if (url.endsWith("/close")) return new Response(JSON.stringify({ session: { ...view, state: "ended" } }), { status: 200 });
      if (init?.method === undefined && /remote-sessions\/[a-f0-9]{12}$/.test(url)) {
        const next = statuses.shift();
        return new Response(JSON.stringify(next ?? { session: null }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    }));
    await mount();
    await click("[data-take-control]");
    const socket = FakeSocket.last!;
    await act(async () => { socket.open(); socket.onmessage?.({ data: new Uint8Array([255, 216]).buffer }); });
    // the link drops: recovery renews into the replacement session
    await act(async () => { socket.onclose?.(); await new Promise((resolve) => setTimeout(resolve, 2600)); });
    expect(FakeSocket.last!.url).toContain(`/${REPLACEMENT}/control`);
    await act(async () => { FakeSocket.last!.open(); FakeSocket.last!.onmessage?.({ data: new Uint8Array([255, 216]).buffer }); });
    // the shared choice followed the replacement
    expect(focused.at(-1)).toBe(REPLACEMENT);
  }

  it("Stop, the shared choice and the reopened window all follow the replacement", async () => {
    await renewToReplacement();
    // Stop closes the replacement, never the original
    await click("[data-takeover-close]");
    await act(async () => { button(t("computerScreen.stop"))!.click(); });
    await act(async () => { button(t("computerScreen.stop"))!.click(); });
    await flush();
    expect(requests.some((request) => request.url.endsWith(`/remote-sessions/${REPLACEMENT}/close`) && request.method === "POST")).toBe(true);
    expect(requests.some((request) => request.url.endsWith(`/remote-sessions/${view.id}/close`))).toBe(false);
    // a window reopened on the card streams the replacement
    await click("[data-take-control]");
    expect(FakeSocket.last!.url).toContain(`/${REPLACEMENT}/control`);
  });

  it("follows the owner to another session handed to the same card (review of #10502)", async () => {
    await renewToReplacement();
    await click("[data-takeover-close]");
    // the Computer tab keeps one card and switches hosts on it: the view is now
    // an unrelated session, so the replacement identity ends here
    const OTHER = "222222222222";
    const before = requests.length;
    await mount({ ...view, id: OTHER, code: "2G4HKM", hostname: "POSTE-03" });
    const polled = requests.slice(before).filter((request) => request.url.endsWith("/screen"));
    expect(polled.map((request) => request.url)).toEqual([`/api/bots/wren/remote-sessions/${OTHER}/screen`]);
    expect(polled.some((request) => request.url.includes(REPLACEMENT))).toBe(false);
    expect($("figcaption")!.textContent).toBe("Écran de POSTE-03");
    // Stop closes the session the card shows, never the replacement
    await act(async () => { button(t("computerScreen.stop"))!.click(); });
    await act(async () => { button(t("computerScreen.stop"))!.click(); });
    await flush();
    expect(requests.some((request) => request.url.endsWith(`/remote-sessions/${OTHER}/close`) && request.method === "POST")).toBe(true);
    expect(requests.some((request) => request.url.endsWith(`/remote-sessions/${REPLACEMENT}/close`))).toBe(false);
    // a window reopened on the card is the shown session, not the replacement
    await click("[data-take-control]");
    expect(FakeSocket.last!.url).toContain(`/${OTHER}/control`);
  });
});
