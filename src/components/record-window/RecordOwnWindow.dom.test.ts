// @vitest-environment happy-dom
// A record's window outside the app (M-20261210-006): the record window's head
// offers « Open in a window » in the desktop app only, beside its close; the
// record's own window draws the same record window filling it, with « Put back
// in the app »; Ask from there reaches the conversation the record was opened
// from; the main window puts a record back inside. Nothing leaves the test:
// fetch is a stand-in console and the desktop bridge a stub.
import { createElement, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { answer, nimbusProduct, ticketCard, TICKET_REF } from "@/lib/record-card-fixtures";
import { resetPersonProducts, seedPersonProducts } from "@/lib/person-products";
import { resetRecordCards } from "@/lib/record-cards";
import { resetRecordDetail } from "@/components/useRecordDetail";
import * as drafts from "@/lib/drafts";
import * as ownWindows from "@/lib/record-own-windows";
import { RECORD_WINDOW_CHANNEL, recordOwnWindowsKey, recordWindowId } from "@/lib/record-own-windows";
import { BotEditorStore, initialState, type AppState, type useStore } from "@/state/store";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { RecordOwnWindowsHost, RecordOwnWindowView } from "./RecordOwnWindow";

vi.mock("@/lib/drafts", async (original) => ({ ...(await original<typeof import("@/lib/drafts")>()), appendComposerDraft: vi.fn() }));
vi.mock("@/lib/record-own-windows", async (original) => {
  const real = await original<typeof import("@/lib/record-own-windows")>();
  return { ...real, postRecordWindowMessage: vi.fn(), showMainWindow: vi.fn() };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LINK = "sagax://record/nimbus_desk/ticket/481516";
// The fake store names the person before a record can be handed off or restored.
const PERSON = "pr_ada";
const OTHER = "pr_lin";
const WINDOW_ID = recordWindowId(TICKET_REF, PERSON);

function asPerson(child: ReturnType<typeof createElement>, principalId: string | null = PERSON) {
  const config = { viewer: { principalId } } as AppState["config"];
  const value: ReturnType<typeof useStore> = {
    state: { ...initialState, config }, dispatch: vi.fn(),
    flushBotPatches: vi.fn(), refreshInstances: vi.fn(), refreshModels: vi.fn(),
  };
  return createElement(BotEditorStore, { value, children: child });
}
let host: HTMLDivElement;
let root: Root;
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const card = () => document.querySelector<HTMLElement>("[data-record-card]");
const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

function desktopBridge(result: "created" | "focused" = "created") {
  const closed: Array<(detail: { botId: string; artifactId: string }) => void> = [];
  const open = vi.fn(async (_request: Record<string, unknown>) => result);
  const close = vi.fn(async () => true);
  window.ogb = { artifactWindow: { open, close, onClosed: (cb: (detail: { botId: string; artifactId: string }) => void) => { closed.push(cb); return () => {}; } } } as unknown as typeof window.ogb;
  return { open, close, closed };
}
/** What another window of this server says (the storage path of postAcrossWindows). */
function fromAnotherWindow(message: Record<string, unknown>) {
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: RECORD_WINDOW_CHANNEL, newValue: JSON.stringify(message) })); });
}
function keepEntry(extra: Record<string, unknown> = {}, owner = PERSON) {
  localStorage.setItem(recordOwnWindowsKey(owner)!, JSON.stringify([{ windowId: recordWindowId(TICKET_REF, owner), owner, botId: "bot-1", record: TICKET_REF, label: "#481516", draftId: "bot:bot-1:t-1", title: "Billet #481516", ...extra }]));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  setLocale("fr");
  document.documentElement.dataset.reducedMotion = "true";
  localStorage.clear();
  resetRecordCards();
  resetRecordDetail();
  resetPersonProducts();
  seedPersonProducts([nimbusProduct()]);
  vi.mocked(ownWindows.postRecordWindowMessage).mockClear();
  vi.mocked(ownWindows.showMainWindow).mockClear();
  vi.mocked(drafts.appendComposerDraft).mockClear();
  vi.stubGlobal("fetch", vi.fn(async () => json(answer(ticketCard(Date.now(), "fr")))));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  delete document.documentElement.dataset.reducedMotion;
  delete (window as { ogb?: unknown }).ogb;
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function openInApp() {
  await act(async () => root.render(asPerson(createElement(ChatMarkdown, { text: `[#481516](${LINK})`, botId: "bot-1", draftId: "bot:bot-1:t-1", message: { threadId: "t-1", messageId: "m-1" } }))));
  await act(async () => { host.querySelector<HTMLElement>("[data-record-link]")!.click(); });
  await advance(50);
}

describe("« Open in a window » in the record window's head", () => {
  it("is shown in the desktop app, beside the close, with the page's words", async () => {
    desktopBridge();
    await openInApp();
    const head = card()!.querySelector("[data-record-window-head]")!;
    const control = head.querySelector<HTMLButtonElement>("[data-record-own-window-open]");
    expect(control).not.toBeNull();
    expect(control!.getAttribute("aria-label")).toBe("Ouvrir dans une fenêtre");
    expect(control!.title).toBe("Ouvrir dans une fenêtre");
    expect(head.querySelector("[aria-label=Fermer]")).not.toBeNull();
    // the frame inside the app keeps its handles and its own place
    expect(card()!.querySelector("[data-record-window-own]")).toBeNull();
    expect(card()!.querySelectorAll("[data-record-window-edge]").length).toBeGreaterThan(0);
  });

  it("is not shown in a browser, nor on iPhone or iPad (no desktop window there)", async () => {
    await openInApp();
    expect(card()!.querySelector("[data-record-window-head]")).not.toBeNull();
    expect(card()!.querySelector("[data-record-own-window-open]")).toBeNull();
  });

  it("hands the record to its window and lets the window inside go once the new one shows it", async () => {
    const { open } = desktopBridge("created");
    await openInApp();
    await act(async () => { card()!.querySelector<HTMLButtonElement>("[data-record-own-window-open]")!.click(); });
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]![0]).toMatchObject({ botId: "bot-1", artifactId: WINDOW_ID, title: "Billet #481516 · Imprimante de l'accueil hors ligne depuis lundi" });
    expect(open.mock.calls[0]![0]).toHaveProperty("width");
    expect(ownWindows.recordOwnWindow(WINDOW_ID, PERSON)).toMatchObject({ record: TICKET_REF, label: "#481516", draftId: "bot:bot-1:t-1" });
    // until the new window shows the record, the one inside stays: never an empty screen
    expect(card()).not.toBeNull();
    fromAnotherWindow({ type: "shown", windowId: WINDOW_ID });
    await advance(200);
    expect(card()).toBeNull();
  });

  it("brings an open window forward and closes the one inside at once", async () => {
    desktopBridge("focused");
    await openInApp();
    await act(async () => { card()!.querySelector<HTMLButtonElement>("[data-record-own-window-open]")!.click(); });
    await advance(200);
    expect(card()).toBeNull();
  });
});

