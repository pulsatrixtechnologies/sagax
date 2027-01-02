// @vitest-environment happy-dom
// The grok layout (#9889): the approval floating over the composer is one compact
// line with its answers; it opens into the whole card, its words bring the
// transcript's card back, and Customize moves or hides it (M-20261220-058).
// The other layouts keep the whole card.
import { act, createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { approvalSurfaceKey, reopenApproval } from "@/lib/approval-visibility";
import { approvalLine } from "@/lib/approval-appearance";
import { positions } from "@/lib/compact-positions";
import { setLocale, t } from "@/lib/i18n";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import type { Bot, Message } from "@/state/store";
import { pendingApprovals, type Pending } from "../PendingApproval";
import { approvalFacts } from "../ApprovalFacts";
import { toolApprovalView, toolLabel } from "../approval-card-display";
import { InlineApproval } from "../InlineApproval";
import { ApprovalReminder } from "./ApprovalReminder";
import type { PinnedWaiting } from "./PinnedWaitingCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const send = vi.hoisted(() => vi.fn());
vi.mock("@/state/store-selector", async (original) => ({
  ...await original<typeof import("@/state/store-selector")>(),
  useStoreDispatch: () => send,
}));
vi.mock("@/state/store", async (original) => ({
  ...await original<typeof import("@/state/store")>(),
  useStore: () => ({ dispatch: send }),
}));
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("@/lib/org-approval-policy", () => ({
  useOrgApprovalPolicy: () => ({ alwaysAllow: true, orgRules: 0 }),
  noteOrgAlwaysAllowOff: () => {},
}));

const bot = { id: "example-bot", name: "Ledger Agent" };
const message = {
  id: "approval", role: "bot", kind: "options", at: 1,
  card: {
    title: "Approval needed", subtitle: "Write a time entry", tool: "write",
    toolInput: '{"resource":"time/entries"}', options: ["Allow", "Deny"], requestId: "request",
    ownerRule: { tool: "write", scope: { resource: "time/entries" }, description: "Write the time entries" },
  },
} as unknown as Message;
const pending: Pending = pendingApprovals([message])[0]!;
const key = approvalSurfaceKey(message, "report-thread");
const PRINT = "print-of-the-request";
/** The request on screen: a test sets its card over the default one. */
let shown: Pending = pending;
/** false: the request comes from another thread, with no card in this one. */
let inTranscript = true;
/** the card of this thread is its row, as the layout draws it (#9890): it has no copy of the request's text */
let asRow = false;
let parallelTitle: string | undefined;
const ask = (card: Record<string, unknown>) => {
  shown = pendingApprovals([{ ...message, card: { ...message.card, ownerRule: undefined, ...card } } as Message])[0]!;
};
const pinnedNow = () => ({
  approvalItems: [{ key: approvalSurfaceKey(shown.message, "report-thread"), at: 1, item: { id: "request", threadId: "report-thread", botId: bot.id }, kind: "approval", pending: { ...shown, ...(parallelTitle ? { parallelTitle, threadId: "report-thread" } : {}) } }],
}) as unknown as PinnedWaiting;

function Harness() {
  return createElement("div", { "data-approval-column": "" },
    inTranscript && createElement(InlineApproval, { pending: shown, threadId: "report-thread", bot,
      conversationLine: asRow ? { card: shown.message.card!, name: bot.name, end: false, status: "Waiting" } : undefined }),
    createElement(ApprovalReminder, {
      pinned: pinnedNow(), threadId: "report-thread", storeBots: [bot] as unknown as Bot[], nameFor: () => bot.name, onCancelTurn: () => {},
    }),
  );
}

let root: Root;
let container: HTMLDivElement;
const floating = () => container.querySelector<HTMLElement>("[data-approval-fallback]");
const inThread = () => container.querySelector<HTMLElement>("[data-inline-approval]:not([data-approval-fallback] *)");
async function mount() {
  act(() => { flushSync(() => root.render(createElement(Harness))); });
  await act(async () => {});
}
const click = (node: Element | null | undefined) => act(async () => { (node as HTMLElement).click(); });

let room = 800;
beforeEach(() => {
  reopenApproval(key);
  shown = pending;
  inTranscript = true;
  asRow = false;
  parallelTitle = undefined;
  room = 800;
  setLocale("en");
  interfaceLayoutChoice.set("grok");
  approvalLine.set("on");
  positions.approvalLine.set("start");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const original = HTMLElement.prototype.getBoundingClientRect;
  // the transcript's own card is scrolled out of view: the copy floats
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.closest("[data-inline-approval]") && !this.closest("[data-approval-fallback]")) return new DOMRect(0, -500, 200, 80);
    if (this.closest("[data-approval-fallback]") || this.matches("[data-approval-fallback]")) return new DOMRect(16, 180, 560, 90);
    // the reminder's own wrapper is `contents`: it measures nothing
    if (this.querySelector(":scope > [data-approval-fallback]")) return new DOMRect();
    if (this.matches("[data-approval-column]")) return new DOMRect(0, 0, room, 600);
    return original.call(this);
  });
  Object.defineProperty(document, "elementsFromPoint", { configurable: true, value: () => [] });
});

