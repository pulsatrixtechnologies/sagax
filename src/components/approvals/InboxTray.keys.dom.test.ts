// @vitest-environment happy-dom
// The Inbox tray's keyboard and focus [D-20261212-052]. Focus moves into the
// tray on every open [D-20261212-125] and returns to the bell on close.
// J and K walk the stack. Y, N, S, X and a choice's letter
// answer the open request, once per press and only with the keyboard inside
// the tray: a held or repeated key never answers the request that moved up,
// and a key typed elsewhere never answers one. Escape steps back (a menu, a
// field, the ticks, then the tray). A closing tray takes no key, no click and
// no focus, and leaves after its exit time, reduced motion included.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { InboxApproval, InboxPayload } from "../../../shared/approvals-inbox";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({
  payload: { pending: [], history: [], scopes: { org: false, team: false } } as unknown as InboxPayload,
  dispatch: [] as unknown[],
  settings: false,
  reduced: false,
}));

vi.mock("@/lib/org-approval-policy", () => ({ useOrgApprovalPolicy: () => ({ alwaysAllow: true, orgRules: 0 }), noteOrgAlwaysAllowOff: () => {} }));
vi.mock("@/components/Avatar", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/Avatar")>()),
  BotAvatar: ({ bot }: { bot: { name: string } }) => createElement("span", { "data-avatar": bot.name }),
}));
vi.mock("../lazy-screens", async () => ({ InboxTray: (await import("./InboxTray")).InboxTray }));
vi.mock("@/lib/motion", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/motion")>()), prefersReducedMotion: () => fixture.reduced }));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    useStore: () => ({
      state: { ...original.initialState, appSettingsOpen: fixture.settings, bots: [{ id: "b1", name: "Nova", color: "green", tasks: [] }, { id: "b2", name: "Pixel", color: "orange", tasks: [] }], groups: [] },
      dispatch: (action: unknown) => {
        fixture.dispatch.push(action);
        // the server drops an answered or skipped request from the list
        const { type, threadId } = action as { type: string; threadId?: string };
        if (type === "decideRequest" || type === "skipCard") fixture.payload = { ...fixture.payload, pending: fixture.payload.pending.filter((entry) => entry.threadId !== threadId) };
      },
    }),
    api: async (path: string) => {
      if (path === "/api/approvals?count=1") return { count: fixture.payload.pending.length };
      if (path.startsWith("/api/approvals")) return { ...fixture.payload, ignored: [] };
      throw new Error(`unexpected ${path}`);
    },
  };
});

const { InboxTrayHost } = await import("./InboxTrayHost");
const { SidebarInboxBell } = await import("../SidebarInboxBell");
const { MENU_EXIT_MS, REDUCED_FADE_MS } = await import("../MenuMotion");
const { closeInboxTray, inboxTrayOpen } = await import("@/lib/inbox-tray");
const { setLocale } = await import("@/lib/i18n");

function permission(id: string, ageMin: number, patch: Partial<InboxApproval> = {}): InboxApproval {
  return {
    key: `t-${id}:req-${id}`, threadId: `t-${id}`, requestId: `req-${id}`, botId: "b1", botName: "Nova", scope: "mine", kind: "permission",
    at: Date.now() - ageMin * 60_000, decidable: true, bulk: true, risk: "read", destination: "computer", tool: "Bash",
    message: {
      id: `m-${id}`, role: "bot", kind: "options", at: Date.now() - ageMin * 60_000,
      card: { title: "Approval needed", subtitle: `git status ${id}`, toolInput: JSON.stringify({ command: `git status ${id}` }), options: ["Allow", "Deny"], requestId: `req-${id}`, tool: "Bash" },
    },
    ...patch,
  };
}
function question(id: string, ageMin: number): InboxApproval {
  return {
    key: `t-${id}:req-${id}`, threadId: `t-${id}`, requestId: `req-${id}`, botId: "b2", botName: "Pixel", scope: "mine", kind: "question",
    at: Date.now() - ageMin * 60_000, decidable: true, bulk: "question",
    message: {
      id: `m-${id}`, role: "bot", kind: "options", at: Date.now(),
      card: { title: "Question", subtitle: "", options: [], requestId: `req-${id}`, tool: "AskUserQuestion", requestType: "question", questionRequest: { version: 1, questions: [{ question: "Which environment first?", options: [{ label: "Staging" }, { label: "Production" }] }] } },
    },
  };
}

