// @vitest-environment happy-dom
// A ticket chip's card, entered the normal way (click the chip in a message),
// becomes the ticket window (M-20261127-101) through the record's detail
// route: the fields column at the left in every tab, the tabs over the right
// side, each tab's reads and writes; a server without that route leaves the
// original card.
import { createElement, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { agreementCard, answer, companyCard, nimbusProduct, ticketCard } from "@/lib/record-card-fixtures";
import { resetPersonProducts, seedPersonProducts } from "@/lib/person-products";
import { peekRecordCard, readRecordCard, RECORD_CARD_TTL_MS, resetRecordCards } from "@/lib/record-cards";
import { resetRecordDetail, seedRecordCounts } from "@/components/useRecordDetail";
import { seedDetailSection } from "@/components/record-window/useDetailSections";
import { parseDetailPage, type DetailSection } from "@/lib/record-detail";
import { HOVER_INTENT_MS } from "./LinkHoverCard";
import { ChatMarkdown } from "./ChatMarkdown";
import { loadMarkdownEditorCore } from "./markdown/MarkdownEditor";
import { markdownText, typeMarkdown } from "./markdown/markdown-editor-test-utils";

vi.mock("@/lib/app-links", async (original) => ({ ...(await original<typeof import("@/lib/app-links")>()), openExternalLink: vi.fn(async () => {}) }));
vi.mock("@/lib/diagram-view", async (original) => ({ ...(await original<typeof import("@/lib/diagram-view")>()), downloadBlob: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LINK = "sagax://record/nimbus_desk/ticket/481516";
let host: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; method: string; body?: string }>;
let detail: (url: URL, method: string, body?: string) => Response;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const FIELDS = ["status", "priority", "board", "type", "subtype", "item", "owner", "team", "agreement", "contact"];

const chip = () => host.querySelector<HTMLElement>("[data-record-link]")!;
const card = () => document.querySelector<HTMLElement>("[data-record-card]");
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await vi.advanceTimersByTimeAsync(20); }); };
const tabs = () => [...document.querySelectorAll<HTMLElement>('[role="tab"]')];
const windowTabs = () => [...document.querySelectorAll<HTMLElement>("[data-record-tab]")];
const tab = (name: string) => document.querySelector<HTMLElement>(`[data-record-tab="${name}"]`)!;
const writes = () => calls.filter((call) => call.method === "POST").map((call) => JSON.parse(call.body!));
const setValue = (node: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto = node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(node, value);
  node.dispatchEvent(new Event("input", { bubbles: true }));
};
const noteKind = (scope: ParentNode) => scope.querySelector<HTMLButtonElement>("[data-record-composer-kind] [data-pill-select]")!;
const setNoteKind = async (trigger: HTMLButtonElement, label: string) => {
  await act(async () => trigger.click());
  const option = [...document.querySelectorAll<HTMLElement>("[role=option]")].find((one) => one.textContent === label)!;
  await act(async () => option.click());
};
const detailCalls = (section: string) => calls.filter((call) => call.url.includes("/detail") && call.url.includes(`section=${section}`));
/** every read of the detail route, as its section and page: what opening the record costs */
const detailReads = () => calls.filter((call) => call.url.includes("/detail")).map((call) => {
  const url = new URL(call.url, "http://console.test");
  return `${url.searchParams.get("section") ?? "?"}${url.searchParams.get("page") ?? ""}`;
});
const fire = (target: EventTarget, type: string) => act(() => { target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "mouse" })); });
const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const closeWindow = async () => {
  await act(async () => { card()!.querySelector<HTMLButtonElement>("[aria-label=Close]")!.click(); });
  await settle();
};
/** the note's editor in the sheet (the app's markdown editor, its chunk loaded before the tests) */
const sheetEditor = (scope: ParentNode = document) => scope.querySelector<HTMLElement>("[data-record-sheet] .cm-content")!;
const typeNote = (text: string, scope?: ParentNode) => act(async () => typeMarkdown(sheetEditor(scope), text));
const key = (target: EventTarget, name: string, options: KeyboardEventInit = {}) => act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options })); });
/** a section as the read path keeps it: parsed from the payload the console would have sent */
const pageOf = (section: DetailSection, raw: unknown) => parseDetailPage(section, raw, () => () => {}).page;

async function open(link = LINK, label = "#481516") {
  await act(async () => root.render(createElement(ChatMarkdown, { text: `[${label}](${link})`, botId: "bot-1", draftId: "bot:bot-1:t-1", message: { threadId: "t-1", messageId: "m-1" } })));
  await act(async () => { chip().click(); });
  await settle();
}

