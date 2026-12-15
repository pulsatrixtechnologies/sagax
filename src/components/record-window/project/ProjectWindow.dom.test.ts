// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { resetRecordDetail } from "@/components/useRecordDetail";
import { setLocale } from "@/lib/i18n";
import { resetPersonProducts, seedPersonProducts } from "@/lib/person-products";
import { resetRecordCards } from "@/lib/record-cards";
import { projectConsole, respondToProject } from "@/lib/record-project-fixtures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const NOW = Date.parse("2026-12-04T15:00:00Z");
const fixture = projectConsole("en", NOW);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let root: Root;
let host: HTMLDivElement;
let calls: Array<{ path: string; method: string }>;
let sectionAnswer: (section: string) => Response | Promise<Response> | undefined;
const projectWindow = () => document.querySelector<HTMLElement>("[data-record-project]")!;
const text = () => projectWindow()?.textContent ?? "";
const settle = async () => {
  for (let i = 0; i < 5; i++) await act(async () => { await vi.advanceTimersByTimeAsync(40); });
};

async function open(message: string) {
  await act(async () => root.render(createElement(ChatMarkdown, { text: message, botId: "bot-1", draftId: "bot:bot-1:t-1", message: { threadId: "t-1", messageId: "m-1" } })));
  await act(async () => { host.querySelector<HTMLButtonElement>("[data-record-link]")!.click(); });
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(NOW);
  setLocale("en");
  resetRecordCards();
  resetRecordDetail();
  resetPersonProducts();
  seedPersonProducts(fixture.products);
  calls = [];
  sectionAnswer = () => undefined;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://example.test");
    calls.push({ path: url.pathname, method: init?.method ?? "GET" });
    if (url.pathname.includes("/products")) return json({ products: fixture.rawProducts });
    const section = url.searchParams.get("section");
    if (section) {
      const response = sectionAnswer(section);
      if (response) return response;
    }
    const response = respondToProject(url, fixture);
    return response ? json(response) : json({}, 404);
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Project record window", () => {
  it("opens at its top: its scroller is the window's one scroller, so its rows never snap", async () => {
    // .record-scroll makes each row snap to its start (.record-scroll [data-fit-row]);
    // without the window's own scroller's attribute the view opened 72 px down and
    // hid "Project details" and "Phases" (src/styles.css, #5053).
    const styles = readFileSync(`${process.cwd()}/src/styles.css`, "utf8");
    const bodyOf = (selector: string) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const found = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(styles);
      expect(found, selector).not.toBeNull();
      return found![1];
    };
    expect(bodyOf(".record-scroll")).toContain("scroll-snap-type: y proximity");
    expect(bodyOf(".record-scroll [data-fit-row]")).toContain("scroll-snap-align: start");
    expect(bodyOf(".record-scroll[data-record-scroll]")).toContain("scroll-snap-type: none");
    await open(fixture.projectChat);
    const scroller = projectWindow();
    expect(scroller.classList.contains("record-scroll")).toBe(true);
    expect(scroller.hasAttribute("data-record-scroll"), "the project view is the window's one scroller").toBe(true);
    expect(scroller.matches(".record-scroll[data-record-scroll]"), "the stylesheet frees it from the rows' snap").toBe(true);
    expect(scroller.matches(".record-scroll:not([data-record-scroll])")).toBe(false);
    expect(scroller.querySelector("[data-fit-row]"), "the rows it would snap to").not.toBeNull();
    expect(scroller.scrollTop).toBe(0);
  });

  it("renders source figures, schedule and tasks and opens a ticket in the same window", async () => {
    await open(fixture.projectChat);
    expect(text()).toContain("$1,250.24");
    expect(text()).toContain("Boreal Workshop Cooperative");
    expect(text()).toContain("Noor Hale");
    expect(text()).toContain("418 555-0199");
    expect(text()).toContain("North workshop annex");
    expect(text()).toContain("Cable tray");
    expect(projectWindow().querySelector("[data-record-person=owner] [data-record-ref-link]")?.textContent).toBe("Ada River");
    expect(text()).toContain("Migration review");
    expect(text()).toContain("Verify the inventory");
    expect(text()).toContain("To do");
    expect(projectWindow().querySelector("[role=progressbar]")?.getAttribute("aria-valuenow")).toBe("52");
    const title = document.querySelector(`[data-record-window] p[title="${fixture.cards.project.title}"]`);
    expect(title?.classList.contains("truncate")).toBe(false);
    expect(title?.textContent).toBe(fixture.cards.project.title);
    expect(projectWindow().querySelectorAll("[data-record-facts] .truncate")).toHaveLength(0);
    expect(document.querySelector("[data-record-open]")).toBeTruthy();
    expect(document.querySelector("[data-record-copy]")).toBeTruthy();
    const phase = projectWindow().querySelector<HTMLDetailsElement>("details")!;
    expect(phase.open).toBe(true);
    const ticket = phase.querySelector<HTMLButtonElement>("[data-record-ref-link]")!;
    await act(async () => ticket.click());
    await settle();
    expect(document.querySelectorAll("[data-record-window]")).toHaveLength(1);
    expect(document.querySelector("[data-record-window]")?.getAttribute("data-record-window")).toContain("/project_ticket");
    expect(calls.filter(({ method }) => method !== "GET")).toEqual([]);
  });

  it("keeps a chip the head cannot hold with the project facts", async () => {
    const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get() { return (this as HTMLElement).className.includes("@container") ? 374 : 0; },
    });
    try {
      await open(fixture.projectChat);
      const facts = projectWindow().querySelector("[data-record-facts]")?.textContent ?? "";
      expect(facts).toContain("Regional access");
      expect(facts).not.toContain("On site");
    } finally {
      if (before) Object.defineProperty(HTMLElement.prototype, "clientWidth", before);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
    }
  });

  it("opens the project from a schedule entry breadcrumb", async () => {
    await open(fixture.scheduleChat);
    const crumb = [...document.querySelectorAll<HTMLButtonElement>("[data-record-window] nav button")]
      .find((button) => button.textContent === fixture.cards.project.title);
    expect(crumb?.title).toBe(fixture.cards.project.title);
    await act(async () => crumb!.click());
    await settle();
    expect(text()).toContain("Preparation and inventory");
  });

  it("keeps the card while the project summary is still loading", async () => {
    const view = Promise.withResolvers<Response>();
    sectionAnswer = (section) => section === "view" ? view.promise : undefined;
    await open(fixture.projectChat);
    expect(projectWindow()).toBeNull();
    expect(document.querySelector("[data-record-window]")?.textContent).toContain(fixture.cards.project.company.name);
    await act(async () => { view.resolve(json(fixture.sections.view)); });
    await settle();
    expect(text()).toContain("$1,250.24");
  });

  it("opens the project view when the summary fails for a real error", async () => {
    sectionAnswer = (section) => section === "view" ? json({}, 502) : undefined;
    await open(fixture.projectChat);
    expect(projectWindow().querySelector("[role=status]")?.textContent).toMatch(/load|read/i);
  });

  it("keeps the project card when the connector has no detail handler", async () => {
    sectionAnswer = () => json({ code: "kind_unknown" }, 404);
    await open(fixture.projectChat);
    expect(projectWindow()).toBeNull();
    expect(document.querySelector("[data-record-window]")?.textContent).toContain(fixture.cards.project.title);
    expect(calls.filter(({ path }) => path.endsWith("/detail"))).toHaveLength(1);
  });

  it("keeps loading, error, empty and capped section states distinct", async () => {
    const tickets = Promise.withResolvers<Response>();
    sectionAnswer = (section) => {
      if (section === "tickets") return tickets.promise;
      if (section === "phases") return json({ ...fixture.sections.phases, total: 131 });
      if (section === "schedule") return json({ lines: [], total: 0 });
      return undefined;
    };
    await open(fixture.projectChat);
    expect(text()).toContain("Loading");
    expect(text()).toContain("128 more");
    expect(projectWindow().querySelector("[data-project-upcoming] [role=status]")?.textContent).toMatch(/nothing|no /i);
    await act(async () => tickets.resolve(json({}, 502)));
    await settle();
    expect(projectWindow().querySelector("[data-project-plan] [role=status]")?.textContent).toMatch(/load|read/i);
    expect(text()).toContain("Preparation and inventory");
  });
});