let host: HTMLDivElement;
let root: Root;

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const wait = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
async function mount() {
  await act(async () => {
    root.render(createElement("div", null,
      createElement("div", { "data-sidebar-account-row": "" }, createElement(SidebarInboxBell)),
      createElement(InboxTrayHost)));
  });
  await settle();
}
const bell = () => host.querySelector<HTMLButtonElement>("[data-sidebar-inbox-bell]")!;
const tray = () => document.querySelector<HTMLElement>("[data-inbox-tray]");
const opened = () => tray()?.querySelector<HTMLElement>("[data-inbox-open]")?.getAttribute("data-key") ?? null;
const decided = () => fixture.dispatch.filter((action) => (action as { type: string }).type === "decideRequest") as Array<Record<string, unknown>>;
/** The bell pressed from the keyboard (a click with no pointer detail) or with the pointer. */
async function press(how: "keyboard" | "pointer") {
  if (how === "keyboard") bell().focus();
  await act(async () => { bell().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: how === "keyboard" ? 0 : 1 })); });
  await settle();
}
async function key(k: string, init: KeyboardEventInit = {}) {
  await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })); });
  await settle();
}
async function click(element: Element | null | undefined) {
  if (!element) throw new Error("no element");
  await act(async () => { (element as HTMLElement).click(); });
  await settle();
}

beforeEach(() => {
  setLocale("en");
  fixture.dispatch = [];
  fixture.settings = false;
  fixture.reduced = false;
  // oldest first: a (40 min), q (30 min), c (20 min), d (10 min)
  fixture.payload = { pending: [permission("a", 40), question("q", 30), permission("c", 20), permission("d", 10)], history: [], scopes: { org: false, team: false } };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => { closeInboxTray(); root.unmount(); });
  host.remove();
  (document.activeElement as HTMLElement | null)?.blur?.();
});

