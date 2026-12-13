// @vitest-environment happy-dom
// A record's window outside the app (M-20261210-006): the record window's head
// offers « Open in a window » in the desktop app only, beside its close; the
// record's own window draws the same record window filling it, with « Put back
// in the app »; Ask from there reaches the conversation the record was opened
// from; the main window puts a record back inside. In the desktop app a chip
// opens its record outside by default, in one record window reused for the
// next record, with its back arrow (D-20261210-023). Nothing leaves the test:
// fetch is a stand-in console and the desktop bridge a stub.
import { createElement, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale, t } from "@/lib/i18n";
import { answer, companyCard, COMPANY_REF, nimbusProduct, ticketCard, TICKET_REF } from "@/lib/record-card-fixtures";
import { resetPersonProducts, seedPersonProducts } from "@/lib/person-products";
import { resetRecordCards } from "@/lib/record-cards";
import { resetRecordDetail } from "@/components/useRecordDetail";
import * as drafts from "@/lib/drafts";
import * as ownWindows from "@/lib/record-own-windows";
import { RECORD_WINDOW_CHANNEL, recordOwnWindowsKey, recordWindowId, recordWindowRequestKey, type OpenRecordOwnWindow, type RecordWindowOpenResult } from "@/lib/record-own-windows";
import { BotEditorStore, initialState, type AppState, type useStore } from "@/state/store";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { REDUCED_FADE_MS } from "@/components/MenuMotion";
import { RecordLink } from "@/components/RecordLink";
import { loadMarkdownEditorCore } from "@/components/markdown/MarkdownEditor";
import { markdownText, typeMarkdown } from "@/components/markdown/markdown-editor-test-utils";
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
const WINDOW_ID = recordWindowId(PERSON);

function asPerson(child: ReturnType<typeof createElement>, principalId: string | null = PERSON) {
  const config = { viewer: { principalId } } as AppState["config"];
  const value: ReturnType<typeof useStore> = {
    state: { ...initialState, config }, dispatch: vi.fn(),
    flushBotPatches: vi.fn(), refreshInstances: vi.fn(), refreshModels: vi.fn(),
  };
  return createElement(BotEditorStore, { value, children: child });
}
const COMPANY_LINK = "sagax://record/nimbus_desk/company/7310";
let host: HTMLDivElement;
let root: Root;
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const card = () => document.querySelector<HTMLElement>("[data-record-card]");
const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

function desktopBridge(result: "created" | "focused" | "refused" = "created") {
  const closed: Array<(detail: { botId: string; artifactId: string }) => void> = [];
  const open = vi.fn(async (_request: Record<string, unknown>) => result);
  const close = vi.fn(async () => true);
  const onRecordOpenRequest = vi.fn<NonNullable<NonNullable<NonNullable<typeof window.ogb>["artifactWindow"]>["onRecordOpenRequest"]>>(() => () => {});
  window.ogb = { artifactWindow: { open, close, onRecordOpenRequest, onClosed: (cb: (detail: { botId: string; artifactId: string }) => void) => { closed.push(cb); return () => {}; } } } as unknown as typeof window.ogb;
  return { open, close, closed, onRecordOpenRequest };
}
/** What another window of this server says (the storage path of postAcrossWindows). */
function fromAnotherWindow(message: Record<string, unknown>) {
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: RECORD_WINDOW_CHANNEL, newValue: JSON.stringify({ stamp: 1, ...message }) })); });
}
function recordEntry(extra: Record<string, unknown>, owner = PERSON) {
  return { windowId: recordWindowId(owner), owner, botId: "bot-1", record: TICKET_REF, label: "#481516", draftId: "bot:bot-1:t-1", title: "Billet #481516", at: 1, ...extra };
}
function keepEntry(extra: Record<string, unknown> = {}, owner = PERSON) {
  localStorage.setItem(recordOwnWindowsKey(owner)!, JSON.stringify([recordEntry(extra, owner)]));
}
/** A replacement goes through the pending slot so the note guard can decline it. */
function askNext(extra: Record<string, unknown>) {
  const key = recordWindowRequestKey(PERSON);
  localStorage.setItem(key, JSON.stringify(recordEntry(extra)));
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key })); });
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
  vi.stubGlobal("fetch", vi.fn(async (url: string) => json(answer(String(url).includes("/company/7310") ? companyCard(Date.now(), "fr") : ticketCard(Date.now(), "fr")))));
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