afterEach(() => {
  act(() => { flushSync(() => root.unmount()); });
  container.remove();
  interfaceLayoutChoice.set("sagax");
  localStorage.clear();
  Reflect.deleteProperty(document, "elementsFromPoint");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  send.mockClear();
});

it.each(["sagax", "claude", "grok", "dots"] as const)("keeps the scrolled approval list when a fourth request arrives (%s, #11611)", async (layout) => {
  interfaceLayoutChoice.set(layout);
  const requests = Array.from({ length: 4 }, (_, index) => {
    const id = `report-${index}`;
    const command = `echo ${id}`;
    ask({ requestId: id, tool: "Bash", subtitle: command, toolInput: JSON.stringify({ command }) });
    const entry = pinnedNow().approvalItems[0]!;
    const row = { ...shown.message, id };
    return { ...entry, key: approvalSurfaceKey(row, "report-thread"), item: { ...entry.item, id }, pending: { ...shown, message: row } };
  });
  const draw = async (size: number) => {
    await act(async () => {
      root.render(createElement(ApprovalReminder, {
        pinned: { ...pinnedNow(), approvalItems: requests.slice(0, size) },
        threadId: "report-thread", storeBots: [bot] as unknown as Bot[], nameFor: () => bot.name, onCancelTurn: () => {},
      }));
    });
  };
  await draw(3);
  const scroller = () => floating()!.querySelector<HTMLElement>("[data-approval-scroller]")!;
  const list = scroller();
  expect(list.querySelectorAll("[data-inline-approval]")).toHaveLength(3);
  list.scrollTop = 210;
  await draw(4);
  expect(scroller().querySelectorAll("[data-inline-approval]")).toHaveLength(4);
  expect(scroller().scrollTop).toBe(210);
  expect(scroller()).toBe(list);
});