beforeAll(async () => { await loadMarkdownEditorCore(); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  setLocale("en");
  document.documentElement.dataset.reducedMotion = "true";
  resetRecordCards();
  resetRecordDetail();
  resetPersonProducts();
  seedPersonProducts([nimbusProduct()]);
  calls = [];
  detail = (url) => {
    const section = url.searchParams.get("section");
    if (section === "counts") return json({ counts: { time: 3, attachments: 1 }, fields: FIELDS });
    if (section === "time") {
      return url.searchParams.get("page") === "2"
        ? json({ lines: [{ date: "Nov 16", member: "Support", hours: "1 h", note: "Second page" }], next: null, totalHours: "3 h" })
        : json({ lines: [{ date: "Nov 18", member: "Support", hours: "1 h", note: "First page" }, { date: "Nov 17", member: "Support", hours: "1 h", note: "Also first" }], next: 2, totalHours: "3 h" });
    }
    if (section === "attachments") return json({ lines: [{ name: "print-test.txt", size: "10 B", date: "Nov 18", id: "77" }], next: null });
    if (section === "choices") {
      return url.searchParams.get("page") === "2"
        ? json({ choices: [{ value: "5", label: "Billing" }], next: null })
        : json({ choices: [{ value: "3", label: "Service desk" }], next: 2 });
    }
    return json({ lines: [], next: null });
  };
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(String(input), "http://console.test");
    const method = init?.method ?? "GET";
    calls.push({ url: String(input), method, body: typeof init?.body === "string" ? init.body : undefined });
    if (url.pathname.endsWith("/detail")) return detail(url, method, typeof init?.body === "string" ? init.body : undefined);
    const body = url.pathname.includes("/company/")
      ? companyCard(Date.now(), "en")
      : url.pathname.includes("/agreement/")
        ? agreementCard(Date.now(), "en")
        : ticketCard(Date.now(), "en");
    return json(answer(body));
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  delete document.documentElement.dataset.reducedMotion;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the ticket window through its chip", () => {
  it("shows its tabs in their order with their counts, follows every page and reads a tab once", async () => {
    await open();
    // a console that lists no actions takes what it takes: every tab is offered, a count it does not send is no number
    // the plan's rows are not read for the window's open, so its tab has no number yet (M-20261129-031)
    expect(windowTabs().map((one) => one.textContent)).toEqual(["Notes0", "Schedule", "Time & expenses3", "Configurations", "Attachments1", "Data"]);
    expect(tab("notes").getAttribute("aria-selected")).toBe("true");
    // no Overview tab, no "Mark done" in the head, no "Customer notified"
    expect(card()!.textContent).not.toMatch(/Overview|Customer notified/);
    expect(card()!.querySelector("[data-record-window-head]")!.textContent).not.toContain("Mark done");
    await act(async () => tab("time").click());
    await settle();
    expect(detailCalls("time").map((call) => new URL(call.url, "http://x").searchParams.get("page"))).toEqual(["1", "2"]);
    expect(document.querySelectorAll("[data-record-entry]")).toHaveLength(3);
    // the plan's rows are read when its tab opens, and its count arrives with them
    await act(async () => tab("plan").click());
    await settle();
    expect(detailCalls("schedule")).toHaveLength(1);
    expect(detailCalls("activities")).toHaveLength(1);
    expect(windowTabs().map((one) => one.textContent)).toContain("Schedule0");
    await act(async () => tab("attachments").click());
    await settle();
    await act(async () => tab("time").click());
    await settle();
    expect(detailCalls("time")).toHaveLength(2);
  });

  it("hides an empty tab where nothing can be added, and shows it where something can (M-20261127-143)", async () => {
    detail = ((base) => (url, method, body) => url.searchParams.get("section") === "counts"
      ? json({ counts: { time: 0, schedule: 0, activities: 0, configurations: 0, attachments: 0, stats: 0 }, fields: FIELDS, actions: ["note.add", "configuration.add"] })
      : base(url, method, body))(detail);
    await open();
    expect(windowTabs().map((one) => one.dataset.recordTab)).toEqual(["notes", "configurations"]);
  });

  it("opens Data last and draws the AccountDataTab pods from stats (M-20261128-152)", async () => {
    detail = ((base) => (url, method, body) => {
      if (url.searchParams.get("section") === "stats") {
        return json({
          stats: {
            hours: [{ label: "Nov", value: 3.5, text: "3.5 h" }, { label: "Oct", value: 1.2, text: "1.2 h" }],
            types: [{ label: "Incident", value: 1, text: "1" }],
            resolution: { text: "1.8 d", detail: "over the last 12 months" },
            billable: [{ billing: "B", share: 78, text: "78 %" }, { billing: "NC", share: 15, text: "15 %" }, { billing: "DNB", share: 7, text: "7 %" }],
          },
        });
      }
      return base(url, method, body);
    })(detail);
    await open();
    expect(tab("data").textContent).toBe("Data");
    await act(async () => tab("data").click());
    await settle();
    expect(tab("data").getAttribute("aria-selected")).toBe("true");
    expect(card()!.querySelector("[data-record-ticket-tab]")!.getAttribute("data-record-ticket-tab")).toBe("data");
    expect([...card()!.querySelectorAll("[data-record-stat]")].map((pod) => pod.getAttribute("data-record-stat"))).toEqual(["hours", "types", "resolution", "billable"]);
    expect(card()!.querySelector('[data-record-stat="billable"]')!.textContent).toContain("Billable 78 %");
    expect(detailCalls("stats")).toHaveLength(1);
  });

  it("keeps the fields column beside every tab, the tabs over the right side only (M-20261127-105, M-20261127-106)", async () => {
    await open();
    for (const name of ["notes", "plan", "time", "attachments", "data"]) {
      if (!document.querySelector(`[data-record-tab="${name}"]`)) continue;
      await act(async () => tab(name).click());
      await settle();
      const left = card()!.querySelector('[data-record-side="left"]')!;
      expect(left.querySelector("[data-record-ticket-side]"), name).not.toBeNull();
      expect(left.querySelector("[data-record-tabs]"), name).toBeNull();
      expect(card()!.querySelector('[data-record-side-head] [data-record-tabs]'), name).not.toBeNull();
    }
    // version A: the company card on top, then the named fields, Type > Subtype > Item on one line
    const side = card()!.querySelector("[data-record-ticket-side]")!;
    expect(side.querySelector("[data-record-company-card]")!.textContent).toContain("Acme Fabrication");
    expect(side.querySelector("[data-record-company-card]")!.textContent).toContain("418 555-0142");
    const labels = [...side.querySelectorAll("[data-record-facts] dt")].map((one) => one.textContent);
    expect(labels.slice(0, 6)).toEqual(["Owner", "Team", "Board", "Type", "Time", "Agreement"]);
    expect(side.querySelector("[data-record-type-line]")!.querySelectorAll('[aria-label="Type"], [aria-label="Subtype"], [aria-label="Item"]')).toHaveLength(3);
    expect(side.querySelector("[data-record-dates]")!.textContent).toMatch(/Opened/);
  });

  it("lays the fields column as one grid: pickers fill their cell, the type levels whole, an arrow at the row's end opens (M-20261129-032)", async () => {
    await open();
    const side = card()!.querySelector("[data-record-ticket-side]")!;
    // every picker of the column fills its cell: its chevron sits at the cell's end, one column for every row
    const pickers = [...side.querySelectorAll<HTMLElement>("[data-pill-select]")];
    expect(pickers.length).toBeGreaterThan(5);
    for (const picker of pickers.filter((one) => !one.closest("[data-record-type-line]"))) expect(picker.className, picker.getAttribute("aria-label")!).toContain("w-full");
    // with no room measured the cascade is stacked, each level whole on its own line, no separator
    const line = side.querySelector<HTMLElement>("[data-record-type-line]")!;
    expect(line.hasAttribute("data-record-type-stacked")).toBe(true);
    expect([...line.querySelectorAll("[data-record-type-part]")].map((part) => part.getAttribute("data-record-type-part"))).toEqual(["type", "subtype", "item"]);
    // the company's name is words, its arrow at the row's end; the contact, a picker, keeps its own arrow and its phone under it
    const company = side.querySelector<HTMLElement>("[data-record-company-card]")!;
    expect(company.querySelector("[data-record-company]")!.textContent).toBe("Acme Fabrication");
    expect(company.querySelector("[data-record-company-link]")!.getAttribute("aria-label")).toBe("Open");
    const contact = company.querySelector<HTMLElement>("[data-record-person=contact]")!;
    expect(contact.querySelector("[data-pill-select]")!.textContent).toContain("Ada Lindqvist");
    expect(contact.textContent).toContain("418 555-0142");
    const arrow = contact.parentElement!.querySelector<HTMLElement>("[data-record-open-ref]")!;
    expect(arrow.title).toBe("Ada Lindqvist");
    await act(async () => arrow.click());
    await settle();
    expect(card()!.querySelector("[data-record-window]")!.getAttribute("data-record-window")).toBe("nimbus_desk/contact");
  });

  it("filters the notes by kind with their counts, all of them first, newest first, and writes a new one only from its zone", async () => {
    detail = ((base) => (url, method, body) => {
      if (method === "POST") return json({ updated: true });
      if (url.searchParams.get("section") === "notes") return json({ lines: [
        { id: "1", author: "Support", kind: "discussion", timestamp: "2026-10-01T10:00:00Z", text: "First reply" },
        { id: "2", author: "Dispatch", kind: "internal", timestamp: "2026-10-03T10:00:00Z", text: "Staff note" },
        { id: "3", author: "Support", kind: "discussion", timestamp: "2026-10-02T10:00:00Z", text: "Latest reply" },
      ] });
      return base(url, method, body);
    })(detail);
    await open();
    const filters = () => [...card()!.querySelectorAll<HTMLElement>("[data-record-note-filters] [role=tab]")];
    expect(filters().map((one) => one.textContent)).toEqual(["Discussion2", "Internal1", "Resolution0", "All3"]);
    expect(filters()[3]!.getAttribute("aria-selected")).toBe("true");
    const bodies = () => [...card()!.querySelectorAll("[data-record-note] [data-record-markdown]")].map((one) => one.textContent);
    expect(bodies()).toEqual(["Staff note", "Latest reply", "First reply"]);
    await act(async () => filters()[0]!.click());
    expect(bodies()).toEqual(["Latest reply", "First reply"]);
    // the zone opens on the click only, on the row of the filters
    expect(card()!.querySelector("[data-record-composer]")).toBeNull();
    expect(card()!.querySelector("[data-record-note-filters]")!.parentElement!.querySelector("[data-record-note-new]")).not.toBeNull();
    await act(async () => card()!.querySelector<HTMLElement>("[data-record-note-new]")!.click());
    const zone = card()!.querySelector<HTMLFormElement>("[data-record-composer]")!;
    await setNoteKind(noteKind(zone), "Internal");
    await typeNote("  Roller replaced  ");
    await act(async () => zone.querySelector<HTMLElement>("[data-record-sheet-save]")!.click());
    await settle();
    expect(writes()).toEqual([{ action: "note.add", set: { kind: "internal", text: "  Roller replaced  " } }]);
    // the notes are read again, fresh
    expect(detailCalls("notes").some((call) => call.url.includes("fresh=1"))).toBe(true);
    expect(card()!.querySelector("[data-record-composer]")).toBeNull();
    // an existing note is removed at its right, asked once in place
    await act(async () => card()!.querySelector<HTMLElement>("[data-record-note] [data-record-remove]")!.click());
    await act(async () => card()!.querySelector<HTMLElement>("[data-record-row-confirm] button")!.click());
    await settle();
    expect(writes().at(-1)).toEqual({ action: "note.remove", id: "3" });
  });

  it("plans meetings, resources and activities together: open first, newest first, the done ones on demand, each marked done in place", async () => {
    detail = ((base) => (url, method, body) => {
      const section = url.searchParams.get("section");
      if (method === "POST") return json({ updated: true });
      if (section === "schedule") return json({ lines: [
        { id: "10", kind: "resource", member: "Noor Haddad", startTimestamp: "2026-11-26T21:30:00Z", endTimestamp: "2026-11-26T22:00:00Z", where: "Remote", doneFlag: false },
        { id: "11", kind: "meeting", member: "Bruno Tremblay", startTimestamp: "2026-12-14T19:30:00Z", endTimestamp: "2026-12-14T20:30:00Z", where: "Remote", doneFlag: false },
        { id: "12", kind: "resource", member: "Noor Haddad", startTimestamp: "2026-10-22T13:00:00Z", endTimestamp: "2026-10-22T13:20:00Z", where: "Remote", doneFlag: true },
      ] });
      if (section === "activities") return json({ lines: [{ id: "20", subject: "Call the customer back", type: "Task", date: "Dec 2", dateStart: "2026-12-02T14:00:00Z", assigned: "Noor Haddad", done: false }] });
      return base(url, method, body);
    })(detail);
    await open();
    // the plan's rows are read when its tab opens, so its tab carries no number before that (M-20261129-031)
    expect(tab("plan").textContent).toBe("Schedule");
    await act(async () => tab("plan").click());
    await settle();
    expect(tab("plan").textContent).toBe("Schedule3");
    const rows = () => [...card()!.querySelectorAll<HTMLElement>("[data-plan-row]")];
    expect(rows().map((row) => row.dataset.planRow)).toEqual(["meeting", "activity", "resource"]);
    expect(rows().map((row) => row.querySelector("[data-schedule-kind]")!.textContent)).toEqual(["Meeting", "Activity", "Resource"]);
    // no Team and Location row: the fields column has them
    expect(card()!.querySelector("[data-record-plan]")!.textContent).not.toMatch(/Team/);
    await act(async () => card()!.querySelector<HTMLElement>("[data-record-show-done]")!.click());
    expect(rows()).toHaveLength(4);
    expect(rows()[3]!.hasAttribute("data-plan-done")).toBe(true);
    await act(async () => rows()[1]!.querySelector<HTMLElement>('[data-record-mark-done="done"]')!.click());
    await settle();
    expect(writes()).toEqual([{ action: "schedule.done", id: "20", set: { kind: "activity", done: true } }]);
    // the + opens Meeting, Resource, Activity, at the right of the block
    await act(async () => card()!.querySelector<HTMLElement>("[data-record-plan] [data-record-add]")!.click());
    expect([...card()!.querySelectorAll("[data-record-add-choice]")].map((one) => one.textContent)).toEqual(["Meeting", "Resource", "Activity"]);
    // no "Assign me"
    expect(card()!.textContent).not.toContain("Assign me");
  });

  it("lists time and expenses by day with their totals and billing, the billing changed in place (M-20261127-138)", async () => {
    detail = ((base) => (url, method, body) => {
      const section = url.searchParams.get("section");
      if (method === "POST") return json({ updated: true });
      if (section === "time") return json({ totalHours: "1.5 h", lines: [
        { id: "81", start: "2026-11-26T21:10:00Z", member: "Noor Haddad", hours: "0.5 h", hours_value: 0.5, work_type: "Management", billing: "B", note: "Invitation sent" },
        { id: "82", start: "2026-11-23T20:05:00Z", member: "Noor Haddad", hours: "1 h", hours_value: 1, work_type: "Meeting", billing: "NC", note: "Follow-up" },
      ], next: null });
      if (section === "expenses") return json({ lines: [{ id: "91", start: "2026-11-26T17:00:00Z", member: "Noor Haddad", type: "Mileage", amount: "$86.40", amount_value: 86.4, billing: "B", note: "Round trip" }] });
      return base(url, method, body);
    })(detail);
    await open();
    await act(async () => tab("time").click());
    await settle();
    const totals = card()!.querySelector("[data-record-time-totals]")!;
    expect(totals.querySelector("[data-record-total-hours]")!.textContent).toBe("1.50 h");
    expect(totals.textContent).toContain("of which 0.50 h billable");
    expect(totals.querySelector("[data-record-total-expenses]")!.textContent).toMatch(/86\.40/);
    expect(totals.textContent).toMatch(/Billable · 0\.50 h.*No charge · 1\.00 h.*Do not bill · 0\.00 h/);
    const days = [...card()!.querySelectorAll<HTMLElement>("[data-record-day]")];
    expect(days.map((day) => day.querySelectorAll("[data-record-entry]").length)).toEqual([2, 1]);
    expect(days[0]!.textContent).toContain("Invitation sent");
    expect(days[0]!.textContent).toContain("Management");
    await act(async () => days[0]!.querySelector<HTMLElement>('[data-record-entry="time"] [data-billing]')!.click());
    await act(async () => card()!.querySelector<HTMLElement>('[data-billing-choice="DNB"]')!.click());
    await settle();
    expect(writes()).toEqual([{ action: "time.update", id: "81", set: { billing: "DNB" } }]);
    // + Time opens its form only on the click
    expect(card()!.querySelector("[data-record-time-form]")).toBeNull();
    await act(async () => card()!.querySelector<HTMLElement>("[data-record-add-time]")!.click());
    expect(card()!.querySelector('[data-record-time-form="time"]')).not.toBeNull();
  });

  it("says in words that the console does not take a write yet, and keeps the zone open", async () => {
    detail = ((base) => (url, method, body) => method === "POST" ? json({ state: "unavailable", code: "action_unknown" }, 400) : base(url, method, body))(detail);
    await open();
    await act(async () => card()!.querySelector<HTMLElement>("[data-record-note-new]")!.click());
    const zone = card()!.querySelector<HTMLFormElement>("[data-record-composer]")!;
    await typeNote("Hello");
    await act(async () => zone.querySelector<HTMLElement>("[data-record-sheet-save]")!.click());
    await settle();
    expect(zone.querySelector('[role="alert"]')!.textContent).toBe("Your console does not take this change yet.");
    expect(card()!.querySelector("[data-record-composer]")).not.toBeNull();
  });

  it("never writes a note twice: a retry after a refused time entry sends the time only", async () => {
    let refuseTime = true;
    detail = ((base) => (url, method, body) => {
      if (method === "POST") {
        const ask = JSON.parse(body!);
        if (ask.action === "time.add" && refuseTime) return json({ state: "unavailable", code: "action_unknown" }, 400);
        return json({ updated: true });
      }
      return base(url, method, body);
    })(detail);
    await open();
    await act(async () => card()!.querySelector<HTMLElement>("[data-record-note-new]")!.click());
    const zone = card()!.querySelector<HTMLFormElement>("[data-record-composer]")!;
    await typeNote("Diagnosis");
    await act(async () => zone.querySelector<HTMLElement>("[data-record-composer-addtime]")!.click());
    await act(async () => setValue(zone.querySelector<HTMLInputElement>("[data-record-composer-time] input")!, "0.5"));
    await act(async () => zone.querySelector<HTMLElement>("[data-record-sheet-save]")!.click());
    await settle();
    expect(writes().map((one) => one.action)).toEqual(["note.add", "time.add"]);
    expect(zone.querySelector('[role="alert"]')!.textContent).toBe("Your console does not take this change yet.");
    expect(zone.querySelector("[data-record-composer-partial]")).not.toBeNull();
    refuseTime = false;
    await act(async () => zone.querySelector<HTMLElement>("[data-record-sheet-save]")!.click());
    await settle();
    expect(writes().map((one) => one.action)).toEqual(["note.add", "time.add", "time.add"]);
    expect(card()!.querySelector("[data-record-composer]")).toBeNull();
  });

  it("writes and edits a note in a sheet inside the window, in the app's markdown editor, its Markdown kept as typed (M-20261129-033)", async () => {
    // the product's own Markdown: bold, a list, the rule it escapes, a long link
    const stored = "Check the grid.\n\n**On my side:**\n1. Compare with 2025.\n\n\\_\\_\\_\n\nGrid: [price-grid-2026-final-version-reviewed.xlsx](https://desk.example/records/tickets/481516/documents/price-grid-2026-final-version-reviewed)";
    detail = ((base) => (url, method, body) => {
      if (method === "POST") return json({ updated: true });
      if (url.searchParams.get("section") === "notes") return json({ lines: [{ id: "1", author: "Support", kind: "internal", timestamp: "2026-10-01T10:00:00Z", text: stored }] });
      return base(url, method, body);
    })(detail);
    await open();
    await act(async () => card()!.querySelector<HTMLElement>("[data-record-note] [data-record-edit]")!.click());
    const sheet = card()!.querySelector<HTMLElement>("[data-record-sheet]")!;
    // in the window, never over the app: the frame's own host, the note still drawn under it
    expect(sheet.closest("[data-record-sheet-host]")!.parentElement!.hasAttribute("data-record-window")).toBe(true);
    expect(sheet.getAttribute("role")).toBe("dialog");
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    expect(sheet.querySelector("h2")!.textContent).toBe("Edit the note of Support");
    expect(card()!.querySelector("[data-record-note]")).not.toBeNull();
    // the app's one editor: its toolbar and its views; the text as the product stores it
    expect(sheet.querySelector("[data-markdown-editor='record-note'] [role=toolbar]")).not.toBeNull();
    expect(markdownText(sheetEditor())).toBe(stored);
    // the kind stays beside the editor; saved unchanged, the text goes out the same, no escape added
    const kind = noteKind(sheet);
    expect(kind.textContent).toBe("Internal");
    await setNoteKind(kind, "Discussion");
    await act(async () => sheet.querySelector<HTMLElement>("[data-record-sheet-save]")!.click());
    await settle();
    expect(writes()).toEqual([{ action: "note.update", id: "1", set: { text: stored, kind: "discussion" } }]);
    expect(card()!.querySelector("[data-record-sheet]")).toBeNull();
    // a line added: only that line changes, and Cmd + Enter saves
    await act(async () => card()!.querySelector<HTMLElement>("[data-record-note] [data-record-edit]")!.click());
    await typeNote(`${stored}\nDone.`);
    await key(sheetEditor(), "Enter", { metaKey: true });
    await settle();
    expect(writes()[1]).toEqual({ action: "note.update", id: "1", set: { text: `${stored}\nDone.`, kind: "internal" } });
    expect((writes()[1].set.text as string).split("\\_").length - 1).toBe(3);
    expect(card()!.querySelector("[data-record-sheet]")).toBeNull();
  });

  it.each(["choose", "paste", "drop"] as const)("inserts an image via %s at the caret and saves its Markdown with the note", async (inputMethod) => {
    const url = "/api/v1/pulsabot/people/me/products/nimbus_desk/records/ticket/481516/detail?section=download&field=78";
    const base = detail;
    detail = (request, method, body) => {
      if (method === "POST") {
        const action = JSON.parse(body!).action;
        return json(action === "attachment.add" ? { updated: true, document: { id: "78", name: "screen.png", url } } : { updated: true });
      }
      return base(request, method, body);
    };
    await open();
    await act(async () => card()!.querySelector<HTMLElement>("[data-record-note-new]")!.click());
    await typeNote("**Keep this text.**");
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array([0])], "screen.png", { type: "image/png" }));
    await act(async () => {
      if (inputMethod === "choose") {
        const input = document.querySelector<HTMLInputElement>("[data-record-sheet] [data-markdown-editor] input[type=file]")!;
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        const event = inputMethod === "paste"
          ? new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true })
          : Object.assign(new Event("drop", { bubbles: true, cancelable: true }), { dataTransfer: transfer });
        expect(sheetEditor().dispatchEvent(event)).toBe(false);
      }
    });
    await settle();
    const expected = `![screen.png](${url})\n\n**Keep this text.**`;
    expect(markdownText(sheetEditor())).toBe(expected);
    await act(async () => document.querySelector<HTMLButtonElement>("[data-record-sheet-save]")!.click());
    expect(writes()).toEqual([
      { action: "attachment.add", set: { name: "screen.png", content_type: "image/png", base64: "AA==" } },
      { action: "note.add", set: { kind: "discussion", text: expected } },
    ]);
  });

  it("asks before dropping a changed note, from Escape, Cancel and the cross, and leaves at once when nothing changed", async () => {
    detail = ((base) => (url, method, body) => method === "POST" ? json({ updated: true }) : base(url, method, body))(detail);
    await open();
    const sheet = () => card()!.querySelector<HTMLElement>("[data-record-sheet]");
    const question = () => card()!.querySelector<HTMLElement>("[data-record-sheet-discard]");
    // nothing typed: Escape leaves the sheet, the window stays
    await act(async () => card()!.querySelector<HTMLElement>("[data-record-note-new]")!.click());
    expect(sheet()!.querySelector("h2")!.textContent).toBe("New note");
    await key(noteKind(sheet()!), "Escape");
    expect(sheet()).toBeNull();
    expect(card()).not.toBeNull();
    // something typed: Escape in the editor asks, in the window; Escape again goes back to the text
    await act(async () => card()!.querySelector<HTMLElement>("[data-record-note-new]")!.click());
    await typeNote("Draft");
    await key(sheetEditor(), "Escape");
    expect(question()!.querySelector("[role=alertdialog]")!.textContent).toContain("Close without saving?");
    expect(question()!.closest("[data-record-window]")).not.toBeNull();
    expect(card()).not.toBeNull();
    await key(question()!.querySelector("button")!, "Escape");
    expect(question()).toBeNull();
    expect(markdownText(sheetEditor())).toBe("Draft");
    // Cancel asks; the question's Cancel keeps the text
    await act(async () => sheet()!.querySelector<HTMLElement>("[data-record-sheet-cancel]")!.click());
    await act(async () => question()!.querySelector<HTMLElement>("button:not([data-confirm-action])")!.click());
    expect(sheet()).not.toBeNull();
    expect(markdownText(sheetEditor())).toBe("Draft");
    // the cross asks too; Discard drops the text and writes nothing
    await act(async () => sheet()!.querySelector<HTMLElement>("[data-dialog-close]")!.click());
    await act(async () => question()!.querySelector<HTMLElement>("[data-confirm-action]")!.click());
    expect(sheet()).toBeNull();
    expect(writes()).toEqual([]);
  });

  it("holds a changed note against a click outside the window and against the window's own close, and lets an unchanged one go", async () => {
    detail = ((base) => (url, method, body) => method === "POST" ? json({ updated: true }) : base(url, method, body))(detail);
    await open();
    const sheet = () => card()!.querySelector<HTMLElement>("[data-record-sheet]");
    const question = () => card()!.querySelector<HTMLElement>("[data-record-sheet-discard]");
    const note = () => card()!.querySelector<HTMLElement>("[data-record-note-new]")!;
    // nothing typed: the click outside closes the window, as it always did, with no question
    await act(async () => note().click());
    expect(sheet()!.querySelector("h2")!.textContent).toBe("New note");
    await fire(host, "pointerdown");
    await settle();
    expect(card()).toBeNull();
    expect(writes()).toEqual([]);
    // something typed: the same click asks, with the sheet's own question, inside the window
    await act(async () => { chip().click(); });
    await settle();
    await act(async () => note().click());
    await typeNote("Draft");
    await fire(host, "pointerdown");
    await settle();
    expect(question()!.querySelector("[role=alertdialog]")!.textContent).toContain("Close without saving?");
    expect(question()!.closest("[data-record-window]")!.getAttribute("data-record-window")).toBe("nimbus_desk/ticket");
    expect(markdownText(sheetEditor())).toBe("Draft");
    // a further click while the question is up: the same one question, never a second
    await fire(host, "pointerdown");
    await settle();
    expect(document.querySelectorAll("[data-record-sheet-discard]")).toHaveLength(1);
    // keeping the text keeps the window and the sheet exactly as they were
    await act(async () => question()!.querySelector<HTMLElement>("button:not([data-confirm-action])")!.click());
    await settle();
    expect(card()).not.toBeNull();
    expect(sheet()).not.toBeNull();
    expect(markdownText(sheetEditor())).toBe("Draft");
    // the chip that owns the window, pressed again, is held the same way
    await act(async () => { chip().click(); });
    await settle();
    expect(document.querySelectorAll("[data-record-sheet-discard]")).toHaveLength(1);
    expect(card()).not.toBeNull();
    expect(markdownText(sheetEditor())).toBe("Draft");
    // dropping it takes the whole window, which is what the click outside meant, and writes nothing
    await fire(host, "pointerdown");
    await settle();
    await act(async () => question()!.querySelector<HTMLElement>("[data-confirm-action]")!.click());
    await settle();
    expect(card()).toBeNull();
    expect(writes()).toEqual([]);
    // the window's own cross holds the close the same way
    await act(async () => { chip().click(); });
    await settle();
    await act(async () => note().click());
    await typeNote("Still here");
    await closeWindow();
    expect(question()!.textContent).toContain("Close without saving?");
    expect(card()).not.toBeNull();
    await act(async () => question()!.querySelector<HTMLElement>("[data-confirm-action]")!.click());
    await settle();
    expect(card()).toBeNull();
    expect(writes()).toEqual([]);
  });

  it("asks before another record takes the window's place, keeps one window up while it asks, and never opens that record when the text is kept", async () => {
    detail = ((base) => (url, method, body) => method === "POST" ? json({ updated: true }) : base(url, method, body))(detail);
    await act(async () => root.render(createElement(ChatMarkdown, {
      text: "[#481516](sagax://record/nimbus_desk/ticket/481516) and [Acme Fabrication](sagax://record/nimbus_desk/company/1001)",
      botId: "bot-1", draftId: "bot:bot-1:t-1", message: { threadId: "t-1", messageId: "m-1" },
    })));
    const chipOf = (kind: string) => host.querySelector<HTMLElement>(`[data-record-link="${kind}"]`)!;
    const windowOf = (type: string) => document.querySelector<HTMLElement>(`[data-record-window="${type}"]`);
    await act(async () => { chipOf("ticket").click(); });
    await settle();
    await act(async () => windowOf("nimbus_desk/ticket")!.querySelector<HTMLElement>("[data-record-note-new]")!.click());
    await typeNote("Draft");
    // the other chip opens its record in this window's place: the note is asked about first, and
    // the record on its way in stays off the screen while the question is up, so it neither covers
    // that question nor takes its focus (one window, and the question is what is on screen)
    await act(async () => { chipOf("company").click(); });
    await settle();
    const questions = document.querySelectorAll("[data-record-sheet-discard]");
    expect(questions).toHaveLength(1);
    const question = questions[0]!;
    expect(question.querySelector("[role=alertdialog]")!.textContent).toContain("Close without saving?");
    expect(question.closest("[data-record-window]")!.getAttribute("data-record-window")).toBe("nimbus_desk/ticket");
    expect(markdownText(document.querySelector<HTMLElement>("[data-record-sheet] .cm-content")!)).toBe("Draft");
    expect(document.querySelectorAll("[data-record-window]")).toHaveLength(1);
    expect(windowOf("nimbus_desk/company")).toBeNull();
    // keeping the text keeps the ticket window and its sheet exactly as they were, and the record
    // that came to take its place never opened at all
    await act(async () => question.querySelector<HTMLElement>("button:not([data-confirm-action])")!.click());
    await settle();
    expect(document.querySelectorAll("[data-record-sheet-discard]")).toHaveLength(0);
    expect(document.querySelectorAll("[data-record-window]")).toHaveLength(1);
    expect(windowOf("nimbus_desk/company")).toBeNull();
    expect(windowOf("nimbus_desk/ticket")!.querySelector("[data-record-sheet]")).not.toBeNull();
    expect(markdownText(sheetEditor())).toBe("Draft");
    // the other chip asked the same way a second time: dropping the text drops the ticket window,
    // and the record that took its place is the one left open
    await act(async () => { chipOf("company").click(); });
    await settle();
    expect(document.querySelectorAll("[data-record-sheet-discard]")).toHaveLength(1);
    expect(document.querySelectorAll("[data-record-window]")).toHaveLength(1);
    await act(async () => document.querySelector<HTMLElement>("[data-record-sheet-discard]")!.querySelector<HTMLElement>("[data-confirm-action]")!.click());
    await settle();
    expect(windowOf("nimbus_desk/ticket")).toBeNull();
    expect(windowOf("nimbus_desk/company")).not.toBeNull();
    expect(writes()).toEqual([]);
  });

  it("marks an entry done once at a time and says why when it is refused", async () => {
    let answer!: (response: Response) => void;
    detail = ((base) => (url, method, body) => {
      const section = url.searchParams.get("section");
      if (method === "POST") return new Promise<Response>((done) => { answer = done; }) as unknown as Response;
      if (section === "activities") return json({ lines: [{ id: "20", subject: "Call back", type: "Task", date: "Dec 2", dateStart: "2026-12-02T14:00:00Z", assigned: "Noor Haddad", done: false }] });
      return base(url, method, body);
    })(detail);
    await open();
    await act(async () => tab("plan").click());
    await settle();
    const button = () => card()!.querySelector<HTMLButtonElement>('[data-record-mark-done="done"]')!;
    await act(async () => button().click());
    expect(button().disabled).toBe(true);
    await act(async () => button().click());
    expect(writes()).toHaveLength(1);
    await act(async () => answer(json({ state: "unavailable", code: "action_unknown" }, 400)));
    await settle();
    expect(button().disabled).toBe(false);
    expect(button().parentElement!.querySelector('[role="alert"]')!.textContent).toBe("Your console does not take this change yet.");
  });

  it("changes a time entry's note without touching a billing the console did not send, and says why a billing change is refused", async () => {
    detail = ((base) => (url, method, body) => {
      const section = url.searchParams.get("section");
      if (method === "POST") return JSON.parse(body!).set?.billing ? json({ state: "unavailable", code: "action_unknown" }, 400) : json({ updated: true });
      if (section === "time") return json({ lines: [
        { id: "81", start: "2026-11-26T21:10:00Z", member: "Noor Haddad", hours: "0.5 h", hours_value: 0.5, note: "Invitation sent" },
        { id: "82", start: "2026-11-25T21:10:00Z", member: "Noor Haddad", hours: "1 h", hours_value: 1, billing: "B", note: "Follow-up" },
      ], next: null });
      return base(url, method, body);
    })(detail);
    await open();
    await act(async () => tab("time").click());
    await settle();
    const first = card()!.querySelector<HTMLElement>('[data-record-entry="time"]')!;
    await act(async () => first.querySelector<HTMLElement>("[data-record-edit]")!.click());
    const form = card()!.querySelector<HTMLFormElement>('[data-record-time-form="time"]')!;
    await act(async () => setValue(form.querySelector("textarea")!, "Invitation sent again"));
    await act(async () => form.querySelector<HTMLElement>("[data-record-form-submit]")!.click());
    await settle();
    expect(writes()).toEqual([{ action: "time.update", id: "81", set: { note: "Invitation sent again" } }]);
    const second = [...card()!.querySelectorAll<HTMLElement>('[data-record-entry="time"]')][1]!;
    await act(async () => second.querySelector<HTMLElement>("[data-billing]")!.click());
    await act(async () => card()!.querySelector<HTMLElement>('[data-billing-choice="NC"]')!.click());
    await settle();
    expect(card()!.querySelector('[data-record-entry="time"] [role="alert"], [data-record-day] [role="alert"]')!.textContent).toBe("Your console does not take this change yet.");
  });

  it("downloads an attachment through the authenticated detail path", async () => {
    const { downloadBlob } = await import("@/lib/diagram-view");
    detail = (url) => url.searchParams.get("section") === "download" && url.searchParams.get("field") === "77"
      ? json({ name: "print-test.txt", base64: btoa("Print test"), contentType: "text/plain" })
      : url.searchParams.get("section") === "counts" ? json({ counts: { attachments: 1 }, fields: [] })
        : json({ lines: url.searchParams.get("section") === "attachments" ? [{ name: "print-test.txt", size: "10 B", date: "Nov 18", id: "77" }] : [], next: null });
    await open();
    await act(async () => tab("attachments").click());
    await settle();
    await act(async () => document.querySelector<HTMLButtonElement>("[data-record-attachment]")!.click());
    await settle();
    expect(calls.some((call) => call.url.includes("section=download") && call.url.includes("field=77"))).toBe(true);
    expect(downloadBlob).toHaveBeenCalledWith(expect.any(Blob), "print-test.txt");
  });

  it("keeps quiet field pickers focusable and keyboard operable in the record window", async () => {
    await open();
    const side = card()!.querySelector("[data-record-ticket-side]")!;
    const pickers = [...side.querySelectorAll("[data-pill-select]")];
    expect(pickers.length).toBeGreaterThan(0);
    for (const picker of pickers) {
      expect(picker.hasAttribute("data-quiet-field")).toBe(true);
      const tokens = picker.className.split(/\s+/);
      expect(tokens).toContain("border-transparent");
      expect(tokens).toContain("hover:border-border");
      expect(tokens).not.toContain("border-border");
      expect(tokens).not.toContain("bg-inset");
    }
    expect(card()!.querySelector("[data-record-window-head] [data-quiet-field]")).toBeNull();

    const board = side.querySelector<HTMLButtonElement>('button[aria-label="Board"]')!;
    expect(board.getAttribute("aria-haspopup")).toBe("listbox");
    expect(board.getAttribute("aria-expanded")).toBe("false");
    expect(board.querySelector("[data-quiet-field-value]")?.classList.contains("text-ink-secondary")).toBe(true);
    expect(board.querySelector("[data-quiet-field-chevron]")?.getAttribute("aria-hidden")).toBe("true");
    expect(board.tabIndex).toBe(0);
    act(() => board.focus());
    expect(document.activeElement).toBe(board);
    await key(board, "ArrowDown");
    await settle();
    expect(board.getAttribute("aria-expanded")).toBe("true");
    const list = document.getElementById(board.getAttribute("aria-controls")!);
    expect(list?.getAttribute("role")).toBe("listbox");
    expect(list?.querySelector('[role="option"]')?.textContent).toBe("Service desk");
  });

  it("offers a dropdown for every allowed field, an absent value included, and writes the choice", async () => {
    detail = ((base) => (url, method, body) => {
      if (method === "POST") return json({ updated: true });
      return base(url, method, body);
    })(detail);
    await open();
    const board = document.querySelector<HTMLElement>('[aria-label="Board"]');
    expect(board).not.toBeNull();
    expect(board!.textContent).toBe("Not set");
    await act(async () => board!.click());
    await settle();
    // both pages of choices are joined
    const options = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map((option) => option.textContent)).toEqual(["Service desk", "Billing"]);
    const cardReadsBefore = calls.filter((call) => !call.url.includes("/detail")).length;
    await act(async () => {
      options[1]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      options[1]!.click();
    });
    await settle();
    const write = calls.find((call) => call.method === "POST")!;
    expect(write.url).toContain("/api/me/records/nimbus_desk/ticket/481516/detail");
    expect(JSON.parse(write.body!)).toEqual({ field: "board", value: "5" });
    expect(document.querySelector('[aria-label="Board"]')!.textContent).toBe("Billing");
    // the card is read again
    expect(calls.filter((call) => !call.url.includes("/detail")).length).toBeGreaterThan(cardReadsBefore);
  });

  it("keeps the value and says so when the write is refused", async () => {
    detail = ((base) => (url, method, body) => method === "POST" ? json({ state: "org_refused" }, 403) : base(url, method, body))(detail);
    await open();
    const board = document.querySelector<HTMLElement>('[aria-label="Board"]')!;
    await act(async () => board.click());
    await settle();
    await act(async () => document.body.querySelectorAll<HTMLElement>('[role="option"]')[0]!.click());
    await settle();
    expect(document.querySelector('[aria-label="Board"]')!.textContent).toBe("Not set");
    expect(card()!.querySelector('[role="alert"]')?.textContent).toBe("The change could not be saved.");
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("shows the original card, with no tab and no dropdown, when the server has no detail route", async () => {
    detail = () => json({ error: "no route" }, 404);
    await open();
    expect(card()!.textContent).toContain("481516");
    expect(tabs()).toHaveLength(0);
    expect(document.querySelector('[aria-label="Board"]')).toBeNull();
    expect(card()!.querySelector("[data-record-refresh]")).not.toBeNull();
  });

  // M-20261119-084: a section the console refused never takes the window's tabs and fields away
  it("keeps every tab and field when one section is refused, and says so in that tab only", async () => {
    detail = ((base) => (url, method, body) => url.searchParams.get("section") === "attachments"
      ? json({ state: "unavailable", code: "record_unknown" }, 404)
      : base(url, method, body))(detail);
    await open();
    await act(async () => tab("attachments").click());
    await settle();
    expect(windowTabs().map((one) => one.dataset.recordTab)).toEqual(["notes", "plan", "time", "configurations", "attachments", "data"]);
    expect(tab("attachments").getAttribute("aria-selected")).toBe("true");
    expect(card()!.querySelector('[data-record-tab-panel="attachments"]')!.textContent).toBe("The related records could not be loaded.");
    expect(document.querySelector('[aria-label="Board"]')).not.toBeNull();
    await act(async () => tab("time").click());
    await settle();
    expect(document.querySelectorAll("[data-record-entry]").length).toBeGreaterThan(0);
  });

  it("draws a note's Markdown, its images read as the person through the detail route, never from the product", async () => {
    const vendor = "https://desk.example.test/v4_6_release/api/inlineimages/acme";
    const shot = `${vendor}/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d`;
    const icon = `${vendor}/1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e`;
    const text = [
      `![\\[image\\]](${shot})`,
      "**Est-ce que ce courriel est légitime?** Merci \\(urgent\\)",
      "Ada Lindqvist | [418 555-0142](tel:4185550142)",
      `[![\\[image\\]](${icon})](https://social.example.test/acme)`,
    ].join("\n");
    detail = ((base) => (url, method, body) => {
      const section = url.searchParams.get("section");
      if (section === "notes") return json({ lines: [{ author: "Ada Lindqvist", kind: "discussion", date: "2026-11-19", text }] });
      if (section === "image") return json({ contentType: "image/png", base64: btoa("png bytes") });
      return base(url, method, body);
    })(detail);
    const created: Blob[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (blob: Blob) => { created.push(blob); return `blob:note-${created.length}`; }, revokeObjectURL: () => {} }));
    await open();
    await settle();
    const note = card()!.querySelector<HTMLElement>("[data-record-note] [data-record-markdown]")!;
    expect(note.querySelector("strong")?.textContent).toBe("Est-ce que ce courriel est légitime?");
    expect(note.textContent).toContain("Merci (urgent)");
    expect(note.textContent).not.toMatch(/!\[|\*\*|\\\(|inlineimages/);
    const shown = note.querySelector<HTMLImageElement>('[data-record-note-image="shown"]')!;
    expect(shown.getAttribute("src")).toMatch(/^blob:note-/);
    const linked = note.querySelector<HTMLElement>('[data-record-note-image="linked"]')!;
    expect(linked.getAttribute("title")).toBe("https://social.example.test/acme");
    const images = detailCalls("image").map((call) => new URL(call.url, "http://x").searchParams.get("field"));
    expect(images.sort()).toEqual([icon, shot].sort());
    expect(calls.every((call) => !call.url.startsWith("https://desk.example.test"))).toBe(true);
    expect(created.every((blob) => blob.type === "image/png")).toBe(true);
  });

  it("changes the title in place through the card's write path, Escape leaving it as it was", async () => {
    detail = ((base) => (url, method, body) => {
      if (method === "POST") return json({ updated: true });
      if (url.searchParams.get("section") === "counts") return json({ counts: { time: 3 }, fields: [...FIELDS, "summary"] });
      return base(url, method, body);
    })(detail);
    await open();
    const title = () => card()!.querySelector<HTMLElement>("[data-record-title]");
    const input = () => card()!.querySelector<HTMLTextAreaElement>("[data-record-title-input]");
    const before = title()!.textContent;
    await act(async () => title()!.click());
    await act(async () => { input()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(input()).toBeNull();
    expect(card()).not.toBeNull();
    expect(title()!.textContent).toBe(before);
    await act(async () => title()!.click());
    await act(async () => setValue(input()!, "  Printer replaced  "));
    await act(async () => { input()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await settle();
    expect(writes()).toEqual([{ field: "summary", value: "Printer replaced" }]);
    expect(title()!.textContent).toBe("Printer replaced");
  });

  it("offers no title field when the console does not list the title as editable", async () => {
    await open();
    expect(card()!.querySelector("[data-record-title]")).toBeNull();
  });

  it("opens the company in the same window with the way back named above the head", async () => {
    await open();
    expect(card()!.querySelector("[data-record-trail]")).toBeNull();
    await act(async () => card()!.querySelector<HTMLElement>("[data-record-company-card] [data-record-company-link]")!.click());
    await settle();
    const trail = card()!.querySelector<HTMLElement>("[data-record-trail]")!;
    expect([...trail.querySelectorAll("li")].map((item) => item.textContent)).toEqual(["Ticket #481516", "Acme Fabrication"]);
    expect(card()!.querySelector("[data-record-window]")!.getAttribute("data-record-window")).toBe("nimbus_desk/company");
    await act(async () => trail.querySelector<HTMLElement>("[data-record-trail-step]")!.click());
    await settle();
    expect(card()!.querySelector("[data-record-trail]")).toBeNull();
    expect(card()!.querySelector("[data-record-ticket-side]")).not.toBeNull();
  });

  it("opens the record on the web with plain words, never the product's name", async () => {
    await open();
    const action = card()!.querySelector<HTMLElement>("[data-record-open]")!;
    expect(action.textContent).toBe("Open on the web");
    expect(action.querySelector("svg")).toBeNull();
  });

  it("asks nothing of the detail route for a record with no window of its own (ticket, company, contact, board and invoice have one)", async () => {
    await open("sagax://record/nimbus_desk/agreement/412", "Managed services");
    expect(card()).not.toBeNull();
    expect(calls.some((call) => call.url.includes("/detail"))).toBe(false);
  });
});

describe("what opening a record costs (M-20261129-031, M-20261129-035)", () => {
  it("warms the counts, the first tab and the hours on the chip's hover, so the click asks for nothing more", async () => {
    await act(async () => root.render(createElement(ChatMarkdown, { text: `[#481516](${LINK})`, botId: "bot-1", draftId: "bot:bot-1:t-1", message: { threadId: "t-1", messageId: "m-1" } })));
    await fire(chip(), "pointerover");
    await advance(HOVER_INTENT_MS + 1);
    await settle();
    // the counts, then what the window opens with: its first tab (Notes) and the hours its fields column shows (Time)
    expect(detailReads()).toEqual(["counts", "notes1", "time1", "time2"]);
    await act(async () => { chip().click(); });
    await settle();
    expect(detailReads()).toEqual(["counts", "notes1", "time1", "time2"]);
    expect(tab("notes")).not.toBeNull();
    expect(windowTabs().map((one) => one.textContent)).toEqual(["Notes0", "Schedule", "Time & expenses3", "Configurations", "Attachments1", "Data"]);
  });

  it("opens a record it already read from what it has, and reads it again once its card says it moved", async () => {
    await open();
    const first = detailReads();
    await closeWindow();
    await act(async () => { chip().click(); });
    await settle();
    // the same record, its card saying the same thing: shown at once, nothing asked
    expect(detailReads()).toEqual(first);
    expect(tab("notes")).not.toBeNull();
    await closeWindow();
    // past the card's time to live the card is read again, and it says a later hour: the window reads again
    await advance(RECORD_CARD_TTL_MS + 1000);
    await act(async () => { chip().click(); });
    await settle();
    expect(detailReads().length).toBeGreaterThan(first.length);
  });

  /** The ticket's card says the same change stamp all along (a new note or time entry does not move it), and is on
   * hand before the chip is touched, so every read of the detail route is kept under that stamp. `hold` keeps the
   * detail route from answering until released: what the window shows meanwhile is what it kept. */
  async function steadyCard() {
    const stamped = Date.now();
    const base = vi.mocked(fetch).getMockImplementation()!;
    let gate: Promise<void> | undefined;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (!new URL(String(input), "http://console.test").pathname.endsWith("/detail")) return json(answer(ticketCard(stamped, "en")));
      await gate;
      return base(input, init);
    });
    await act(async () => { await readRecordCard({ product: "nimbus_desk", kind: "ticket", id: "481516" }); });
    expect(peekRecordCard({ product: "nimbus_desk", kind: "ticket", id: "481516" }).answer).toHaveProperty("card.dates.updated");
    return {
      hold: () => {
        let release = () => {};
        gate = new Promise<void>((resolve) => { release = resolve; });
        return () => { gate = undefined; release(); };
      },
    };
  }

  it("shows the counts and the first tabs kept under an unchanged stamp at once, and reads them again once behind them past the time to live", async () => {
    const { hold } = await steadyCard();
    await open();
    const opened = detailReads().length;
    await closeWindow();
    // younger than the card's time to live, the stamp unchanged: shown from what is kept, nothing asked
    await advance(RECORD_CARD_TTL_MS - 5000);
    await act(async () => { chip().click(); });
    await settle();
    expect(detailReads()).toHaveLength(opened);
    await closeWindow();
    // older, the stamp still unchanged: the window shows what it kept at once, with no loading line, while it reads again
    await advance(10_000);
    const release = hold();
    await act(async () => { chip().click(); });
    await settle();
    expect(windowTabs().map((one) => one.textContent)).toEqual(["Notes0", "Schedule", "Time & expenses3", "Configurations", "Attachments1", "Data"]);
    expect(card()!.querySelector('[role="tabpanel"][aria-busy="true"]')).toBeNull();
    expect(card()!.textContent).not.toContain("Loading the record");
    release();
    await settle();
    // the counts and each first tab read once, then current for another time to live
    expect(detailReads().slice(opened).sort()).toEqual(["counts", "notes1", "time1", "time2"]);
    await closeWindow();
    await act(async () => { chip().click(); });
    await settle();
    expect(detailReads()).toHaveLength(opened + 4);
  });

  it("keeps which counts are floors (199+) with the counts: shown so on a re-open, then as the read behind the screen answers (M-20261129-031)", async () => {
    let floors = ["time", "attachments", "schedule"];
    detail = ((base) => (url, method, body) => url.searchParams.get("section") === "counts"
      ? json({ counts: { time: 199, attachments: floors.includes("attachments") ? 199 : 2, schedule: floors.includes("schedule") ? 199 : 4, configurations: 6 }, floors, fields: FIELDS })
      : base(url, method, body))(detail);
    const { hold } = await steadyCard();
    await open();
    // the plan's count comes from the counts until its rows are read: a floor there too
    const floored = ["Notes0", "Schedule199+", "Time & expenses199+", "Configurations6", "Attachments199+", "Data"];
    expect(windowTabs().map((one) => one.textContent)).toEqual(floored);
    const opened = detailReads().length;
    await closeWindow();
    // a re-open inside the time to live: the kept answer, its floors with it, and nothing asked
    await act(async () => { chip().click(); });
    await settle();
    expect(detailReads()).toHaveLength(opened);
    expect(windowTabs().map((one) => one.textContent)).toEqual(floored);
    await closeWindow();
    // past the time to live the kept answer still shows its floors while it is read again behind it
    await advance(RECORD_CARD_TTL_MS + 1000);
    floors = ["time"];
    const release = hold();
    await act(async () => { chip().click(); });
    await settle();
    expect(windowTabs().map((one) => one.textContent)).toEqual(floored);
    release();
    await settle();
    // the new answer's floors replace the kept ones: Time still a floor, the plan and Attachments exact counts now
    expect(detailReads().slice(opened)).toContain("counts");
    expect(windowTabs().map((one) => one.textContent)).toEqual(["Notes0", "Schedule4", "Time & expenses199+", "Configurations6", "Attachments2", "Data"]);
  });

  it("reads again on the chip's hover what is kept under an unchanged stamp only once it is older than the time to live", async () => {
    await steadyCard();
    await act(async () => root.render(createElement(ChatMarkdown, { text: `[#481516](${LINK})`, botId: "bot-1", draftId: "bot:bot-1:t-1", message: { threadId: "t-1", messageId: "m-1" } })));
    const hover = async () => {
      await fire(chip(), "pointerout");
      await fire(chip(), "pointerover");
      await advance(HOVER_INTENT_MS + 1);
      await settle();
    };
    await hover();
    expect(detailReads()).toEqual(["counts", "notes1", "time1", "time2"]);
    // younger: nothing asked
    await advance(RECORD_CARD_TTL_MS - 5000);
    await hover();
    expect(detailReads()).toHaveLength(4);
    // older: each one read again, once
    await advance(10_000);
    await hover();
    expect(detailReads().slice(4).sort()).toEqual(["counts", "notes1", "time1", "time2"]);
  });

  it("opens a record the bot already read with its own tool with no read of the detail route at all (M-20261129-035)", async () => {
    const record = { product: "nimbus_desk", kind: "ticket", id: "481516" };
    const scope = { record, lang: "en" };
    seedRecordCounts(scope, { counts: { notes: 0, time: 3, attachments: 1 }, floors: new Set(), fields: ["status", "priority"], title: true, actions: null });
    seedDetailSection({ ...scope, space: "console" }, "notes", pageOf("notes", { lines: [], next: null }));
    seedDetailSection({ ...scope, space: "console" }, "expenses", pageOf("expenses", { lines: [], next: null }));
    seedDetailSection({ ...scope, space: "console" }, "time", pageOf("time", {
      lines: [
        { date: "Nov 18", member: "Support", hours: "1 h", note: "First page" },
        { date: "Nov 17", member: "Support", hours: "1 h", note: "Also first" },
        { date: "Nov 16", member: "Support", hours: "1 h", note: "Second page" },
      ],
      next: null, totalHours: "3 h",
    }));
    await open();
    expect(detailReads()).toEqual([]);
    expect(windowTabs().map((one) => one.textContent)).toEqual(["Notes0", "Schedule", "Time & expenses3", "Configurations", "Attachments1", "Data"]);
    // the tab its count came from shows the rows the bot's own read carried
    await act(async () => tab("time").click());
    await settle();
    expect(detailReads()).toEqual([]);
    expect(document.querySelectorAll("[data-record-entry]")).toHaveLength(3);
  });
});

describe("ticket tasks through the record window", () => {
  it("counts tasks, reads them on demand, and adds, checks, reopens and edits them", async () => {
    const tasks = [{ id: "56", summary: "Check the cable", notes: "Use the spare", done: false }];
    let refuse = false;
    detail = ((base) => (url, method, body) => {
      if (method === "POST") {
        if (refuse) return json({ state: "org_refused" }, 403);
        const write = JSON.parse(body!);
        if (write.action === "task.add") tasks.push({ id: "57", done: false, ...write.set });
        else Object.assign(tasks.find((task) => task.id === write.id)!, write.set);
        return json({ updated: true });
      }
      switch (url.searchParams.get("section")) {
        case "counts": return json({ counts: { tasks: tasks.length }, actions: ["task.add", "task.update"] });
        case "tasks": return json({ lines: tasks, next: null });
        default: return base(url, method, body);
      }
    })(detail);
    await open();
    expect(tab("tasks").textContent).toBe("Tasks1");
    expect(detailCalls("tasks")).toHaveLength(0);
    await act(async () => tab("tasks").click());
    await settle();

    const panel = () => card()!.querySelector<HTMLElement>('[data-record-tab-panel="tasks"]')!;
    const checkbox = () => panel().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const button = (label: string) => [...panel().querySelectorAll("button")].find((one) => one.textContent === label)!;
    const click = async (element: HTMLElement) => { await act(async () => element.click()); await settle(); };
    expect(panel().textContent).toContain("Use the spare");
    expect(checkbox().checked).toBe(false);
    await click(checkbox());
    expect(checkbox().checked).toBe(true);
    await click(checkbox());
    expect(checkbox().checked).toBe(false);

    const edit = panel().querySelector<HTMLButtonElement>("[data-record-edit]")!;
    await click(edit);
    await act(async () => setValue(panel().querySelector("textarea")!, ""));
    await click(button("Save"));
    expect(panel().textContent).not.toContain("Use the spare");

    await click(button("Add task"));
    await act(async () => {
      setValue(panel().querySelector<HTMLInputElement>('form input[type="text"]')!, "Check the switch");
      setValue(panel().querySelector("textarea")!, "Try the spare port");
    });
    await click(button("Add task"));
    expect(panel().textContent).toContain("Try the spare port");
    expect(tab("tasks").textContent).toBe("Tasks2");
    expect(detailCalls("tasks").some((call) => call.url.includes("fresh=1"))).toBe(true);

    refuse = true;
    await click(checkbox());
    expect(checkbox().checked).toBe(false);
    expect(panel().querySelector('[role="alert"]')?.textContent).toBeTruthy();
    expect(writes()).toEqual([
      { action: "task.update", id: "56", set: { done: true } },
      { action: "task.update", id: "56", set: { done: false } },
      { action: "task.update", id: "56", set: { notes: "" } },
      { action: "task.add", set: { summary: "Check the switch", notes: "Try the spare port" } },
      { action: "task.update", id: "56", set: { done: true } },
    ]);
  });

  it("shows an empty task list when the connector offers Add task", async () => {
    detail = ((base) => (url, method, body) => url.searchParams.get("section") === "counts"
      ? json({ counts: { tasks: 0 }, actions: ["task.add"] })
      : base(url, method, body))(detail);
    await open();
    expect(tab("tasks").textContent).toBe("Tasks0");
    await act(async () => tab("tasks").click());
    await settle();
    expect(card()!.querySelector('[data-record-tab-panel="tasks"]')?.textContent).toContain("Add task");
  });
});