const chat = (text = `[#481516](${LINK})`) => createElement(ChatMarkdown, { text, botId: "bot-1", draftId: "bot:bot-1:t-1", message: { threadId: "t-1", messageId: "m-1" } });
async function openInApp() {
  await act(async () => root.render(asPerson(chat())));
  await act(async () => { host.querySelector<HTMLElement>("[data-record-link]")!.click(); });
  await advance(50);
}
/** In the desktop app a chip opens its record outside (D-20261210-023): the record window is
 * inside once put back from there, which opens it as RecordOwnWindowsHost does. */
async function putBackInApp() {
  await act(async () => root.render(asPerson(createElement(RecordLink, { record: TICKET_REF, draftId: "bot:bot-1:t-1", openPinned: true, children: "#481516" }))));
  await advance(50);
}

// in the desktop app these open the record window inside by putting it back from its own window,
// the way a record is inside there since D-20261210-023 (a chip opens it outside)
describe("« Open in a window » in the record window's head", () => {
  it("is shown in the desktop app, beside the close, with the page's words", async () => {
    desktopBridge();
    await putBackInApp();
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
    await putBackInApp();
    await act(async () => { card()!.querySelector<HTMLButtonElement>("[data-record-own-window-open]")!.click(); });
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]![0]).toMatchObject({ botId: "bot-1", artifactId: WINDOW_ID, title: "Billet #481516 · Imprimante de l'accueil hors ligne depuis lundi" });
    expect(open.mock.calls[0]![0]).toHaveProperty("width");
    expect(ownWindows.pendingRecordWindowRequest(PERSON)).toMatchObject({ record: TICKET_REF, label: "#481516", draftId: "bot:bot-1:t-1" });
    // until the new window shows the record, the one inside stays: never an empty screen
    expect(card()).not.toBeNull();
    // Flush the async hand-off before advancing fake time. React starts the pinned
    // window's reduced-motion fade only when it commits the close (D-20261206-089).
    await act(async () => { fromAnotherWindow({ type: "shown", windowId: WINDOW_ID }); });
    expect(card()?.getAttribute("aria-hidden")).toBe("true");
    await advance(REDUCED_FADE_MS);
    expect(card()).toBeNull();
  });

  it("brings an open window forward and closes the one inside at once", async () => {
    desktopBridge("focused");
    await putBackInApp();
    await act(async () => { card()!.querySelector<HTMLButtonElement>("[data-record-own-window-open]")!.click(); });
    await advance(200);
    expect(card()).toBeNull();
  });
});