describe("the floating approval in the grok layout", () => {
  it("is one line that says what runs and carries the answers", async () => {
    await mount();
    const line = floating()!;
    expect(line.hasAttribute("data-approval-line")).toBe(true);
    expect(line.querySelector("[data-approval-line-head]")?.textContent).toContain("time/entries");
    expect(line.querySelector("[data-decision=allow]")).not.toBeNull();
    expect(line.querySelector("[data-decision=deny]")).not.toBeNull();
    expect(line.textContent).toContain(t("approval.action.alwaysAllow"));
    // no card body, and no band under it
    expect(line.querySelector("[data-approval-title]")?.closest("[data-approval-line-head]")).not.toBeNull();
    expect(line.style.paddingBottom).toBe("");
  });

  it("stays the same card when its email gets another sender, so it keeps its scroll", async () => {
    interfaceLayoutChoice.set("sagax");
    const email = (id: string, from: string) => ({
      id, draftKey: "draft", draft: { from, to: ["cleo@example.org"], cc: [], bcc: [], subject: "Notes", body: "Hello" }, connector: { kind: "bot", id: "mail", label: "mail" },
    });
    ask({ requestId: "first", emailSendRequest: { ...email("first", "ada@example.org"), at: 20 } });
    expect(approvalSurfaceKey(shown.message, "report-thread")).toBe(approvalSurfaceKey({ ...shown.message, card: { ...shown.message.card, requestId: "second" } } as Message, "report-thread"));
    await mount();
    const card = floating()!;
    const gone = vi.fn();
    const watch = new MutationObserver(gone);
    watch.observe(card.parentElement!, { childList: true });
    ask({ requestId: "second", emailSendRequest: { ...email("second", "ben@example.org"), at: 10, senderRevision: 1 } });
    await mount();
    watch.disconnect();
    expect(floating()).toBe(card);
    expect(gone).not.toHaveBeenCalled();
    expect(card.querySelector("[data-decision=deny]")).not.toBeNull();
    // any other kind of request is a new card under a new id
    ask({ requestId: "third" });
    expect(approvalSurfaceKey(shown.message, "report-thread")).toContain("third");
  });

  it("opens into the whole card and folds back", async () => {
    await mount();
    await click(floating()!.querySelector("[data-approval-line-fold]"));
    expect(floating()!.hasAttribute("data-approval-line")).toBe(false);
    expect(floating()!.querySelector("[data-approval-line-head]")).toBeNull();
    const fold = floating()!.querySelector<HTMLElement>("[data-approval-line-fold]")!;
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    await click(fold);
    expect(floating()!.hasAttribute("data-approval-line")).toBe(true);
  });

  it("stays open when another sender gives the request a new id", async () => {
    await mount();
    await click(floating()!.querySelector("[data-approval-line-fold]"));
    ask({ requestId: "request-2" });
    await mount();
    await act(async () => { await new Promise((resolve) => requestAnimationFrame(resolve)); });
    expect(floating()!.hasAttribute("data-approval-line")).toBe(false);
    expect(floating()!.querySelector("[data-approval-line-fold]")!.getAttribute("aria-expanded")).toBe("true");
  });

  it("brings the card of the conversation back from its words", async () => {
    await mount();
    const scroll = vi.fn();
    for (const node of inThread()!.querySelectorAll<HTMLElement>("*")) node.scrollIntoView = scroll;
    inThread()!.scrollIntoView = scroll;
    await click(floating()!.querySelector("[data-approval-reminder]"));
    expect(scroll).toHaveBeenCalled();
  });

  it("is placed by Customize", async () => {
    positions.approvalLine.set("end");
    await mount();
    expect(floating()!.className).toContain("ms-auto");
  });

  it.each([["with its card in the conversation", true], ["asked from another thread", false]])("hidden, gives its place to the whole card: %s", async (_name, here) => {
    inTranscript = here;
    approvalLine.set("off");
    await mount();
    const card = floating()!;
    expect(card.hasAttribute("data-approval-line")).toBe(false);
    expect(card.querySelector("[data-approval-line-head]")).toBeNull();
    expect(card.querySelector("[data-approval-line-fold]")).toBeNull();
    await click(card.querySelector("[data-decision=allow]"));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "decideRequest", behavior: "allow" }));
  });

  it("shows what runs, why it is held, the parallel task and each value with its name", async () => {
    ask({ tool: "Bash", subtitle: "rm -rf build", toolInput: undefined, held: "Waits because of your rule." });
    parallelTitle = "Nightly cleanup";
    await mount();
    const line = () => floating()!.querySelector("[data-approval-line-head]")!;
    expect(line().querySelector("[data-approval-command]")?.textContent).toBe("rm -rf build");
    expect(line().querySelector("[data-approval-held]")?.textContent).toBe("Waits because of your rule.");
    expect(line().querySelector("[data-approval-parallel]")?.textContent).toContain("Nightly cleanup");
  });

  it("never joins values without their names", async () => {
    ask({ tool: "mcp__repo__cleanup", subtitle: "Clean up the repository", toolInput: '{"force":true,"recursive":true,"dry_run":false,"limit":500}' });
    await mount();
    const facts = [...floating()!.querySelectorAll("[data-approval-fact]")].map((fact) => fact.textContent!.replace(/\s+/g, " ").trim());
    expect(facts).toEqual(["Force: true", "Recursive: true", "Dry run: false", "Limit: 500"]);
  });

  const buttons = () => floating()!.querySelector<HTMLElement>("[data-approval-buttons]")!;
  const content = () => floating()!.querySelector<HTMLElement>("[data-approval-line-content]")!;

  it("bounds a long content with its line breaks, the answers at the foot and the whole of it behind the chevron", async () => {
    const body = Array.from({ length: 40 }, (_, index) => `Paragraph ${index + 1} of the message.`).join("\n");
    ask({ tool: "mcp__mail__send_email", subtitle: "Send an email", toolInput: JSON.stringify({ to: "client@example.test", subject: "Report", body }) });
    await mount();
    const value = [...content().querySelectorAll<HTMLElement>("[data-approval-fact]")].find((fact) => fact.textContent!.includes("Paragraph 40"))!;
    expect(value.textContent).toContain(body);
    expect(value.className).toContain("whitespace-pre-wrap");
    // its own bounded scroll: the answers are not inside it, and stick under it
    expect(content().className).toMatch(/max-h-\[[^\]]+\].*overflow-y-auto/);
    expect(content().contains(buttons())).toBe(false);
    expect(buttons().className).toContain("sticky bottom-0");
    await click(floating()!.querySelector("[data-approval-line-fold]"));
    expect(floating()!.hasAttribute("data-approval-line")).toBe(false);
    expect(floating()!.textContent).toContain(body);
  });

  it("fades the last line while more of the content waits below", async () => {
    const tall = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(120);
    ask({ tool: "mcp__files__write_file", subtitle: "Write the report", toolInput: JSON.stringify({ content: "one\ntwo" }) });
    await mount();
    expect(content().getAttribute("data-more")).toBe("below");
    tall.mockReturnValue(120);
    act(() => { content().dispatchEvent(new Event("scroll")); });
    expect(content().hasAttribute("data-more")).toBe(false);
  });

  it("says an automatic review runs", async () => {
    ask({ tool: "Bash", subtitle: "npm test", toolInput: undefined, reviewing: true });
    await mount();
    expect(floating()!.querySelector("[data-approval-line-head] [data-auto-review]")?.textContent).toBe(t("customRules.notice.reviewing"));
  });

  it("names the tool on the line and opens the server and arguments at one press, as the card does", async () => {
    ask({ tool: "mcp__files__write_file", subtitle: "Write the report", toolInput: '{"file_path":"/work/reports/week.md"}' });
    await mount();
    expect(floating()!.querySelector("[data-approval-line-tool]")?.textContent?.trim()).toBe("Tool: write_file");
    const details = () => floating()!.querySelector("[data-technical-details]")!;
    expect(details().getAttribute("data-technical-details")).toBe("closed");
    await click(details().querySelector("button"));
    expect(details().textContent).toContain("files");
    expect(details().querySelector("pre")?.textContent).toContain("/work/reports/week.md");
    expect(floating()!.hasAttribute("data-approval-line")).toBe(true);
  });

  const link = (id: number) => `[#${id}](sagax://record/nimbus_desk/ticket/${id})`;

  it.each([
    ["the command", { tool: "Bash", subtitle: `close ${link(48151)}`, toolInput: undefined }, "[data-approval-command] + [data-card-record-refs]"],
    ["an argument", { tool: "mcp__desk__add_note", subtitle: "Add a note", toolInput: JSON.stringify({ ticket: link(48151) }) }, "[data-approval-fact] [data-card-record-refs]"],
    ["the summary", { tool: "mcp__desk__add_note", subtitle: `Add a note to ${link(48151)}`, toolInput: '{"note":"Done"}' }, "[data-approval-summary] [data-card-record-refs]"],
  ])("offers the record named in %s as a chip that opens it, not the card", async (_name, card, chips) => {
    ask(card);
    await mount();
    const scroll = vi.fn();
    for (const node of [inThread()!, ...inThread()!.querySelectorAll<HTMLElement>("*")]) node.scrollIntoView = scroll;
    const chip = content().querySelector(chips)?.querySelector("[data-card-record] > *");
    expect(chip?.textContent).toContain("#48151");
    await click(chip);
    expect(scroll).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalledWith(expect.objectContaining({ type: "decideRequest" }));
  });

  it("never writes a secret of a long value on the line", async () => {
    const secret = `ghp_${"A1b2C3d4E5f6G7h8I9j0".repeat(2).slice(0, 36)}`;
    ask({ tool: "mcp__files__write_file", subtitle: "Write the file", toolInput: JSON.stringify({ content: `first line\ntoken: ${secret}\n${"more text ".repeat(30)}` }) });
    await mount();
    expect(content().textContent).toContain("first line");
    expect(floating()!.textContent).not.toContain(secret);
  });

  const skill = { tool: "stage_skill", subtitle: "Summarise the weekly tickets", skillRequest: { action: "create", preview: "# Weekly summary", sha256: "a".repeat(64), name: "weekly-summary", files: [{ path: "SKILL.md", content: "# Weekly summary" }], warnings: [] } };
  const routine = { tool: "schedule_routine", subtitle: "Weekdays at 09:00", routineRequest: { version: 1, requestId: "request", botId: bot.id, threadId: "report-thread", createdAt: 1, operation: { action: "delete", routineId: "r", expectedUpdatedAt: 1 } } };
  const profile = { tool: "update_profile", subtitle: "Change the title to Bookkeeper", profileRequest: { version: 1, requestId: "request", botId: bot.id, threadId: "report-thread", targetBotId: bot.id, targetName: bot.name, createdAt: 1, changes: { title: "Bookkeeper" } } };

  it.each([["a learned skill", skill], ["a routine", routine], ["a profile change", profile]])("answers %s from the line, with what the card says", async (_name, card) => {
    ask(card);
    await mount();
    const line = floating()!;
    expect(line.hasAttribute("data-approval-line")).toBe(true);
    expect(line.querySelector("[data-proposal-body]")?.textContent).toContain(card.subtitle);
    await click(line.querySelector("[data-decision=allow]"));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "decideRequest", behavior: "allow" }));
  });

  it.each(["its card", "its row", "nothing"])("opens a request to be read whole into its card, the request shown, at the first press: the thread draws %s", async (drawn) => {
    asRow = drawn === "its row";
    inTranscript = drawn !== "nothing";
    ask({ ...routine, subtitle: "Action: Create routine\nName: Invoices\nSaved logins and keys: once confirmed.\n\nInstructions:\nFile it.", routineRequest: { ...routine.routineRequest, reviewFirst: true, shown: PRINT } });
    await mount();
    expect(floating()!.hasAttribute("data-approval-line")).toBe(true);
    await click(floating()!.querySelector("[data-decision=review]"));
    expect(floating()!.hasAttribute("data-approval-line")).toBe(false);
    expect(floating()!.querySelector("[data-request-text]")?.textContent).toContain("Saved logins and keys");
    expect(floating()!.querySelector("[data-approval-buttons]")).not.toBeNull();
  });

  it("keeps the whole card for an approval rule", async () => {
    ask({ tool: "propose_rule", subtitle: "Add this rule", ruleRequest: { version: 1, requestId: "request", botId: bot.id, threadId: "report-thread", ownerId: "person", scopeBotId: bot.id, scopeBotName: bot.name, createdAt: 1, reason: "Three reads.", sentence: "read the reports", operation: { action: "add", when: "read the reports", behavior: "allow", botId: bot.id } } });
    await mount();
    expect(floating()!.hasAttribute("data-approval-line")).toBe(false);
    expect(floating()!.querySelector("[data-approval-line-fold]")).toBeNull();
    expect(floating()!.querySelector("[data-decision=allow]")).not.toBeNull();
  });

  it.each([
    ["a held X draft", { tool: "mcp__x__create_post", subtitle: "Post to X", toolInput: '{"text":"Our new release is out today."}' }],
    ["a batch of skills", { ...skill, skillRequest: { ...skill.skillRequest, batch: [{ name: "weekly-summary", action: "create" }, { name: "triage", action: "create" }] } }],
  ])("keeps the whole card for %s", async (_name, card) => {
    ask(card);
    await mount();
    expect(floating()!.hasAttribute("data-approval-line")).toBe(false);
    expect(floating()!.querySelector("[data-approval-line-fold]")).toBeNull();
    expect(floating()!.querySelector("[data-approval-buttons] button")).not.toBeNull();
  });

  it("keeps the focus on the chevron when it opens and folds", async () => {
    await mount();
    const fold = () => floating()!.querySelector<HTMLElement>("[data-approval-line-fold]")!;
    fold().focus();
    await click(fold());
    expect(document.activeElement).toBe(fold());
    await click(fold());
    expect(document.activeElement).toBe(fold());
  });

  it("puts Allow once first when it has a phone's room", async () => {
    room = 360;
    await mount();
    expect(floating()!.querySelector("[data-allow-first]")).not.toBeNull();
  });

  it("keeps its answers in a row when there is room", async () => {
    await mount();
    expect(floating()!.querySelector("[data-allow-first]")).toBeNull();
  });

  // a card whose yes covers its words (wire.ts `wholeText`): the line writes them in a box four lines high
  it.each([
    ["allowed with no scroll, it is not said shown", "The end of it.", [] as number[]],
    ["read to its end, it is said shown", "Its last words.", [60, 120, 150]],
  ])("a text longer than the line's box: %s", async (_what, end, moves) => {
    const text = `Nimbus · Every day at 9:00 AM · ${"Read the reports and say what changed. ".repeat(6)}${end}`;
    ask({ tool: "agents__sagax_act", subtitle: text, toolInput: JSON.stringify({ prompt: "Read the reports.", target: { routine: "Reports", does: "create" } }), botActRequest: { id: "request" }, wholeText: text.length });
    // twelve lines of 20 in the box of the line, 90 high, its answers under it
    let scrolled = 0;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (!this.closest("[data-approval-fallback]")) return new DOMRect(0, -500, 200, 80);
      return this.matches("[data-approval-buttons]") ? new DOMRect(16, 270, 560, 40) : new DOMRect(16, 180, 560, 90);
    });
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(90);
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(() =>
      Array.from({ length: 12 }, (_, line) => new DOMRect(16, 180 + line * 20 - scrolled, 400, 18)) as unknown as DOMRectList);
    const words = () => floating()!.querySelector("[data-approval-line-content] [data-approval-summary]");
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: (_x: number, y: number) => (y >= 180 && y < 270 ? words() : null) });
    const frames = async () => { for (let left = 4; left; left -= 1) await new Promise((done) => requestAnimationFrame(done)); };
    try {
      await mount();
      expect(floating()!.hasAttribute("data-approval-line")).toBe(true);
      expect(words()?.textContent).toContain(end);
      await frames();
      for (const top of moves) {
        scrolled = top;
        document.dispatchEvent(new Event("scroll"));
        await frames();
      }
      await click(floating()!.querySelector("[data-decision=allow]"));
      const [answer] = send.mock.calls.map(([action]) => action).filter((action) => action.type === "decideRequest");
      expect(answer).toMatchObject({ behavior: "allow" });
      expect(answer.shown).toBe(moves.length ? text.length : undefined);
    } finally {
      Reflect.deleteProperty(document, "elementFromPoint");
    }
  });

  it("keeps the whole card in the other layouts", async () => {
    interfaceLayoutChoice.set("sagax");
    await mount();
    expect(floating()!.hasAttribute("data-approval-line")).toBe(false);
    expect(floating()!.querySelector("[data-approval-line-fold]")).toBeNull();
  });
});