describe("the record's own window", () => {
  async function renderView() {
    window.artifactWindowSelf = { showMain: vi.fn(async () => true) } as unknown as typeof window.artifactWindowSelf;
    const close = vi.spyOn(window, "close").mockImplementation(() => {});
    await act(async () => root.render(asPerson(createElement(RecordOwnWindowView, { windowId: WINDOW_ID }))));
    await advance(50);
    return { close };
  }
  afterEach(() => { delete (window as { artifactWindowSelf?: unknown }).artifactWindowSelf; });

  it("draws the same record window filling it, with « Put back in the app » and no handle", async () => {
    keepEntry();
    await renderView();
    const frame = host.querySelector<HTMLElement>("[data-record-window-own]")!;
    expect(frame).not.toBeNull();
    expect(frame.getAttribute("data-record-window")).toBe("nimbus_desk/ticket");
    expect(frame.style.width).toBe("");
    expect(frame.querySelectorAll("[data-record-window-edge]")).toHaveLength(0);
    expect(frame.querySelector("[data-record-own-window-open]")).toBeNull();
    const back = frame.querySelector<HTMLButtonElement>("[data-record-own-window-back]")!;
    expect(back.getAttribute("aria-label")).toBe("Remettre dans l’app");
    // its title is the record's: kind, number, title
    expect(document.title).toBe("Billet #481516 · Imprimante de l'accueil hors ligne depuis lundi");
    expect(ownWindows.postRecordWindowMessage).toHaveBeenCalledWith({ type: "shown", windowId: WINDOW_ID });
    expect(ownWindows.postRecordWindowMessage).toHaveBeenCalledWith({ type: "title", windowId: WINDOW_ID, title: "Billet #481516 · Imprimante de l'accueil hors ligne depuis lundi" });
  });

  it("puts the record back in the app: the app's window forward and told which record to take before closing", async () => {
    keepEntry();
    await renderView();
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-record-own-window-back]")!.click(); });
    expect(ownWindows.showMainWindow).toHaveBeenCalledTimes(1);
    expect(ownWindows.postRecordWindowMessage).toHaveBeenCalledWith({ type: "return", windowId: WINDOW_ID, record: TICKET_REF, label: "#481516" });
    // The main window closes it after it accepts the hand-off.
  });

  it("asks from here into the conversation it was opened from, the app's window brought forward", async () => {
    keepEntry();
    await renderView();
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-record-ask]")!.click(); });
    expect(ownWindows.showMainWindow).toHaveBeenCalledTimes(1);
    expect(ownWindows.postRecordWindowMessage).toHaveBeenCalledWith({ type: "ask", windowId: WINDOW_ID, record: TICKET_REF, label: "#481516" });
    // the composer is the main window's: nothing is written from this window
    expect(drafts.appendComposerDraft).not.toHaveBeenCalled();
  });

  it("offers no Ask for a record opened where no conversation was, as inside", async () => {
    keepEntry({ draftId: undefined });
    await renderView();
    expect(host.querySelector("[data-record-ask]")).toBeNull();
  });

  it("its close closes the window", async () => {
    keepEntry();
    const { close } = await renderView();
    await act(async () => { host.querySelector<HTMLButtonElement>("[aria-label=Fermer]")!.click(); });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("waits for identity and never displays another person's window", async () => {
    keepEntry({ label: "Private title" });
    const view = createElement(RecordOwnWindowView, { windowId: WINDOW_ID });
    await act(async () => root.render(asPerson(view, null)));
    expect(host.querySelector("[data-record-own-window-pending]")).not.toBeNull();
    await act(async () => root.render(asPerson(view, OTHER)));
    expect(host.querySelector("[data-record-own-window-missing]")).not.toBeNull();
    expect(host.textContent).not.toContain("Private title");
    expect(ownWindows.postRecordWindowMessage).not.toHaveBeenCalled();
  });

  it("says so when this device no longer knows its record", async () => {
    await renderView();
    expect(host.querySelector("[data-record-own-window-missing]")?.textContent).toContain("Rouvre la fiche");
  });
});