describe("a chip clicked in the desktop app (D-20261210-023)", () => {
  it("opens its record outside the app, in the one record window, at the size it has inside: nothing inside", async () => {
    const { open } = desktopBridge("created");
    await openInApp();
    expect(open).toHaveBeenCalledTimes(1);
    const request = open.mock.calls[0]![0];
    expect(request).toMatchObject({ botId: "bot-1", artifactId: WINDOW_ID, title: "Billet #481516" });
    expect(request).not.toHaveProperty("focus");
    expect(request.width).toBeGreaterThan(0);
    expect(request.height).toBeGreaterThan(0);
    expect(ownWindows.pendingRecordWindowRequest(PERSON)).toMatchObject({ record: TICKET_REF, label: "#481516", draftId: "bot:bot-1:t-1" });
    expect(card()).toBeNull();
  });

  it("puts the next record in that same window, brought forward: never a second window", async () => {
    const { open } = desktopBridge("created");
    await act(async () => root.render(asPerson(chat(`[#481516](${LINK}) [Acme Fabrication](${COMPANY_LINK})`))));
    const [ticket, company] = host.querySelectorAll<HTMLElement>("[data-record-link]");
    await act(async () => { ticket!.click(); });
    const first = ownWindows.pendingRecordWindowRequest(PERSON)!;
    ownWindows.settleRecordWindowRequest(first, true);
    open.mockResolvedValue("focused");
    await act(async () => { company!.click(); });
    await advance(50);
    expect(open.mock.calls.map(([request]) => request.artifactId)).toEqual([WINDOW_ID, WINDOW_ID]);
    const entry = ownWindows.pendingRecordWindowRequest(PERSON)!;
    expect(entry.record).toEqual(COMPANY_REF);
    expect(entry.at).toBeGreaterThan(first.at);
    expect(ownWindows.readRecordOwnWindows(PERSON)).toEqual([first]);
    expect(card()).toBeNull();
  });

  it.each(["focused", "refused"] as const)("uses the detached chat relay and handles %s", async (result) => {
    const requestRecordOpen = vi.fn(async (_request: OpenRecordOwnWindow): Promise<RecordWindowOpenResult> => result);
    window.artifactWindowSelf = { requestRecordOpen } as unknown as typeof window.artifactWindowSelf;
    try {
      await openInApp();
      expect(requestRecordOpen).toHaveBeenCalledOnce();
      expect(requestRecordOpen).toHaveBeenCalledWith(expect.objectContaining({ personId: PERSON, record: TICKET_REF, draftId: "bot:bot-1:t-1" }));
      expect(Boolean(card())).toBe(result === "refused");
    } finally {
      delete window.artifactWindowSelf;
    }
  });

  it("opens it inside when the desktop app cannot open the window (too many windows)", async () => {
    const { open } = desktopBridge("refused");
    await openInApp();
    expect(open).toHaveBeenCalledTimes(1);
    expect(card()?.getAttribute("role")).toBe("dialog");
    expect(localStorage.getItem(recordOwnWindowsKey(PERSON)!)).toBeNull();
  });
});