it("opens the entire long message from the floating card", async () => {
  interfaceLayoutChoice.set("sagax");
  room = 390;
  const text = "Livraison à la porte bleue. ".repeat(30) + "Merci.";
  ask({ tool: "message_user", confinedRequest: { kind: "person-message" }, subtitle: "Ada: Livraison…", toolInput: JSON.stringify({ user: "Ada", text }) });
  await mount();
  const summary = floating()?.querySelector("[data-approval-summary]");
  const toggle = summary?.querySelector("[data-expandable-toggle]");
  expect(toggle?.getAttribute("aria-expanded")).toBe("false");
  await click(toggle);
  expect(toggle?.getAttribute("aria-expanded")).toBe("true");
  expect(summary?.textContent).toContain(text);
  expect(send).not.toHaveBeenCalled();
});

const source = { kind: "tool", tool: "parcels__list", args: { door: "blue" } };
function page(extra: Record<string, unknown> = {}) {
  return toolApprovalView({
    title: "Approval", options: ["Allow", "Deny"], tool: "update_artifact", confinedRequest: { kind: "page-source" },
    subtitle: `« Colis: ${JSON.stringify(source)} · 300 s »`,
    toolInput: JSON.stringify({ title: "Colis", source, interval_seconds: 300, ...extra }),
  }, "Ada");
}

