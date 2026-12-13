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

const { ExtensionReviewProvider } = await import("../../bot-settings/ExtensionDrop");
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
const request = vi.fn(async (path: string, _init?: RequestInit): Promise<unknown> => (path === `/api/bots/${bot.id}/skills` ? SKILLS : path === `/api/bots/${bot.id}/soul` ? { soul: bot.soul, revision: "1", bytes: 10, limit: 24000, file: "SOUL.md", drift: false } : {}));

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
      children: createElement(ExtensionReviewProvider, { children: createElement(InstructionsPage, {
        bot,
        active: true,
        memoryEditable: true,
        memory: { enabled: true, busy: false, onToggle: () => {} },
        patch: fixture.patch,
        folderMenu: [],
        skillsShown: true,
        onOpenSection: vi.fn(),
        ...props,
      }) }),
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

describe("extension review in Skills", () => {
  const modal = () => document.querySelector('[data-bot-page-modal="extension"]');
  const uploads = () => request.mock.calls.flatMap(([path, init]) =>
    path.endsWith("/skill-upload") ? [JSON.parse(String(init?.body))] : []);

  // Include dependencies to reproduce the oversized review without weakening the small-folder checks.
  // Vary the document count separately so both pagination and the install limit stay covered.
  async function drop(extra = 0, additionalSkills = 0) {
    render({ initialPill: "skills" });
    await flush();
    const file = (name: string) => ({ name, file: (done: (value: File) => void) => done(new File(["notes"], name)) });
    function folder(name: string, ...entries: unknown[]) {
      return { name, isDirectory: true, createReader() {
        const batches = entries.map(entry => [entry]);
        return { readEntries: (done: (batch: unknown[]) => void) => done(batches.shift() ?? []) };
      } };
    }
    const entry = folder("writing", folder("skills", folder("draft", file("SKILL.md")), folder("edit", file("SKILL.md"))),
      ...Array.from({ length: additionalSkills }, (_, i) => folder("extra-" + i, file("SKILL.md"))),
      folder("commands", file("outline.md")), file("index.txt"), ...Array.from({ length: extra }, (_, i) => file("dep-" + i + ".js")));
    request.mockResolvedValueOnce({ items: ["draft", "edit"].map(name => ({
      errors: [], skills: [{ name, description: name, text: "---\nlicense: example\n---\nInstructions for " + name, warnings: [] }],
    })) });
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { items: [{ kind: "file", webkitGetAsEntry: () => entry }] } });
    await act(async () => { q("[data-instructions-skills]")!.dispatchEvent(event); });
    await flush();
  }

  it("keeps an oversized folder readable without offering a partial install", async () => {
    await drop(0, 199);
    await act(async () => { await vi.waitFor(() => expect(uploads()).toHaveLength(1), { timeout: 3000 }); });
    expect(uploads()[0].files[0].files).toHaveLength(200);
    expect(modal()?.textContent).toContain("Instructions for draft");
    expect(modal()?.textContent).toContain("extra-198/SKILL.md");
    expect(modal()?.querySelector('[role="alert"]')?.textContent).toContain("200");
    const add = modal()!.querySelector<HTMLButtonElement>("[data-bot-page-modal-footer] button:last-child")!;
    expect(add.disabled).toBe(true);
    add.click();
    expect(uploads()).toHaveLength(1);
  });

  it("pages only files left aside and keeps the pending row inside the list", async () => {
    await drop(1500);
    expect(modal()?.textContent).toContain("2skills1command1501files left aside");
    expect(modal()?.textContent).toContain("dep-48.js");
    expect(modal()?.textContent).not.toContain("dep-49.js");
    expect(modal()?.textContent).toContain("1451");
    await press(modal()!.querySelector("[data-extension-next]"), "Next");
    expect(modal()?.textContent).toContain("dep-49.js");
    expect(modal()?.textContent).not.toContain("index.txt");
    expect(modal()?.textContent).toContain("notes");
    await press(modal()!.querySelector("button"), "Close");
    expect(q("[data-instructions-skills-list] [data-extension-pending]")).not.toBeNull();
  });

  it("routes a loose document through regular upload without activating it", async () => {
    render({ initialPill: "skills" });
    await flush();
    request.mockResolvedValueOnce({ items: [] });
    const event = new Event("drop", { bubbles: true, cancelable: true });
    const file = new File(["notes"], "notes.md");
    Object.defineProperty(event, "dataTransfer", { value: { items: [
      { kind: "file", webkitGetAsEntry: () => ({ isFile: true }), getAsFile: () => file },
    ] } });
    await act(async () => { q("[data-instructions-skills]")!.dispatchEvent(event); });
    await flush();
    expect(uploads()).toEqual([{ mode: "preview", files: [{ name: "notes.md", data: btoa("notes") }] }]);
    expect(modal()).toBeNull();
  });

  it("shows instructions first and keeps the original metadata available", async () => {
    await drop();
    expect(modal()?.querySelector("pre")?.textContent).toBe("Instructions for draft");
    expect(modal()?.textContent).toContain("license: example");
  });

  it("reads every batch, shows each text and the inventory, and declines without changing skills", async () => {
    await drop();
    expect(uploads()).toMatchObject([{ mode: "preview", extension: true, files: [{ files: [
      { path: "skills/draft/SKILL.md" }, { path: "skills/edit/SKILL.md" },
    ] }] }]);
    expect(modal()?.textContent).toContain("2skills1command1file left aside");
    expect(modal()?.textContent).toContain("/outline");
    expect(modal()?.textContent).toContain("index.txt");
    expect(Array.from(modal()!.querySelectorAll("pre"), el => el.textContent)).toEqual(["Instructions for draft", "Instructions for edit"]);
    await press(modal()!.querySelector("button"), "Close");
    expect(modal()).toBeNull();
    await press(q('[data-instructions-pill="rules"]'), "Rules");
    await press(q('[data-instructions-pill="skills"]'), "Skills");
    expect(q("[data-extension-pending]")?.textContent).toContain("To read");
    await press(q("[data-extension-pending]"), "To read");
    await press(modal()!.querySelector("[data-bot-page-modal-footer] button"), "Decline");
    expect(q("[data-extension-pending]")).toBeNull();
    expect(uploads()).toHaveLength(1);
    expect(container.querySelectorAll("[data-instructions-skill]")).toHaveLength(2);
  });

  it("installs only the reviewed bytes, refreshes the switches and clears the pending row", async () => {
    await drop();
    request.mockResolvedValueOnce({ installed: ["draft", "edit"] });
    const add = modal()!.querySelector("[data-bot-page-modal-footer] button:last-child");
    expect(add?.textContent).toContain("Add 2 skills");
    await press(add, "Add");
    expect(uploads()).toEqual([uploads()[0], { ...uploads()[0], mode: "install" }]);
    expect(request.mock.calls.at(-1)?.[0]).toBe(`/api/bots/${bot.id}/skills`);
    expect(q("[data-extension-pending]")).toBeNull();
    expect(modal()).toBeNull();
  });
});
