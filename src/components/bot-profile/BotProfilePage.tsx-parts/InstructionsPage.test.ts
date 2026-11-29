// @vitest-environment happy-dom
// Instructions pills page [D-20261128-026]: Soul / Rules / Docs / Skills / Memory
// replace the Finder-style Bot folder tree on Knowledge.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConfirmProvider } from "@/components/ConfirmProvider";
import { SettingsSurfaceProvider } from "@/components/SettingsPrimitives";
import { setLocale } from "@/lib/i18n";
import type { WorkspaceEntry, WorkspaceListing } from "@/lib/workspace-files";
import type { Bot } from "@/state/store";

const fixture = vi.hoisted(() => ({
  fetchWorkspace: vi.fn(),
  fetchRules: vi.fn(),
  dispatch: vi.fn(),
  patch: vi.fn(),
  config: { features: { skillsLibrary: true } } as Record<string, unknown>,
}));

vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: () => {} }));
vi.mock("@/lib/memory", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/memory")>()),
  fetchMemoryJournal: vi.fn(async () => []),
  fetchUpkeepStatus: vi.fn(async () => ({ enabled: true })),
  fetchMemoryOverview: vi.fn(async () => ({})),
  fetchMemoryDoc: vi.fn(async () => ({ text: "# Memory\n", hash: "h" })),
}));
vi.mock("@/lib/workspace-files", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace-files")>()),
  fetchWorkspace: fixture.fetchWorkspace,
  fetchWorkspaceDoc: vi.fn(async () => ({ text: "# Doc\n", hash: "h" })),
}));
vi.mock("@/lib/rule-sets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rule-sets")>()),
  fetchRules: fixture.fetchRules,
}));
vi.mock("@/state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/state/store")>()),
  useStore: () => ({ state: { bots: [], config: fixture.config }, dispatch: fixture.dispatch, flushBotPatches: () => Promise.resolve() }),
}));
vi.mock("../../SoulField", () => ({
  SoulField: () => createElement("div", { "data-soul-field": "" }),
}));

const { InstructionsPage } = await import("./InstructionsPage");
const { BotEditorContext } = await import("../../bot-settings/BotEditorContext");

const now = Date.parse("2026-11-28T12:00:00Z");
const file = (path: string, extra: Partial<WorkspaceEntry> = {}): WorkspaceEntry => ({
  path, kind: "file", bytes: 120, createdAt: now, modifiedAt: now, load: "every-turn", editable: true, markdown: true, forgotten: false, ...extra,
});
const listing: WorkspaceListing = {
  workspacePath: "/data/workspaces/pepper",
  now,
  forgottenAfterDays: 30,
  budgets: { rules: { maxLines: 100, maxBytes: 8000 }, memory: { maxLines: 200, maxBytes: 24000 }, soul: { maxBytes: 24000 } },
  rulesTemplate: "# Rules\n",
  soul: file("SOUL.md", { editable: false, virtual: "soul" }),
  entries: [
    file("MEMORY.md"),
    file("RULES.md", { budget: { maxLines: 100, maxBytes: 8000, lines: 12, bytes: 400, over: false } }),
    { path: "docs", kind: "dir", bytes: 0, load: "never", editable: false, markdown: false, forgotten: false },
    file("docs/onboarding.md", { load: "on-demand" }),
    { path: "memory", kind: "dir", bytes: 0, load: "never", editable: false, markdown: false, forgotten: false },
    file("memory/vendors.md", { load: "on-demand" }),
    { path: "skills", kind: "dir", bytes: 0, load: "never", editable: false, markdown: false, forgotten: false },
  ],
  truncated: false,
};
const bot = { id: "pepper", name: "Pepper", memoryEnabled: true, soul: "Be brief." } as unknown as Bot;

const RULES = {
  sets: [
    { id: "rules", name: null, file: "RULES.md", enabled: true, exists: true, text: "# Rules\n\n- Never email a client without the draft.\n", hash: "a".repeat(64), order: 0 },
    { id: "client-emails", name: "Client emails", file: "rules/client-emails.md", enabled: true, exists: true, text: "# Client emails\n", hash: "b".repeat(64), order: 1 },
  ],
  budgets: { set: { maxLines: 100, maxBytes: 8000 }, total: { maxLines: 200, maxBytes: 16000 } },
  maxSets: 8,
  maxNameLength: 40,
};

type SkillsAnswer = { skills: unknown[]; staged: unknown[]; library: unknown[]; assignedSkills: string[] };
const SKILLS: SkillsAnswer = {
  skills: [
    { name: "weekly-report", description: "Writes the weekly report.", enabled: true, source: "", warnings: [], origin: "private" },
    { name: "intake", description: "Sorts new requests.", enabled: false, source: "", warnings: [], origin: "private" },
  ],
  staged: [],
  library: [],
  assignedSkills: [],
};
const request = vi.fn(async (path: string) => (path === `/api/bots/${bot.id}/skills` ? SKILLS : path === `/api/bots/${bot.id}/soul` ? { soul: bot.soul, revision: "1", bytes: 10, limit: 24000, file: "SOUL.md", drift: false } : {}));