it.each(["en", "fr"] as const)("describes the refresh in %s and keeps raw details", (locale) => {
  setLocale(locale);
  const view = page({ page_id: "packages" });
  expect(view.summary).toContain(locale === "fr" ? "Colis : données de l’outil" : "Colis: List · Parcels");
  expect(view.summary).toContain("blue");
  expect(view.summary).toMatch(/5\sminutes/);
  expect(view.summary).not.toMatch(/[{}]|__|300 s/);
  expect(view.args).toContain("parcels__list");
});

it("keeps the unchanged source and interval on a partial update", () => {
  const view = page({ page_id: "packages", source: undefined, interval_seconds: undefined });
  expect(view.summary).toContain("List · Parcels");
  expect(view.summary).toMatch(/5\sminutes/);
});

it("distinguishes creation from a change", () => {
  expect(page().summary).toContain("create a page");
  setLocale("fr");
  expect(page().action).toContain("créer une page");
  expect(page().summary).toContain("créer une page");
  expect(page({ page_id: "packages" }).action).toContain("régler une page");
});

it("quotes the whole message with French spacing and preserves its punctuation", () => {
  setLocale("fr");
  const view = toolApprovalView({
    title: "Approval", options: [], tool: "message_user", confinedRequest: { kind: "person-message" },
    subtitle: "« Ada: Rendez-vous… »", toolInput: JSON.stringify({ user: "Ada", text: "Rendez-vous à 10:30" }),
  }, "Orla");
  expect(view.summary).toContain("à Ada :\n«\u00a0Rendez-vous à 10:30\u00a0»");
});

