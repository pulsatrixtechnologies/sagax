// One phone margin for the full pages (Routines, Memory, Approvals): the reference's 16px gutter, measured on its
// full pages, set once in the shared header and the shared frame, never per page.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CalendarClock } from "lucide-react";
import { describe, expect, it } from "vitest";

import { CIRCLE_BUTTON } from "@/lib/circle-button";
import {
  PAGE_ACTION_BUTTON, PAGE_EMPTY, PAGE_FIELD_LABEL, PAGE_MENU_IN_PAGE, PAGE_PRIMARY_BUTTON, PAGE_PRIMARY_SMALL_BUTTON, PAGE_SELECT, PageBody,
  PageEmpty, PageHeader, PageLookProvider, PageMenu, PageMenuField, PageMenuItem, PageMenuSwitch, PageSearch, PageSection, PageSegment,
  ROW_MENU_BUTTON, RowMenu, usePageActionButton,
} from "./content-page";

it("pairs the Projects primary action with the navy header inks, including hover", () => {
  const css = readFileSync(join(__dirname, "../styles.css"), "utf8");
  expect(css).toContain('[data-skin="pulsatrix-light"][data-interface-layout="grok"] [data-projects-new].ui-button-primary:enabled:hover');
  const header = css.slice(css.indexOf('[data-skin="pulsatrix-light"] .content-topbar:where(')).split("\n}")[0]!;
  expect(header).toMatch(/& \[data-projects-new\]\.ui-button-primary\s*\{[^}]*background: var\(--color-sidebar-ink\);[^}]*color: var\(--color-sidebar\);/);
});

describe("the content frame's phone margin", () => {
  const source = readFileSync(join(__dirname, "content-page.tsx"), "utf8");

  it("the shared header takes 16px at 390 for every page, the title row under the drawer button", () => {
    expect(source).toContain('"relative pl-6 max-sm:px-4 max-sm:pb-3 max-sm:pt-12"');
    expect(source).not.toContain("max-sm:pl-12");
    expect(source).toContain("max-sm:absolute max-sm:right-4 max-sm:top-2");
  });

  it("the full page body takes the same 16px", () => {
    expect(source).toContain("px-6 py-6 max-sm:px-4");
  });

  it("no page asks for its own phone gutter any more", () => {
    const routines = readFileSync(join(__dirname, "RoutineCalendarPage.tsx-parts/RoutinesPageView.tsx"), "utf8");
    expect(routines).not.toMatch(/^\s+aligned\s*$/m);
  });
});