let root: Root;
let container: HTMLDivElement;
const flush = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const q = <T extends Element = HTMLElement>(selector: string) => container.querySelector<T>(selector);
const press = async (element: Element | null, what: string) => {
  if (!element) throw new Error(`missing ${what}`);
  await act(async () => { (element as HTMLElement).click(); });
  await flush();
};

function render(props: Record<string, unknown> = {}) {
  act(() => root.render(createElement(SettingsSurfaceProvider, {
    surface: "plain",
    children: createElement(ConfirmProvider, null, createElement(BotEditorContext.Provider, {
      value: { request: request as never },
      children: createElement(InstructionsPage, {
        bot,
        active: true,
        memoryEditable: true,
        memory: { enabled: true, busy: false, onToggle: () => {} },
        patch: fixture.patch,
        folderMenu: [],
        skillsShown: true,
        onOpenSection: vi.fn(),
        ...props,
      }),
    })),
  })));
}

beforeEach(() => {
  setLocale("en");
  request.mockClear();
  fixture.dispatch.mockReset();
  fixture.patch.mockReset();
  fixture.fetchWorkspace.mockReset();
  fixture.fetchWorkspace.mockResolvedValue(listing);
  fixture.fetchRules.mockReset();
  fixture.fetchRules.mockResolvedValue(RULES);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("Instructions pills page [D-20261128-026]", () => {
  it("shows Soul, Rules, Docs, Skills, Memory pills and no Finder file tree", async () => {
    render();
    await flush();
    const page = q("[data-instructions-page]")!;
    expect(page).not.toBeNull();
    expect([...page.querySelectorAll("[data-instructions-pill]")].map((el) => el.getAttribute("data-instructions-pill")))
      .toEqual(["soul", "rules", "docs", "skills", "memory"]);
    expect(q("[data-files-list]"), "no Finder tree").toBeNull();
    expect(q("[data-folder-toggle]"), "no folder chevrons").toBeNull();
  });

  it("opens on Soul by default with the file header", async () => {
    render();
    await flush();
    expect(q('[data-instructions-pill="soul"]')!.getAttribute("aria-selected")).toBe("true");
    expect(q("[data-instructions-file-header]")!.textContent).toMatch(/SOUL\.md/);
    expect(q("[data-soul-field]")).not.toBeNull();
  });

  it("Rules pill shows set pills under the editor and Save / Discard", async () => {
    render({ initialPill: "rules" });
    await flush();
    expect(q('[data-instructions-pill="rules"]')!.getAttribute("aria-selected")).toBe("true");
    expect(q("[data-instructions-file-header]")!.textContent).toMatch(/RULES\.md|Rules/);
    expect(q("[data-instructions-rule-sets]")).not.toBeNull();
    expect(q('[data-instructions-rule-set="rules"]')).not.toBeNull();
    expect(q('[data-instructions-rule-set="client-emails"]')).not.toBeNull();
    expect(q("[data-instructions-rule-add]")).not.toBeNull();
    expect(q("[data-rules-save]")).not.toBeNull();
  });

  it("Docs pill keeps New and Upload for documents", async () => {
    render({ initialPill: "docs" });
    await flush();
    expect(q('[data-instructions-pill="docs"]')!.getAttribute("aria-selected")).toBe("true");
    expect(q("[data-files-new-menu]")).not.toBeNull();
    expect(q("[data-files-upload]")).not.toBeNull();
    expect(q('[data-instructions-doc="docs/onboarding.md"]')).not.toBeNull();
  });

  it("Docs pill opens the editor on docs/onboarding.md without a gallery stand-in error [D-20261128-026]", async () => {
    render({ initialPill: "docs" });
    await flush();
    await flush();
    expect(q("[data-instructions-docs] [data-markdown-editor='workspace-file:docs/onboarding.md']")).not.toBeNull();
    expect(q("[data-instructions-page] [role='alert']")).toBeNull();
    expect(q("[data-instructions-docs] [role='alert']")).toBeNull();
    expect(container.textContent).not.toMatch(/not in this gallery/i);
  });

  it("Skills pill keeps switches for each skill", async () => {
    render({ initialPill: "skills" });
    await flush();
    expect(q('[data-instructions-pill="skills"]')!.getAttribute("aria-selected")).toBe("true");
    expect(q('[data-instructions-skill="weekly-report"]')).not.toBeNull();
    expect(q('[data-instructions-skill="intake"]')).not.toBeNull();
  });

  it("switching pills updates the selected pill", async () => {
    render();
    await flush();
    await press(q('[data-instructions-pill="memory"]'), "Memory");
    expect(q('[data-instructions-pill="memory"]')!.getAttribute("aria-selected")).toBe("true");
    expect(q("[data-instructions-file-header]")!.textContent).toMatch(/MEMORY\.md/);
  });
});