it("names all three fields in French", () => {
  setLocale("fr");
  const facts = approvalFacts({ title: "", tool: "message_user", args: '{"user":"Ada","page_id":"packages","interval_seconds":300}' });
  expect(facts.map(([name]) => name.text)).toEqual(["Destinataire", "Identifiant de la page", "Intervalle en secondes"]);
});

it("uses localized actions on receipts", () => {
  setLocale("fr");
  expect(toolLabel("message_user")).toContain("écrire à une personne");
  expect(toolLabel("update_artifact")).toContain("régler une page");
  expect(toolLabel("delete_page")).toBe("supprimer une page");
});

it.each(["Bonjour.", "Bonjour.\n\n" + "Colis livré. ".repeat(60) + "Fin."])("folds only the message at phone width (%#)", async (text) => {
  interfaceLayoutChoice.set("sagax");
  setLocale("fr");
  room = 390;
  ask({ tool: "message_user", confinedRequest: { kind: "person-message" }, subtitle: "Ada: Bonjour.", toolInput: JSON.stringify({ user: "Ada", text }) });
  await mount();
  const card = floating()!;
  const summary = card.querySelector("[data-approval-summary]")!;
  const body = summary.querySelector(".line-clamp-2")!;
  expect(body).not.toBeNull();
  expect(body.textContent).toContain(text.length < 20 ? "«\u00a0Bonjour.\u00a0»" : "«\u00a0Bonjour…\u00a0»");
  expect(summary.textContent).toContain("Ada");
  expect(body.textContent).not.toContain("Ada");
  expect(card.textContent?.split("Bonjour")).toHaveLength(2);
  const toggle = summary.querySelector("[data-expandable-toggle]");
  if (text.length < 20) return expect(toggle).toBeNull();
  await click(toggle);
  expect(summary.textContent).toContain("Fin.");
  expect(send).not.toHaveBeenCalled();
});

it.each(["en", "fr"] as const)("keeps the capped source visible on older interval edits in %s", async (locale) => {
  interfaceLayoutChoice.set("sagax");
  setLocale(locale);
  const quote = "Colis: " + JSON.stringify({ ...source, args: { door: "blue ".repeat(150) } });
  ask({ tool: "update_artifact", confinedRequest: { kind: "page-source" }, subtitle: quote.slice(0, 600) + "…",
    toolInput: JSON.stringify({ page_id: "packages", title: "Colis", interval_seconds: 90 }) });
  await mount();
  expect(floating()?.querySelector("[data-approval-summary]")?.textContent).toContain("parcels__list");
});

it.each(["en", "fr"] as const)("mentions the received message on a new page in %s", async (locale) => {
  interfaceLayoutChoice.set("sagax");
  setLocale(locale);
  ask({ tool: "update_artifact", confinedRequest: { kind: "page-source" }, toolInput: JSON.stringify({ title: "Colis", source, interval_seconds: 300 }) });
  await mount();
  expect(floating()?.querySelector("[data-approval-summary]")?.textContent).toContain(locale === "fr" ? "téléphonique reçu" : "message it received");
});

it.each(["en", "fr"] as const)("shows the complete effective source beyond the quote in %s", async (locale) => {
  interfaceLayoutChoice.set("sagax");
  setLocale(locale);
  const effective = { ...source, args: { door: "blue ".repeat(150) + "north" } };
  ask({ tool: "update_artifact", confinedRequest: { kind: "page-source" },
    subtitle: ("Colis: " + JSON.stringify(effective)).slice(0, 600) + "…",
    toolInput: JSON.stringify({ page_id: "packages", title: "Colis", source: effective, interval_seconds: 90 }) });
  await mount();
  const summary = floating()?.querySelector("[data-approval-summary]")?.textContent;
  expect(summary).toContain(locale === "fr" ? "données de l’outil" : "List · Parcels");
  expect(summary).toContain("north");
  expect(summary).toMatch(/90\ssecond/);
});