// My profile's shared blocks (#6131, the approved mock-up version 12, D-20261202-016): inside ProfileFrame the blocks
// wear the mock-up's look (M-20261201-013: one filled primary, the segment on a soft track, a search of at most
// 260px, the round "⋯"); everywhere else they draw exactly what they drew before, so no Tools page changes until the
// switch turns on.
describe("the shared blocks inside My profile's frame", () => {
  const profile = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(PageLookProvider, { value: "profile" }, node));
  const tools = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node);
  const header = (extra: Record<string, unknown> = {}) => createElement(PageHeader, {
    name: "demo", icon: CalendarClock, title: "Routines", subtitle: "Your bots' scheduled work", count: "4 routines",
    actions: createElement("button", { type: "button", className: PAGE_PRIMARY_BUTTON }, "New routine"),
    primary: createElement("span", { "data-demo-toolbar": "" }), ...extra,
  });

  it("puts actions below the title when the profile column cannot fit both", () => {
    const narrow = profile(header());
    expect(narrow).toContain("@max-[320px]/profile:flex-col");
    // its menu then opens from the page's left edge, inside the window
    expect(narrow).toContain("@max-[320px]/profile:[&amp;_details]:static");
  });

  it("the title row: a 24px title (22px under 560px of column), its grey subtitle, the one action, then one toolbar", () => {
    const html = profile(header());
    expect(html).toContain('data-page-look="profile"');
    expect(html).toContain('data-demo-header=""');
    expect(html).toMatch(/<h1 class="[^"]*text-\[24px\] font-medium[^"]*@max-\[560px\]\/profile:text-\[22px\][^"]*">Routines<\/h1>/);
    expect(html).toMatch(/data-page-subtitle="" class="[^"]*text-\[14px\][^"]*text-ink-secondary[^"]*">Your bots&#x27; scheduled work/);
    expect(html).toMatch(/data-demo-actions="" data-page-actions=""/);
    expect(html).toMatch(/data-demo-primary="" data-page-toolbar="" class="mb-3 mt-\[18px\] flex[^"]*gap-2/);
    // no icon, no count, no band: the frame's top bar already shows the person (M-20261201-012)
    expect(html).not.toContain("lucide-calendar-clock");
    expect(html).not.toContain("4 routines");
    expect(html).not.toContain("content-topbar");
    expect(html).not.toContain("border-b");
  });

  it("the one primary action is the app's filled pill at the mock-up's size; a Tools page keeps its outlined one", () => {
    const filled = PAGE_PRIMARY_BUTTON.split(" ");
    expect(filled).toEqual(expect.arrayContaining(["ui-button", "ui-button-primary", "h-[34px]", "px-3.5", "text-[14px]", "font-medium"]));
    expect(PAGE_PRIMARY_SMALL_BUTTON.split(" ")).toEqual(expect.arrayContaining(["ui-button-primary", "h-7", "text-[13px]"]));
    expect(PAGE_ACTION_BUTTON).toContain("border border-hairline/50 bg-panel");
    const Probe = () => createElement("span", { "data-class": usePageActionButton() });
    const escaped = (value: string) => value.replaceAll("&", "&amp;");
    expect(profile(createElement(Probe))).toContain(`data-class="${escaped(PAGE_PRIMARY_BUTTON)}"`);
    expect(tools(createElement(Probe))).toContain(`data-class="${escaped(PAGE_ACTION_BUTTON)}"`);
  });

  it("the segment sits on a soft track, the chosen one on the page's ground; its count and badge stay", () => {
    const segment = createElement(PageSegment<"list" | "logs">, { label: "View", value: "list", onChange: () => {}, options: [
      { value: "list", label: "List", icon: CalendarClock, count: 5 }, { value: "logs", label: "Run logs", badge: 1, badgeLabel: "1 failed run" },
    ] });
    const html = profile(segment);
    expect(html).toMatch(/data-page-segment="" class="[^"]*rounded-full[^"]*bg-ink\/\[0\.06\][^"]*p-\[3px\]/);
    expect(html).toMatch(/aria-pressed="true"[^>]*class="[^"]*px-3\.5 py-1\.5 text-\[14px\][^"]*bg-app text-ink ring-1 ring-ink\/\[0\.08\]/);
    expect(html).toMatch(/aria-pressed="false"[^>]*class="[^"]*text-ink-secondary/);
    expect(html).toContain('data-page-tab-count=""');
    expect(html).toMatch(/data-page-tab-badge="" title="1 failed run"/);
    expect(html).not.toContain("lucide-calendar-clock");
    // a Tools page: the bordered segment of today
    expect(tools(segment)).toContain("flex shrink-0 items-center rounded-lg border border-hairline/50 bg-panel p-0.5");
  });

  it("keeps search and its 36px menu on the same row when the column narrows", () => {
    expect(profile(header())).toContain("[data-page-search]:has(+[data-page-menu])]:mr-[44px]");
  });

  it("the search: 36px, at most 260px at the toolbar's right end, the whole row under 560px", () => {
    const search = createElement(PageSearch, { value: "", onChange: () => {}, placeholder: "Search", label: "Search" });
    const html = profile(search);
    expect(html).toMatch(/data-page-search="" class="ml-auto flex h-9 min-w-\[130px\] max-w-\[260px\] flex-1[^"]*@max-\[560px\]\/profile:max-w-none"/);
    expect(html).toContain("text-[14px] placeholder:text-ink-secondary");
    expect(tools(search)).toContain("h-9 max-w-[260px] flex-1");
  });

  it("the \"⋯\": the round control with its menu kept inside the column; a Tools page keeps its ☰", () => {
    const menu = createElement(PageMenu, { name: "demo", label: "More", children: createElement(PageMenuItem, { icon: CalendarClock, onClick: () => {}, children: "Webhooks" }) });
    const html = profile(menu);
    expect(html).toMatch(/data-demo-menu="" data-page-menu="" class="group relative ml-auto"/);
    expect(html).toContain(CIRCLE_BUTTON);
    expect(html).toContain("lucide-ellipsis");
    expect(html).toContain("max-w-[min(400px,100cqw,calc(var(--dialog-width)-32px))]");
    expect(PAGE_MENU_IN_PAGE).toContain("max-w-[min(400px,calc(100vw-32px))]");
    const old = tools(menu);
    expect(old).toContain("lucide-menu");
    expect(old).not.toContain(CIRCLE_BUTTON);
  });

  it("the menu's fields and switch rows draw from the page's label, select and Switch", () => {
    const html = profile(createElement(PageMenu, { name: "demo", label: "More", children: [
      createElement(PageMenuField, { key: "field", label: "Status", children: createElement("select", { className: PAGE_SELECT }) }),
      createElement(PageMenuSwitch, { key: "switch", icon: CalendarClock, checked: true, onChange: () => {}, children: "Keep this computer awake" }),
    ] }));
    expect(html).toContain(`class="${PAGE_FIELD_LABEL}">Status`);
    expect(html).toMatch(/aria-label="Keep this computer awake" type="button" role="switch" aria-checked="true"/);
  });

  it("sections, the body and the empty state: the mock-up's 15px grey label, no second scroller, the dashed card", () => {
    const section = createElement(PageSection, { title: "Today", count: 2, children: createElement("p", null, "rows") });
    expect(profile(section)).toMatch(/<h2 class="mx-1 [^"]*text-\[15px\] font-normal[^"]*text-ink-secondary">Today/);
    expect(tools(section)).toMatch(/<h2 class="flex items-baseline gap-2 text-\[16px\] font-semibold text-ink">Today/);
    const body = profile(createElement(PageBody, { children: createElement("p", null, "content") }));
    expect(body).toContain('data-page-body="" class="flex min-w-0 flex-col gap-3"');
    expect(body).not.toContain("overflow-y-auto");
    const empty = createElement(PageEmpty, { title: "No schedules yet.", children: "A routine asks a bot to do something later." });
    expect(profile(empty)).toMatch(/data-page-empty="" class="[^"]*rounded-\[18px\] border border-dashed[^"]*p-\[22px\]/);
    expect(profile(empty)).toMatch(/data-page-empty-title="" class="block font-medium text-ink">No schedules yet\./);
    expect(tools(empty)).toContain(PAGE_EMPTY);
  });

  it("a row's \"⋯\" (moved here from the computer rows): today's square glyph on a Tools page, the round control in My profile", () => {
    const row = createElement(RowMenu, { kind: "demo", menu: { name: "Morning brief", items: () => null } });
    const html = tools(row);
    expect(html).toMatch(/data-demo-more="" aria-haspopup="menu" aria-expanded="false" aria-label="More for Morning brief" class="flex size-7/);
    expect(html).toContain(ROW_MENU_BUTTON);
    expect(profile(row)).toContain(CIRCLE_BUTTON);
    const computers = readFileSync(join(__dirname, "remote-session/ComputerTableRow.tsx"), "utf8");
    expect(computers).toContain('import { RowMenu, type RowMenuSpec } from "@/components/content-page"');
    expect(computers).not.toMatch(/export function RowMenu/);
  });
});