describe("the Inbox tray's focus", () => {
  it("moves into the tray on a keyboard open, onto the tray itself, never onto an answer", async () => {
    await mount();
    await press("keyboard");
    expect(document.activeElement).toBe(tray());
    expect(tray()!.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement?.matches("[data-decision], [data-ask-choice], button")).toBe(false);
  });

  // D-20261212-125 replaces the extra click or J after a pointer open.
  it("answers only the open request on the first Y after a pointer open", async () => {
    await mount();
    bell().focus();
    await press("pointer");
    expect(document.activeElement).toBe(tray());
    expect(opened()).toBe("t-a:req-a");
    await key("y");
    expect(decided()).toEqual([expect.objectContaining({ threadId: "t-a", requestId: "req-a", behavior: "allow" })]);
    expect(opened()).toBe("t-q:req-q");
    expect(tray()!.querySelector("[data-bulk-bar]")).toBeNull();
  });

  it("leaves folded permissions alone while a question is open", async () => {
    fixture.payload.pending = [question("first", 50), permission("folded", 10)];
    await mount();
    await press("pointer");
    for (const typed of ["y", "n", "x", "Enter", " "]) await key(typed);
    expect(fixture.dispatch).toEqual([]);
    expect(tray()!.querySelector("[data-bulk-bar]")).toBeNull();
    expect(opened()).toBe("t-first:req-first");
  });

  it("picks a choice immediately after a pointer open but leaves typing to the question field", async () => {
    fixture.payload.pending = [question("first", 50), question("next", 40), permission("folded", 10)];
    await mount();
    await press("pointer");
    await key("b");
    expect(decided()).toEqual([expect.objectContaining({ threadId: "t-first", message: expect.stringContaining("Production") })]);
    expect(opened()).toBe("t-next:req-next");
    await click(Array.from(tray()!.querySelectorAll("[data-inbox-open] [data-ask-choice]")).at(-1));
    expect(document.activeElement).toBe(tray()!.querySelector("textarea[data-question-field]"));
    const before = fixture.dispatch.slice();
    for (const typed of ["a", "b", "y", "n", "s"]) await key(typed);
    expect(fixture.dispatch).toEqual(before);
    expect(opened()).toBe("t-next:req-next");
  });

  it("answers nothing from a key typed in the conversation behind the tray", async () => {
    const field = document.createElement("textarea");
    document.body.append(field);
    try {
      await mount();
      await press("pointer");
      field.focus();
      for (const typed of ["y", "n", "s", "a", "j"]) await key(typed);
      expect(fixture.dispatch).toEqual([]);
      expect(opened()).toBe("t-a:req-a");
    } finally {
      field.remove();
    }
  });

  it("returns to the bell when Escape or the X closes it", async () => {
    await mount();
    await press("keyboard");
    await key("Escape");
    expect(inboxTrayOpen()).toBeNull();
    expect(document.activeElement).toBe(bell());
    await press("keyboard");
    const close = tray()!.querySelector<HTMLButtonElement>("[data-approvals-close]")!;
    close.focus();
    await click(close);
    expect(inboxTrayOpen()).toBeNull();
    expect(document.activeElement).toBe(bell());
  });

  it("closes on a press outside it, and leaves focus where the person pressed", async () => {
    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    try {
      await mount();
      await press("keyboard");
      // a press inside the tray keeps it open
      await act(async () => { tray()!.querySelector("[data-inbox-open]")!.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
      expect(inboxTrayOpen()).not.toBeNull();
      elsewhere.focus();
      await act(async () => { elsewhere.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
      expect(inboxTrayOpen()).toBeNull();
      expect(document.activeElement).toBe(elsewhere);
    } finally {
      elsewhere.remove();
    }
  });

  it("keeps the keyboard in the tray once the answered card has left with its button", async () => {
    await mount();
    await press("keyboard");
    const allow = tray()!.querySelector<HTMLButtonElement>("[data-inbox-open] [data-decision=allow]")!;
    allow.focus();
    await click(allow);
    expect(decided()).toHaveLength(1);
    expect(document.activeElement).toBe(tray());
  });
});

describe("the Inbox tray's keys", () => {
  it("walks the stack with J and K, and the arrows, from the tray or from the bell that opened it", async () => {
    await mount();
    await press("keyboard");
    expect(opened()).toBe("t-a:req-a");
    await key("j");
    expect(opened()).toBe("t-q:req-q");
    await key("ArrowDown");
    await key("k");
    await key("j");
    expect(opened()).toBe("t-c:req-c");
    await key("ArrowUp");
    expect(opened()).toBe("t-q:req-q");
    await key("Escape");
    await wait(MENU_EXIT_MS + 40);
    // After focus returns to the bell, J brings it back into the tray
    await press("pointer");
    bell().focus();
    await key("j");
    expect(opened()).toBe("t-q:req-q");
    expect(document.activeElement).toBe(tray());
  });

  it("answers the open permission with Y and with N, through the conversation's own decision", async () => {
    await mount();
    await press("keyboard");
    await key("y");
    expect(decided()).toEqual([expect.objectContaining({ threadId: "t-a", requestId: "req-a", behavior: "allow" })]);
    // Y on a question does nothing: its letters are its own
    expect(opened()).toBe("t-q:req-q");
    await key("y");
    expect(decided()).toHaveLength(1);
    await key("j");
    await key("n");
    expect(decided()[1]).toMatchObject({ threadId: "t-c", requestId: "req-c", behavior: "deny" });
  });

  it("picks the open question's choice with its letter, and skips with S", async () => {
    await mount();
    await press("keyboard");
    await key("j");
    await key("b");
    expect(decided()).toEqual([expect.objectContaining({ threadId: "t-q", behavior: "answer", message: expect.stringContaining("Production") })]);
    expect(opened()).toBe("t-c:req-c");
    await key("s");
    expect(fixture.dispatch).toContainEqual({ type: "skipCard", threadId: "t-c", requestId: "req-c", tool: true });
    expect(tray()!.querySelector("[data-outcome=skip]")).not.toBeNull();
    // a letter past the choices, or one of the tray's own, picks nothing
    expect(decided()).toHaveLength(1);
  });

  it("never answers the request that moved up with a held or repeated key", async () => {
    await mount();
    await press("keyboard");
    await key("y");
    expect(decided()).toHaveLength(1);
    // the key is still down: the browser repeats it while the next request opens
    for (let i = 0; i < 5; i++) await key("y", { repeat: true });
    await key("j");
    for (const held of ["y", "n", "s", "x", "a"]) await key(held, { repeat: true });
    expect(decided()).toHaveLength(1);
    expect(fixture.dispatch.filter((action) => (action as { type: string }).type === "skipCard")).toEqual([]);
    expect(tray()!.querySelector("[data-bulk-bar]")).toBeNull();
    expect(tray()!.querySelectorAll("[data-key]")).toHaveLength(4);
  });

  it("never answers from the Enter that opened the tray, held down", async () => {
    await mount();
    bell().focus();
    await key("Enter");
    await press("keyboard");
    for (let i = 0; i < 5; i++) await key("Enter", { repeat: true });
    expect(fixture.dispatch).toEqual([]);
    expect(opened()).toBe("t-a:req-a");
    expect(document.activeElement).toBe(tray());
  });

  it("ticks with X and answers the ticked ones with Y through the confirmation; Escape steps back one thing at a time", async () => {
    await mount();
    await press("keyboard");
    await key("x");
    await key("j");
    await key("x"); // a question is answered alone: no tick
    await key("j");
    await key("x");
    expect(tray()!.querySelector("[data-bulk-bar]")?.textContent).toContain("Selected: 2");
    await key("y");
    expect(document.querySelector("[data-bulk-confirm=allow]")).not.toBeNull();
    expect(decided()).toEqual([]);
    await click(document.querySelector("[data-confirm-cancel], [role=alertdialog] button"));
    await act(async () => { tray()!.focus(); });
    // a menu first
    await click(tray()!.querySelector("[data-inbox-options]"));
    expect(document.querySelector("[data-anchored-menu]")).not.toBeNull();
    await key("Escape");
    expect(tray()!.querySelector("[data-inbox-options]")?.getAttribute("aria-expanded")).toBe("false");
    expect(tray()!.querySelector("[data-bulk-bar]")).not.toBeNull();
    // then the ticks
    await key("Escape");
    expect(tray()!.querySelector("[data-bulk-bar]")).toBeNull();
    expect(inboxTrayOpen()).not.toBeNull();
    // then the tray
    await key("Escape");
    expect(inboxTrayOpen()).toBeNull();
  });

  it("gives the keyboard to an opened menu, the list of keys too, and takes it back on Escape", async () => {
    await mount();
    await press("keyboard");
    const button = tray()!.querySelector<HTMLElement>("[data-inbox-options]")!;
    await click(button);
    const menu = () => document.querySelector<HTMLElement>("[data-item-menu]");
    expect(document.activeElement).toBe(menu()!.querySelector("button"));
    await click(menu()!.querySelector("[data-inbox-keys]"));
    expect(menu()!.querySelector("[data-approvals-keys]")).not.toBeNull();
    expect(document.activeElement).toBe(menu());
    await key("Escape");
    expect(document.activeElement).toBe(button);
    expect(inboxTrayOpen()).not.toBeNull();
  });

  it("lists its keys under More options", async () => {
    await mount();
    await press("keyboard");
    await click(tray()!.querySelector("[data-inbox-options]"));
    await click(document.querySelector("[data-anchored-menu] [data-inbox-keys]"));
    const keys = document.querySelector("[data-approvals-keys]")!;
    expect([...keys.querySelectorAll("kbd")].map((node) => node.textContent)).toEqual(["J", "K", "A", "B", "C", "Y", "N", "S", "X", "Esc"]);
    expect(keys.textContent).toContain("Allow once");
    expect(keys.textContent).toContain("Skip this without answering");
  });

  it("leaves the keys to Settings while it is open over the app", async () => {
    fixture.settings = true;
    await mount();
    await press("keyboard");
    await key("y");
    await key("Escape");
    expect(decided()).toEqual([]);
    expect(inboxTrayOpen()).not.toBeNull();
  });
});

describe("the closing tray", () => {
  for (const reduced of [false, true]) {
    it(`takes no key, no click and no focus, and leaves after its exit time${reduced ? " under reduced motion" : ""}`, async () => {
      fixture.reduced = reduced;
      await mount();
      await press("keyboard");
      await act(async () => { closeInboxTray(); });
      const closing = tray()!;
      // still drawn, but only a picture of a tray
      expect(closing.hasAttribute("inert")).toBe(true);
      expect(closing.getAttribute("aria-hidden")).toBe("true");
      expect(closing.className).toContain("animate-pop-out");
      expect(closing.className).toContain("pointer-events-none");
      expect(closing.contains(document.activeElement)).toBe(false);
      for (const typed of ["y", "n", "s", "j", "Escape"]) await key(typed);
      expect(fixture.dispatch).toEqual([]);
      expect(closing.querySelector("[data-inbox-open]")?.getAttribute("data-key")).toBe("t-a:req-a");
      await wait((reduced ? REDUCED_FADE_MS : MENU_EXIT_MS) + 40);
      expect(tray()).toBeNull();
    });
  }

  it("opens again at once when the bell is pressed while it closes", async () => {
    await mount();
    await press("keyboard");
    await press("keyboard");
    expect(tray()!.hasAttribute("inert")).toBe(true);
    await press("keyboard");
    expect(tray()!.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(tray());
  });
});