it("keeps the opening quote with the first word and a single ellipsis at the fold", async () => {
  interfaceLayoutChoice.set("sagax");
  setLocale("fr");
  const text = "Reçu.\nLivré.\n" + "Merci. ".repeat(60);
  ask({ tool: "message_user", confinedRequest: { kind: "person-message" }, toolInput: JSON.stringify({ user: "Ada", text }) });
  await mount();
  const folded = floating()!.querySelector("[data-expandable]")!;
  expect(folded.textContent).toContain("«\u00a0Reçu.\nLivré…\u00a0»");
  await click(folded.querySelector("button"));
  expect(folded.textContent).toContain(text);
});

it("names the tool and every argument of a page's source in French", async () => {
  interfaceLayoutChoice.set("sagax");
  setLocale("fr");
  const settings = { ...source, args: { door: "A", floor: 2, zones: ["Nord"], filter_key: "Ada" } };
  ask({ tool: "save_artifact", confinedRequest: { kind: "page-source" }, toolInput: JSON.stringify({ title: "Colis", source: settings }) });
  await mount();
  const summary = floating()!.querySelector("[data-approval-summary]")!.textContent;
  expect(summary).toContain("données de l’outil List · Parcels (");
  expect(summary).toMatch(/porte : A.*étage : 2.*zones : Nord.*filter key : Ada/i);
  expect(summary).not.toMatch(/__|filter_key|door|floor/);
});

it.each(["en", "fr"] as const)("asks to delete a page in the words of the app in %s", (locale) => {
  setLocale(locale);
  const view = toolApprovalView({
    title: "Approval", options: [], tool: "delete_page", confinedRequest: { kind: "page-delete" },
    subtitle: "While it handled an email or a phone message it received, Ada asks to delete this page: “Colis”",
    toolInput: JSON.stringify({ page_id: "packages", title: "Colis" }),
  }, "Ada");
  expect(view.summary).toBe(t("approval.confined.pageDelete", { context: t("approval.confined.received"), name: "Ada", text: "Colis" }));
});

it("opens only the sent arguments on an interval change", async () => {
  interfaceLayoutChoice.set("sagax");
  ask({ tool: "update_artifact", confinedRequest: { kind: "page-source", effective: JSON.stringify({ source }) },
    subtitle: "Colis…", toolInput: JSON.stringify({ page_id: "packages", title: "Colis", interval_seconds: 90 }) });
  await mount();
  const card = floating()!;
  await click(card.querySelector("[data-technical-details] button"));
  expect(card.querySelector("[data-technical-details]")?.textContent).not.toContain("source");
  expect(card.querySelector("[data-approval-summary]")?.textContent).toContain("blue");
});

it("keeps the same message open when the reminder hands it back", async () => {
  interfaceLayoutChoice.set("sagax");
  ask({ tool: "message_user", confinedRequest: { kind: "person-message" },
    toolInput: JSON.stringify({ user: "Ada", text: "Received. ".repeat(50) }) });
  await mount();
  await click(floating()!.querySelector("[data-expandable-toggle]"));
  expect(inThread()!.querySelector("[data-expandable-toggle]")?.getAttribute("aria-expanded")).toBe("true");
  expect(send).not.toHaveBeenCalled();
});

it("keeps a focused message toggle in the transcript when expansion pushes the answers out of view", async () => {
  interfaceLayoutChoice.set("sagax");
  ask({ tool: "message_user", confinedRequest: { kind: "person-message" },
    toolInput: JSON.stringify({ user: "Ada", text: "Received. ".repeat(50) }) });
  // Hit testing sees the answers until the message grows above them.
  const buttons = () => Array.from(inThread()?.querySelectorAll("[data-approval-buttons] button") ?? []);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(buttons().indexOf(this) * 20, 100, 20, 20);
  });
  Object.defineProperty(document, "elementsFromPoint", { configurable: true, value: (x: number) =>
    inThread()?.querySelector('[data-expandable="open"]') ? [] : [buttons()[Math.floor(x / 20)]] });
  await mount();
  const toggle = inThread()!.querySelector<HTMLElement>("[data-expandable-toggle]")!;
  toggle.focus();
  await click(toggle);
  await act(async () => { await new Promise<void>((resolve) => requestAnimationFrame(() => resolve())); });
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(floating()).toBeNull();
  expect(document.activeElement).toBe(toggle);
});

/** The card of the conversation where every box is laid out, its answers under the composer. */
function threadCardAt(top: () => number) {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.closest("[data-inline-approval]") && !this.closest("[data-approval-fallback]") ? new DOMRect(0, top(), 200, 300) : new DOMRect(0, 0, room, 600);
  });
  const buttons = () => inThread()?.querySelectorAll("[data-approval-buttons] button") ?? [];
  Object.defineProperty(document, "elementsFromPoint", { configurable: true, value: () => [...buttons()].slice(0, 1).map((button) => button.parentElement) });
}