describe("the main window's side", () => {
  async function renderHost() {
    await act(async () => root.render(asPerson(createElement(RecordOwnWindowsHost))));
    await advance(10);
  }

  it("opens the kept records' windows again at start without the focus, and forgets one the person closes", async () => {
    keepEntry();
    const { open, closed } = desktopBridge();
    await renderHost();
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ artifactId: WINDOW_ID, focus: false }));
    act(() => { for (const cb of closed) cb({ botId: "bot-1", artifactId: WINDOW_ID }); });
    expect(localStorage.getItem(recordOwnWindowsKey(PERSON)!)).toBeNull();
  });

  it("closes the previous person's windows and ignores their queued hand-off", async () => {
    keepEntry();
    keepEntry({ draftId: "bot:bot-2:t-2" }, OTHER);
    const { open, close, closed } = desktopBridge();
    await renderHost();
    await act(async () => root.render(asPerson(createElement(RecordOwnWindowsHost), OTHER)));
    const newId = recordWindowId(TICKET_REF, OTHER);
    expect(close).toHaveBeenCalledWith(WINDOW_ID);
    expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ artifactId: newId, focus: false }));
    act(() => { for (const cb of closed) cb({ botId: "bot-1", artifactId: WINDOW_ID }); });
    fromAnotherWindow({ type: "ask", windowId: WINDOW_ID, record: TICKET_REF, label: "Private title" });
    fromAnotherWindow({ type: "return", windowId: WINDOW_ID, record: TICKET_REF, label: "Private title" });
    expect(drafts.appendComposerDraft).not.toHaveBeenCalled();
    expect(card()).toBeNull();
    expect(ownWindows.recordOwnWindow(newId, OTHER)?.draftId).toBe("bot:bot-2:t-2");
    expect(ownWindows.recordOwnWindow(WINDOW_ID, PERSON)).not.toBeNull();
  });

  it("puts Ask from a record's window in the composer of its conversation", async () => {
    keepEntry();
    desktopBridge();
    await renderHost();
    fromAnotherWindow({ type: "ask", windowId: WINDOW_ID, record: TICKET_REF, label: "#481516" });
    expect(drafts.appendComposerDraft).toHaveBeenCalledTimes(1);
    expect(vi.mocked(drafts.appendComposerDraft).mock.calls[0]![0]).toBe("bot:bot-1:t-1");
    expect(vi.mocked(drafts.appendComposerDraft).mock.calls[0]![1]).toContain(LINK);
  });

  it("opens a record put back in the app in the record window inside, the same one a chip opens", async () => {
    keepEntry();
    const { close } = desktopBridge();
    await renderHost();
    expect(card()).toBeNull();
    fromAnotherWindow({ type: "return", windowId: WINDOW_ID, record: TICKET_REF, label: "#481516" });
    await advance(50);
    expect(close).toHaveBeenCalledWith(WINDOW_ID);
    expect(card()?.getAttribute("role")).toBe("dialog");
    expect(card()!.querySelector("[data-record-window]")).not.toBeNull();
    // its chip is not seen: the record may not be named in the conversation on screen
    expect(host.querySelector("[data-record-returned]")?.hasAttribute("hidden")).toBe(true);
    // closed, it is gone, and nothing of it stays mounted
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await advance(200);
    expect(card()).toBeNull();
    expect(host.querySelector("[data-record-returned]")).toBeNull();
  });
});