describe("the record's own window", () => {
  async function renderView() {
    window.artifactWindowSelf = { showMain: vi.fn(async () => true), ready: vi.fn(async () => true) } as unknown as typeof window.artifactWindowSelf;
    const close = vi.spyOn(window, "close").mockImplementation(() => {});
    await act(async () => root.render(asPerson(createElement(RecordOwnWindowView, { windowId: WINDOW_ID }))));
    await advance(50);
    return { close };
  }
  afterEach(() => { delete (window as { artifactWindowSelf?: unknown }).artifactWindowSelf; });

  it("fades the desktop record in its own document without starting a card transition", async () => {
    keepEntry();
    const original = HTMLElement.prototype.animate;
    const calls: HTMLElement[] = [];
    const transition = vi.fn();
    const previous = document.startViewTransition;
    document.startViewTransition = transition;
    HTMLElement.prototype.animate = function (this: HTMLElement, _frames, options) {
      if (typeof options === "object" && options.duration === REDUCED_FADE_MS) calls.push(this);
      return { finished: Promise.resolve() } as unknown as Animation;
    };
    try {
      await renderView();
      expect(calls).toContain(host.querySelector("[data-record-own-window]"));
      expect(transition).not.toHaveBeenCalled();
    } finally {
      HTMLElement.prototype.animate = original;
      document.startViewTransition = previous;
    }
  });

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
    expect(ownWindows.postRecordWindowMessage).toHaveBeenCalledWith({ type: "shown", windowId: WINDOW_ID, stamp: 1 });
    expect(ownWindows.postRecordWindowMessage).toHaveBeenCalledWith({ type: "title", windowId: WINDOW_ID, stamp: 1, title: "Billet #481516 · Imprimante de l'accueil hors ligne depuis lundi" });
  });

  it("puts the record back in the app: the app's window forward and told which record to take before closing", async () => {
    keepEntry();
    await renderView();
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-record-own-window-back]")!.click(); });
    expect(ownWindows.showMainWindow).toHaveBeenCalledTimes(1);
    expect(ownWindows.postRecordWindowMessage).toHaveBeenCalledWith({ type: "return", windowId: WINDOW_ID, stamp: 1, record: TICKET_REF, label: "#481516" });
    // The main window closes it after it accepts the hand-off.
  });

  it("asks from here into the conversation it was opened from, the app's window brought forward", async () => {
    keepEntry();
    await renderView();
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-record-ask]")!.click(); });
    expect(ownWindows.showMainWindow).toHaveBeenCalledTimes(1);
    expect(ownWindows.postRecordWindowMessage).toHaveBeenCalledWith({ type: "ask", windowId: WINDOW_ID, stamp: 1, record: TICKET_REF, label: "#481516" });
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

  it("tells the desktop app its record is drawn, its skeleton at first, so the window shows never blank", async () => {
    keepEntry();
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    await renderView();
    expect(window.artifactWindowSelf!.ready).toHaveBeenCalledTimes(1);
    expect(host.querySelector("[data-record-window-own][data-record-state=loading]")).not.toBeNull();
  });

  it("asks before the next record takes its place over a note half written, and keeps the record while the text is kept", async () => {
    await loadMarkdownEditorCore();
    // the console's detail route: a ticket with notes, nothing in them yet
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = new URL(String(input), "http://console.test");
      if (url.pathname.endsWith("/detail")) return json(url.searchParams.get("section") === "counts" ? { counts: {}, fields: ["status", "priority"] } : { lines: [], next: null });
      return json(answer(url.pathname.includes("/company/") ? companyCard(Date.now(), "fr") : ticketCard(Date.now(), "fr")));
    }));
    keepEntry();
    await renderView();
    await advance(200);
    const shown = () => host.querySelector("[data-record-window-own]")?.getAttribute("data-record-window");
    const question = () => document.querySelector<HTMLElement>("[data-record-sheet-discard]");
    const editor = () => document.querySelector<HTMLElement>("[data-record-sheet] .cm-content")!;
    await act(async () => host.querySelector<HTMLElement>("[data-record-note-new]")!.click());
    await advance(100);
    await act(async () => typeMarkdown(editor(), "Brouillon"));
    askNext({ record: COMPANY_REF, label: "Acme Fabrication", title: "Company title", draftId: "bot:bot-2:t-2", at: 2 });
    await advance(100);
    expect(question()).not.toBeNull();
    expect(shown()).toBe("nimbus_desk/ticket");
    // the text kept: the ticket and its note stay as they were, the company never comes
    await act(async () => question()!.querySelector<HTMLElement>("button:not([data-confirm-action])")!.click());
    await advance(100);
    expect(question()).toBeNull();
    expect(shown()).toBe("nimbus_desk/ticket");
    expect(markdownText(editor())).toBe("Brouillon");
    expect(ownWindows.pendingRecordWindowRequest(PERSON)).toBeNull();
    expect(ownWindows.recordOwnWindow(WINDOW_ID, PERSON)).toMatchObject({
      record: TICKET_REF, title: "Billet #481516", draftId: "bot:bot-1:t-1", at: 1,
    });
    expect(ownWindows.postRecordWindowMessage).not.toHaveBeenCalledWith(expect.objectContaining({ stamp: 2 }));
    // asked again and the text let go: the company takes the window
    askNext({ record: COMPANY_REF, label: "Acme Fabrication", title: "Company title", draftId: "bot:bot-2:t-2", at: 3 });
    await advance(100);
    await act(async () => question()!.querySelector<HTMLElement>("[data-confirm-action]")!.click());
    await advance(200);
    expect(shown()).toBe("nimbus_desk/company");
    expect(ownWindows.recordOwnWindow(WINDOW_ID, PERSON)).toMatchObject({
      record: COMPANY_REF, title: "Company title", draftId: "bot:bot-2:t-2", at: 3,
    });
  });

  it("refines the accepted title when a second click requests the same record", async () => {
    keepEntry();
    await renderView();
    askNext({ title: "Billet #481516", at: 2 });
    await advance(50);
    expect(ownWindows.postRecordWindowMessage).toHaveBeenCalledWith({
      type: "title", windowId: WINDOW_ID, stamp: 2,
      title: "Billet #481516 · Imprimante de l'accueil hors ligne depuis lundi",
    });
  });

  it("shows the next record asked for in the app in its place, the one before under the back arrow", async () => {
    keepEntry();
    await renderView();
    const back = () => host.querySelector<HTMLButtonElement>(`[data-record-window-own] [aria-label="${t("recordCard.back")}"]`);
    expect(host.querySelector("[data-record-window-own]")?.getAttribute("data-record-window")).toBe("nimbus_desk/ticket");
    expect(back()).toBeNull();
    askNext({ record: COMPANY_REF, label: "Acme Fabrication", draftId: "bot:bot-2:t-2", at: 2 });
    await advance(50);
    expect(host.querySelector("[data-record-window-own]")?.getAttribute("data-record-window")).toBe("nimbus_desk/company");
    expect(host.querySelectorAll("[data-record-window-own]")).toHaveLength(1);
    await act(async () => { back()!.click(); });
    await advance(50);
    expect(host.querySelector("[data-record-window-own]")?.getAttribute("data-record-window")).toBe("nimbus_desk/ticket");
    expect(back()).toBeNull();
    // Ask still reaches the main window, which writes in the conversation the last record came from
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-record-ask]")!.click(); });
    expect(ownWindows.postRecordWindowMessage).toHaveBeenCalledWith({ type: "ask", windowId: WINDOW_ID, stamp: 2, record: TICKET_REF, label: "#481516" });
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

  it("closes the previous person's window and ignores its queued hand-off", async () => {
    keepEntry();
    keepEntry({ draftId: "bot:bot-2:t-2" }, OTHER);
    const { open, close, closed } = desktopBridge();
    await renderHost();
    await act(async () => root.render(asPerson(createElement(RecordOwnWindowsHost), OTHER)));
    const newId = recordWindowId(OTHER);
    expect(close).toHaveBeenCalledWith(WINDOW_ID);
    expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ artifactId: newId, focus: false }));
    act(() => { for (const cb of closed) cb({ botId: "bot-1", artifactId: WINDOW_ID }); });
    fromAnotherWindow({ type: "ask", windowId: WINDOW_ID, record: TICKET_REF, label: "Private title" });
    expect(drafts.appendComposerDraft).not.toHaveBeenCalled();
    expect(ownWindows.recordOwnWindow(newId, OTHER)?.draftId).toBe("bot:bot-2:t-2");
    expect(ownWindows.recordOwnWindow(WINDOW_ID, PERSON)).not.toBeNull();
  });

  it("runs a detached chat's record request in the main renderer for the same person and bot", async () => {
    const { open, onRecordOpenRequest } = desktopBridge();
    await renderHost();
    const forward = onRecordOpenRequest.mock.calls[0]![0];
    const request = { personId: PERSON, record: TICKET_REF, label: "#481516", title: "Billet #481516", draftId: "bot:bot-1:t-1" };
    expect(await forward({ ...request, personId: OTHER }, "bot-1")).toBe("refused");
    expect(await forward(request, "bot-2")).toBe("refused");
    expect(open).not.toHaveBeenCalled();
    expect(await forward(request, "bot-1")).toBe("created");
    expect(open).toHaveBeenCalledOnce();
    expect(ownWindows.pendingRecordWindowRequest(PERSON)).toMatchObject({ record: TICKET_REF, draftId: request.draftId });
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
    desktopBridge();
    await renderHost();
    expect(card()).toBeNull();
    fromAnotherWindow({ type: "return", windowId: WINDOW_ID, record: TICKET_REF, label: "#481516" });
    await advance(50);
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

  it("after a record put back in the app, the next chip clicked opens outside again (D-20261210-023)", async () => {
    keepEntry();
    const { open, close } = desktopBridge();
    await act(async () => root.render(asPerson(createElement("div", null, createElement(RecordOwnWindowsHost), chat()))));
    await advance(10);
    open.mockClear();
    // The main window validates the hand-off before it closes and forgets the detached one.
    fromAnotherWindow({ type: "return", windowId: WINDOW_ID, record: TICKET_REF, label: "#481516" });
    expect(close).toHaveBeenCalledWith(WINDOW_ID);
    await advance(50);
    expect(card()).not.toBeNull();
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await advance(200);
    await act(async () => { host.querySelector<HTMLElement>("[data-record-link]")!.click(); });
    await advance(50);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]![0]).toMatchObject({ artifactId: WINDOW_ID });
    expect(card()).toBeNull();
  });
});