it("hands over a request its pane leaves two lines to, with the keyboard the press left on it", async () => {
  interfaceLayoutChoice.set("sagax");
  ask({ tool: "schedule_routine", toolInput: undefined, subtitle: "Action: Create routine\nName: Invoices\n\nInstructions:\nFile it.", routineRequest: { version: 1, requestId: "r1", botId: bot.id, threadId: "report-thread", createdAt: 1, reviewFirst: true, shown: PRINT, operation: { action: "create", routine: { name: "Invoices" } } } });
  threadCardAt(() => 100);
  const buttons = () => Array.from(inThread()?.querySelectorAll("[data-approval-buttons] button") ?? []);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(Math.max(0, buttons().indexOf(this)) * 20, 100, 20, 20);
  });
  Object.defineProperty(document, "elementsFromPoint", { configurable: true, value: (x: number) => [buttons()[Math.floor(x / 20)]] });
  let height = 200;
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) { return this.matches("[data-request-text]") ? height : 0; });
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) { return this.matches("[data-request-text]") ? 900 : 0; });
  const settle = () => act(async () => { window.dispatchEvent(new Event("resize")); await new Promise<void>((resolve) => requestAnimationFrame(() => resolve())); });
  await mount();
  const review = inThread()!.querySelector<HTMLElement>("[data-decision=review]")!;
  review.focus();
  await click(review);
  await settle();
  expect(inThread()!.querySelector("[data-request-text]")).not.toBeNull();
  expect(floating(), "room to read it in the thread").toBeNull();
  height = 48;
  await settle();
  expect(floating()?.querySelector("[data-request-text]")).toBeTruthy();
  expect(document.activeElement).toBe(floating()!.querySelector("[data-decision=review]"));
});

it("keeps the card in the conversation while the keyboard is on any of its controls, and hands it over once the card is gone", async () => {
  interfaceLayoutChoice.set("sagax");
  ask({ tool: "message_user", confinedRequest: { kind: "person-message" },
    toolInput: JSON.stringify({ user: "Ada", text: "Received. ".repeat(50) }) });
  let top = 100;
  threadCardAt(() => top);
  const frame = () => act(async () => { await new Promise<void>((resolve) => requestAnimationFrame(() => resolve())); });
  // every answer is under what the first box holds: only the focus keeps the card
  inTranscript = true;
  await mount();
  expect(floating()).not.toBeNull();
  for (const control of ["[data-expandable-toggle]", "[data-technical-details] button"]) {
    const node = inThread()!.querySelector<HTMLElement>(control)!;
    node.focus();
    await act(async () => { window.dispatchEvent(new Event("resize")); });
    await frame();
    expect(floating(), control).toBeNull();
    expect(document.activeElement).toBe(node);
  }
  inThread()!.querySelector<HTMLElement>("[data-expandable-toggle]")!.focus();
  top = -900;
  await act(async () => { window.dispatchEvent(new Event("resize")); });
  await frame();
  expect(document.activeElement).toBe(floating()!.querySelector("[data-expandable-toggle]"));
});

it.each([
  ["a low window: they go under its foot by what is missing", 300, "-146px"],
  ["a tall one: they stay whole at its foot", 520, ""],
])("shows what is asked before the answers in %s", async (_what, height, bottom) => {
  interfaceLayoutChoice.set("sagax");
  ask({ tool: "message_user", confinedRequest: { kind: "person-message" }, toolInput: JSON.stringify({ user: "Ada", text: "Received." }) });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (!this.closest("[data-approval-fallback]")) return new DOMRect(0, -500, 200, 80);
    if (this.matches("[data-approval-buttons]")) return new DOMRect(16, 0, 300, 230);
    if (this.matches("[data-decision]")) return new DOMRect(16, 10, 140, 28);
    return new DOMRect(16, 0, 300, this.matches("[data-approval-summary]") ? 200 : this.className.includes("overflow-auto") ? height : 90);
  });
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(480);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(height);
  await mount();
  const answers = floating()!.querySelector<HTMLElement>("[data-approval-buttons]")!;
  expect(answers.style.bottom).toBe(bottom);
  // Deny and Allow once then share the first row, which never goes under
  expect(answers.classList.contains("approval-low")).toBe(bottom !== "");
});

it.each(["person-message", "page-source", "page-delete"])("keeps the meeting context for %s", (kind) => {
  setLocale("fr");
  const view = toolApprovalView({
    title: "Approval", subtitle: "Review this request", options: [], tool: kind === "person-message" ? "message_user" : "update_artifact",
    confinedRequest: { kind, context: "heard" },
    toolInput: JSON.stringify({ user: "Ada", text: "Vendredi", title: "Colis", source }),
  }, "Nimbus");
  expect(view.summary).toContain("Pendant le résumé de la réunion ou de la conversation");
  expect(view.summary).toContain(kind === "person-message" ? "Ada" : "Colis");
});
