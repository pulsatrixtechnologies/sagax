// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { catalogSections, catalogTemplates, type BotCatalogEntry } from "@/lib/bot-catalog";
import { loadLocale, setLocale } from "@/lib/i18n";
import { PageLookProvider } from "../content-page";
import { BotCatalogProfileView } from "./BotCatalogProfileView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Props = Parameters<typeof BotCatalogProfileView>[0];
const entry: BotCatalogEntry = {
  id: "nimbus", name: "Nimbus", title: "Request sorter", description: "Sorts requests",
  look: { color: "blue" }, owner: { principalId: "ada", name: "Ada" }, source: "mine",
  archived: false, primary: false, catalog: { published: true, featured: true, category: "operations" },
};

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

const filter = { category: "all", query: "", showArchived: false };

function mount(overrides: Partial<Props> = {}) {
  const props = {
    ...filter,
    organization: true, categories: ["all", "operations"], hasArchived: true,
    onCategory: vi.fn(), onQuery: vi.fn(), onExpand: vi.fn(), onShowArchived: vi.fn(),
    onProfileTool: vi.fn(), onTemplateApp: vi.fn(), templateApps: ["Calendar"],
    sections: catalogSections({ organization: true, entries: [entry] }, catalogTemplates([]), filter),
    expanded: null, onOpen: vi.fn(), creatorAvatar: () => undefined,
    renderAction: () => createElement("button", { "data-test-primary": "" }, "Use"),
    cardMenu: () => ({ name: entry.name, items: () => createElement("button", { role: "menuitem" }, "Open") }),
    xai: { loading: false, error: "", onRefresh: vi.fn(), onOpenSource: vi.fn() },
    ...overrides,
  } satisfies Props;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(createElement(PageLookProvider, { value: "profile" }, createElement(BotCatalogProfileView, props))));
  return props;
}

function click(selector: string) {
  const target = host?.querySelector<HTMLElement>(selector);
  expect(target, selector).toBeTruthy();
  act(() => target!.click());
}

function change(selector: string, value: string) {
  const target = host!.querySelector<HTMLSelectElement>(selector)!;
  act(() => {
    target.value = value;
    target.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("Browse Bots in My profile", () => {
  it("offers four import paths, with backup and zip combined in the file path", () => {
    const props = mount();
    expect(host?.querySelectorAll("[data-catalog-import-choice]")).toHaveLength(4);
    for (const choice of ["file", "scout", "github", "link"]) {
      click("[data-catalog-import] > summary");
      click(`[data-catalog-import-choice="${choice}"]`);
      expect(host?.querySelector("[data-catalog-import][open]")).toBeNull();
      expect(props.onProfileTool).toHaveBeenLastCalledWith(choice);
    }
  });

  it("keeps search, section shortcuts, category, Uses, archived, sharing and marketplace actions in the toolbar", () => {
    const props = mount();
    expect(host?.querySelector("[data-catalog-search]")?.getAttribute("type")).toBe("search");
    expect([...host!.querySelectorAll("[data-page-segment] button")].map((button) => button.textContent)).toEqual(["All", "Mine", "Organization", "Templates"]);
    click('[data-page-segment] button[title="Mine"]');
    expect(props.onExpand).toHaveBeenLastCalledWith("mine");
    for (const scope of ["featured", "shared", "xai"]) {
      click(`[data-catalog-scope="${scope}"]`);
      expect(props.onExpand).toHaveBeenLastCalledWith(scope);
    }
    change("[data-catalog-category]", "operations");
    expect(props.onCategory).toHaveBeenLastCalledWith("operations");
    change("[data-catalog-app-filter]", "Calendar");
    expect(props.onTemplateApp).toHaveBeenLastCalledWith("Calendar");
    click('[data-catalog-show-archived] [role="switch"]');
    expect(props.onShowArchived).toHaveBeenLastCalledWith(true);
    click('[data-catalog-template-tool="share"]');
    expect(props.onProfileTool).toHaveBeenLastCalledWith("share");
    click("[data-catalog-xai-refresh]");
    expect(props.xai.onRefresh).toHaveBeenCalledOnce();
    click("[data-catalog-xai-source]");
    expect(props.xai.onOpenSource).toHaveBeenCalledOnce();
  });

  it("keeps View all, card actions, the card menu, and the read-only detail entry", () => {
    const props = mount();
    click('[data-catalog-view-all="templates"]');
    expect(props.onExpand).toHaveBeenLastCalledWith("templates");
    expect(host?.querySelector('[data-catalog-card="bot:nimbus"] [data-test-primary]')).toBeTruthy();
    click('[data-catalog-card="bot:nimbus"] button[aria-label="Show Nimbus"]');
    expect(props.onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ entry }));
    click('[data-catalog-card="bot:nimbus"] [data-catalog-card-more]');
    expect(document.querySelector("[data-anchored-menu] [role=menuitem]")?.textContent).toBe("Open");
    const card = host?.querySelector('[data-catalog-card="bot:nimbus"]');
    const title = card?.querySelector("[data-catalog-title]");
    expect(title?.textContent).toBe("Request sorter");
    expect(title?.className).toContain("text-ink-secondary");
    expect(card?.querySelector("[data-catalog-by]")?.textContent).toBe("by Ada");
    expect(card?.textContent).not.toContain("Sorts requests");
    expect(host?.querySelector("[data-catalog-open-profile]")).toBeNull();
  });

  it("hides unavailable choices and distinguishes empty, search, loading, and failed results", () => {
    const options = { organization: false, onProfileTool: undefined, hasArchived: false, templateApps: [], sections: [] };
    mount(options);
    expect(host?.querySelector("[data-catalog-import], [data-catalog-scope=featured], [data-catalog-scope=shared], [data-catalog-show-archived], [data-catalog-app-filter]")).toBeNull();
    expect(host?.textContent).toContain("Nothing here yet.");
    act(() => root?.unmount());
    host?.remove();

    mount({ ...options, query: "missing" });
    expect(host?.textContent).toContain("No bot matches this search.");
    act(() => root?.unmount());
    host?.remove();

    mount({ ...options, loading: true });
    expect(host?.querySelector("[data-catalog-loading]")).toBeTruthy();
    expect(host?.textContent).not.toContain("Nothing here yet.");
    act(() => root?.unmount());
    host?.remove();

    mount({ ...options, loadFailed: true, notice: createElement("p", { role: "alert" }, "The catalog could not be loaded.") });
    expect(host?.querySelector("[role=alert]")?.textContent).toContain("The catalog could not be loaded.");
    expect(host?.textContent).not.toContain("Nothing here yet.");
  });
});

it("shows the French title and description together on built-in profile cards", async () => {
  await loadLocale("fr");
  try {
    mount({ expanded: "templates" });
    const card = host?.querySelector('[data-catalog-card="role:research"]');
    expect(card?.textContent).toContain("Recherche");
    expect(card?.textContent).toContain("cite ses sources");
  } finally { setLocale("en"); }
});
