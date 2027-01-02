// @vitest-environment happy-dom
// Instructions pills page [D-20261128-026]: Soul / Rules / Docs / Skills / Memory
// replace the Finder-style Bot folder tree on Knowledge.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConfirmProvider } from "@/components/ConfirmProvider";
import { SettingsSurfaceProvider } from "@/components/SettingsPrimitives";
import { deleteMemoryDoc, fetchMemoryDoc, fetchMemoryOverview, saveMemoryDoc, type MemoryCapacity, type MemoryOverview } from "@/lib/memory";
import * as layout from "@/lib/ui-layout/preference";
import { EMPTY_HASH } from "../../bot-settings/WorkspaceFilesSection.tsx-parts/helpers";
import { setLocale } from "@/lib/i18n";
import type { WorkspaceEntry, WorkspaceListing } from "@/lib/workspace-files";
import type { Bot } from "@/state/store";

const fixture = vi.hoisted(() => ({
  fetchWorkspace: vi.fn(),
  fetchRules: vi.fn(),
  dispatch: vi.fn(),
  patch: vi.fn(),
  append: vi.fn(),
  flush: vi.fn(async () => {}),
  config: { features: { skillsLibrary: true } } as Record<string, unknown>,
}));

vi.mock("@/lib/drafts", async original => ({ ...await original<typeof import("@/lib/drafts")>(), appendComposerDraft: fixture.append }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: () => {} }));
vi.mock("@/lib/memory", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/memory")>()),
  deleteMemoryDoc: vi.fn(async () => ({})),
  saveMemoryDoc: vi.fn(async () => ({ ok: true })),
  fetchMemoryJournal: vi.fn(async () => []),
  fetchUpkeepStatus: vi.fn(async () => ({ enabled: true })),
  fetchMemoryOverview: vi.fn(async () => ({})),
  fetchMemoryDoc: vi.fn(async (_botId: string, path: string) => ({ text: "# Contents of " + path, hash: "h" })),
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
  api: async () => ({ name: null, external: false, failed: false }),
  useStore: () => ({ state: { bots: [], config: fixture.config }, dispatch: fixture.dispatch, flushBotPatches: fixture.flush }),
}));
import { useManagedSkills } from "../../bot-settings/SkillsSection";
import { useSkillRows } from "../../bot-settings/SkillsSection.tsx-parts/useSkillRows";
import { markdownEditorIn, markdownText, typeMarkdown } from "../../markdown/markdown-editor-test-utils";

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
const bot = { id: "pepper", name: "Pepper", description: "", threadId: "chat", memoryEnabled: true, soul: "Be brief." } as unknown as Bot;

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
const skillText = "---\nname: weekly-report\ndescription: Writes the weekly report.\n---\n" + "Check each item.\n".repeat(120) + "Last step.";
const request = vi.fn(async (path: string, _init?: RequestInit): Promise<unknown> => {
  if (path.endsWith("/skills/weekly-report")) return { text: skillText, editable: true, files: [], warnings: [], source: "taught" };
  // The listing names the open conversation, whose use counts the rows show.
  if (path.split("?")[0] === `/api/bots/${bot.id}/skills`) return SKILLS;
  if (path === `/api/bots/${bot.id}/soul`) return { soul: bot.soul, revision: "1", bytes: 10, limit: 24000, file: "SOUL.md", drift: false };
  return {};
});

let root: Root;
let container: HTMLDivElement;
const flush = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const q = <T extends Element = HTMLElement>(selector: string) => container.querySelector<T>(selector);
const press = async (element: Element | null, what: string) => {
  if (!element) throw new Error(`missing ${what}`);
  await act(async () => { (element as HTMLElement).click(); });
  await flush();
};

function Page(props: Record<string, unknown>) {
  const managed = useManagedSkills(bot);
  const { rowActions, overlays } = useSkillRows(bot, managed, { plain: true, modal: true });
  return createElement("div", null, createElement(InstructionsPage, {
    managed, rowActions, bot, active: true, patch: fixture.patch, onOpenSection: vi.fn(), ...props,
  }), overlays);
}

function render(props: Record<string, unknown> = {}) {
  act(() => root.render(createElement(SettingsSurfaceProvider, {
    surface: "plain",
    children: createElement(ConfirmProvider, null, createElement(BotEditorContext.Provider, {
      value: { request: request as never },
      children: createElement(ExtensionReviewProvider, { children: createElement(Page, {
        memoryEditable: true,
        memory: { enabled: true, busy: false, onToggle: () => {} },
        folderMenu: [],
        skillsShown: true,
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
  async function deleteTopic() {
    render({ initialPill: "memory" });
    await flush();
    await press(q('[data-instructions-doc="memory/vendors.md"]'), "vendors");
    const buttons = container.querySelectorAll("[data-instructions-memory] button");
    await press(Array.from(buttons).find((button) => button.textContent === "Delete") ?? null, "Delete");
  }

  it("deletes immediately and restores the saved text only into an empty path", async () => {
    await deleteTopic();
    expect(deleteMemoryDoc).toHaveBeenCalledWith(bot.id, "memory/vendors.md", "h");
    expect(q('[role="dialog"]')).toBeNull();
    expect(q("[data-memory-notice]")?.textContent).toContain("vendors.md");
    await press(q("[data-memory-notice] button"), "Undo");
    expect(saveMemoryDoc).toHaveBeenCalledWith(bot.id, "memory/vendors.md", "# Contents of memory/vendors.md", EMPTY_HASH);
    expect(q("[data-memory-notice]")).toBeNull();
  });

  it("names the deleted file in the notice", async () => {
    await deleteTopic();
    expect(q("[data-memory-notice]")?.textContent).toContain("vendors.md deleted.");
  });

  it("focuses Undo and returns to the memory list after restoring", async () => {
    await deleteTopic();
    expect(document.activeElement).toBe(q("[data-memory-notice] button"));
    await press(q("[data-memory-notice] button"), "Undo");
    expect(document.activeElement).toBe(q('[data-instructions-doc="MEMORY.md"]'));
  });

  it("reloads a changed file when deletion conflicts", async () => {
    vi.mocked(fetchMemoryDoc).mockClear();
    vi.mocked(deleteMemoryDoc).mockRejectedValueOnce(Object.assign(new Error("Conflict"), { status: 409 }));
    await deleteTopic();
    expect(fetchMemoryDoc).toHaveBeenCalledTimes(3);
    expect(fetchMemoryDoc).toHaveBeenLastCalledWith(bot.id, "memory/vendors.md");
    expect(q("[role=alert]")?.textContent).toContain("latest version");
    expect(document.activeElement).toBe(q('[data-instructions-doc="memory/vendors.md"]'));
  });

  it("lets people retry Undo after a network failure", async () => {
    vi.mocked(saveMemoryDoc).mockRejectedValueOnce(new Error("Failed to fetch"));
    await deleteTopic();
    await press(q("[data-memory-notice] button"), "Undo");
    expect(q("[role=alert]")?.textContent).toContain("Try again");
    await press(q("[data-memory-notice] button"), "Undo");
    expect(q("[data-memory-notice]")).toBeNull();
    expect(q("[role=alert]")).toBeNull();
  });

  it("keeps the topic open on delete failure", async () => {
    vi.mocked(deleteMemoryDoc).mockRejectedValueOnce(new Error("offline"));
    await deleteTopic();
    expect(q('[data-instructions-doc="memory/vendors.md"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(q("[role=alert]")?.textContent).toContain("offline");
    expect(document.activeElement).toBe(q('[data-instructions-doc="memory/vendors.md"]'));
    expect(q("[data-memory-notice]")).toBeNull();
  });

  it("reports a file recreated before undo", async () => {
    vi.mocked(saveMemoryDoc).mockResolvedValueOnce({ ok: false, conflict: true, current: "new", currentHash: "new" });
    await deleteTopic();
    await press(q("[data-memory-notice] button"), "Undo");
    expect(q("[role=alert]")?.textContent).toContain("vendors.md");
  });

  it("expires the undo action after eight seconds", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    try {
      await deleteTopic();
      expect(q("[data-memory-notice]")).toBeTruthy();
      act(() => vi.advanceTimersByTime(8000));
      expect(document.activeElement).toBe(q('[data-instructions-doc="MEMORY.md"]'));
      expect(q("[data-memory-notice]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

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
    expect(q("[data-markdown-field=soul]")).not.toBeNull();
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

  it("shows the load policy only once when Docs has no file size to show", async () => {
    fixture.fetchWorkspace.mockResolvedValue({ ...listing, entries: [] });
    render({ initialPill: "docs" });
    await flush();
    const header = q("[data-instructions-file-header]")!;
    expect(header.textContent).toBe("docs/On demand");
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

describe("memory pressure on the Memory pill (#9838)", () => {
  const capacity = (over: Partial<MemoryCapacity> = {}): MemoryCapacity => ({
    lines: 40, bytes: 900, maxLines: 200, maxBytes: 24_000, loadedLines: 40, loadedBytes: 900, truncated: false, hash: "h", ...over,
  });
  const overview = (over: Partial<MemoryCapacity> = {}) => ({ index: capacity(over) }) as MemoryOverview;
  const state = () => q("[data-instructions-memory] [data-memory-gauge]")?.getAttribute("data-memory-gauge");
  const header = () => q("[data-instructions-memory] [data-instructions-file-header]")!.textContent;
  async function open(over: Partial<MemoryCapacity> = {}, props: Record<string, unknown> = {}) {
    vi.mocked(fetchMemoryOverview).mockResolvedValue(overview(over));
    render({ initialPill: "memory", ...props });
    await flush();
  }
  afterEach(() => {
    vi.mocked(fetchMemoryOverview).mockReset().mockResolvedValue({} as MemoryOverview);
    vi.restoreAllMocks();
  });

  it.each([
    [{}, "ok", "Normal"],
    [{ lines: 170 }, "near", "Nearly full"],
    [{ lines: 200 }, "over", "Full"],
    [{ lines: 260, truncated: true, loadedLines: 200 }, "over", "Full"],
  ])("names the pressure of %o and draws the meters", async (over, level, label) => {
    await open(over);
    expect(state()).toBe(level);
    expect(q("[data-memory-gauge] [role=status]")!.textContent).toBe(`Memory pressure${label}`);
    expect(container.querySelectorAll("[data-memory-gauge] [role=meter]")).toHaveLength(2);
  });

  it("keeps the editor while the memory overview has not answered", async () => {
    vi.mocked(fetchMemoryOverview).mockReturnValue(new Promise(() => {}));
    render({ initialPill: "memory" });
    await flush();
    expect(await markdownEditorIn(container, "memory:MEMORY.md")).not.toBeNull();
    expect(q("[data-rules-save]")).not.toBeNull();
  });

  it("says Unavailable with no meters when the reading fails", async () => {
    vi.mocked(fetchMemoryOverview).mockRejectedValue(new Error("offline"));
    render({ initialPill: "memory" });
    await flush();
    expect(state()).toBe("unavailable");
    expect(q("[data-memory-gauge] [role=status]")!.textContent).toContain("Unavailable");
    expect(q("[data-memory-gauge] [role=meter]")).toBeNull();
    expect(header()).toContain("lines");
  });

  it("states the count once, and again while an edit is unsaved", async () => {
    await open();
    expect(header()).not.toContain("lines");
    typeMarkdown(await markdownEditorIn(container, "memory:MEMORY.md"), "changed");
    await flush();
    expect(header()).toContain("lines");
  });

  it("reads again after a save", async () => {
    await open();
    typeMarkdown(await markdownEditorIn(container, "memory:MEMORY.md"), "changed");
    vi.mocked(fetchMemoryOverview).mockResolvedValue(overview({ lines: 200 }));
    fixture.fetchWorkspace.mockResolvedValue({ ...listing });
    vi.mocked(saveMemoryDoc).mockResolvedValueOnce({
      ok: true, doc: { path: "MEMORY.md", text: "changed", hash: "n", exists: true }, overview: overview({ lines: 200 }),
    });
    await press(q("[data-rules-save]"), "Save");
    expect(state()).toBe("over");
  });

  it("reads again when the bot finishes a turn", async () => {
    await open({}, { bot: { ...bot, busy: true } });
    vi.mocked(fetchMemoryOverview).mockResolvedValue(overview({ lines: 200 }));
    render({ initialPill: "memory", bot: { ...bot, busy: false } });
    await flush();
    expect(state()).toBe("over");
  });

  it("belongs to MEMORY.md, not to a topic", async () => {
    await open();
    await press(q('[data-instructions-doc="memory/vendors.md"]'), "topic");
    expect(state()).toBeUndefined();
  });

  it("is not read for a person who may not change the memory", async () => {
    await open({}, { memoryEditable: false });
    expect(fetchMemoryOverview).not.toHaveBeenCalled();
    expect(state()).toBeUndefined();
  });

  it("keeps the count in the header when the meters are hidden in Customize", async () => {
    const saved = layout.defaultUiLayout();
    saved.zones.botPage.hidden = ["memory:meters"];
    vi.spyOn(layout, "useUiLayout").mockReturnValue(saved);
    await open();
    expect(q("[data-memory-gauge] [role=meter]")).toBeNull();
    expect(header()).toContain("lines");
  });
});

describe("extension review in Skills", () => {
  const modal = () => document.querySelector('[data-bot-page-modal="extension"]');
  const uploads = () => request.mock.calls.flatMap(([path, init]) =>
    path.endsWith("/skill-upload") ? [JSON.parse(String(init?.body))] : []);

  // Include dependencies to reproduce the oversized review without weakening the small-folder checks.
  // Vary the document count separately so both pagination and the install limit stay covered.
  async function drop(extra = 0, additionalSkills = 0, text = (name: string) => "---\nlicense: example\n---\nInstructions for " + name) {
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
      errors: [], skills: [{ name, description: name, text: text(name), warnings: [] }],
    })) });
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { items: [{ kind: "file", webkitGetAsEntry: () => entry }] } });
    await act(async () => { q("[data-instructions-skills]")!.dispatchEvent(event); });
    // On a slow runner the preview of a large folder can still be reading when the test ends;
    // waiting for the upload keeps it inside this test instead of leaking into the next one's calls.
    await act(async () => { await vi.waitFor(() => expect(uploads()).toHaveLength(1), { timeout: 30000 }); });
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

  it("starts each skill's text at its first line when the file leaves blank lines around it", async () => {
    await drop(0, 0, name => "---\nname: " + name + "\n---\n\n# " + name + "\n\n  1. Write first.\n\n");
    expect(Array.from(modal()!.querySelectorAll("pre"), el => el.textContent)).toEqual(["# draft\n\n  1. Write first.", "# edit\n\n  1. Write first."]);
    expect(modal()?.querySelector("details details code")?.textContent).toBe("---\nname: draft\n---\n");
    expect(modal()?.querySelector("[data-extension-counts]")?.className).toContain("[overflow-wrap:normal]");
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
    // The refresh after the install is the listing of the open conversation.
    expect(request.mock.calls.at(-1)?.[0]).toBe(`/api/bots/${bot.id}/skills?threadId=${bot.threadId}`);
    expect(q("[data-extension-pending]")).toBeNull();
    expect(modal()).toBeNull();
  });
});

const modal = (id: string) => document.querySelector<HTMLElement>(`[data-bot-page-modal="${id}"]`);
const action = (label: string) => [...document.querySelectorAll("[data-bot-page-modal-footer] button")]
  .find(button => button.textContent === label) ?? null;

describe("Knowledge detail windows", () => {
  it("opens the current field, counts edits and discards without patching", async () => {
    render();
    await flush();
    await press(q("[data-expand-soul]"), "Expand");
    const field = await markdownEditorIn(modal("instructions")!, "expanded-soul");
    expect(markdownText(field)).toBe(bot.soul);
    act(() => typeMarkdown(field, "First\nLast"));
    expect(modal("instructions")!.textContent).toContain("2 lines changed");
    await press(action("Close without saving"), "Discard");
    expect(modal("instructions")).toBeNull();
    expect(fixture.patch).not.toHaveBeenCalled();
    expect(markdownText(await markdownEditorIn(container, "soul"))).toBe(bot.soul);
  });

  it.each(["Escape", "backdrop", "X"])("keeps unsaved instructions on %s and closes when clean", async (gesture) => {
    render();
    await flush();
    await press(q("[data-expand-soul]"), "Expand");
    const dialog = modal("instructions")!;
    const field = await markdownEditorIn(dialog, "expanded-soul");
    const dismiss = () => act(() => {
      if (gesture === "Escape") field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      else if (gesture === "backdrop") dialog.closest("[data-dialog-layer]")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      else dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
    });
    act(() => typeMarkdown(field, "First\nLast"));
    await dismiss();
    expect(modal("instructions")).not.toBeNull();
    expect(markdownText(field)).toBe("First\nLast");
    act(() => typeMarkdown(field, bot.soul!));
    await dismiss();
    expect(modal("instructions")).toBeNull();
    expect(fixture.patch).not.toHaveBeenCalled();
  });

  it("uses the same byte limit and patches only on Save, then settles", async () => {
    render();
    await flush();
    await press(q("[data-expand-soul]"), "Expand");
    const field = await markdownEditorIn(modal("instructions")!, "expanded-soul");
    act(() => typeMarkdown(field, "é".repeat(13000)));
    expect(action("Save")!.hasAttribute("disabled")).toBe(true);
    act(() => typeMarkdown(field, "Keep it short."));
    expect(modal("instructions")!.textContent).toContain("1 line changed");
    expect(fixture.patch).not.toHaveBeenCalled();
    await press(action("Save"), "Save");
    expect(fixture.patch).toHaveBeenCalledExactlyOnceWith({ soul: "Keep it short.", soulDraft: true });
    expect(request).toHaveBeenCalledWith("/api/bots/pepper/soul/settle", expect.objectContaining({ method: "POST" }));
    expect(modal("instructions")).toBeNull();
    expect(markdownText(await markdownEditorIn(container, "soul"))).toBe("Keep it short.");
  });

  async function openSkill() {
    render({ initialPill: "skills" });
    await flush();
    const row = q('[data-instructions-skill="weekly-report"] button');
    await press(row, "weekly-report");
    return row!;
  }

  it("counts all skills, marks the open row and shows the complete file and command", async () => {
    const row = await openSkill();
    expect(q('[data-instructions-pill="skills"]')!.textContent).toBe("Skills2");
    expect(row.getAttribute("aria-expanded")).toBe("true");
    const dialog = modal("skill")!;
    expect(dialog.textContent).toContain("Writes the weekly report.");
    expect(dialog.textContent).toContain("/weekly-report");
    expect(dialog.querySelector("pre")!.textContent).toBe(skillText);
    await press(action("Try with Pepper"), "Try");
    expect(fixture.append).toHaveBeenCalledWith("bot:pepper:chat", "/weekly-report ");
    expect(fixture.dispatch).toHaveBeenCalledWith({ type: "select", id: "pepper" });
    expect(row.getAttribute("aria-expanded")).toBe("false");
  });

  it("opens the existing editor inside a bot modal", async () => {
    await openSkill();
    await press(action("Edit"), "Edit");
    expect(modal("skill-editor")!.querySelector("[data-skill-save]")).not.toBeNull();
  });

  it("removes only after confirmation through the existing skill action", async () => {
    await openSkill();
    await press(action("Remove"), "Remove");
    expect(request).not.toHaveBeenCalledWith(expect.anything(), { method: "DELETE" });
    await press(document.querySelector("[data-confirm-action]"), "Confirm");
    expect(request).toHaveBeenCalledWith("/api/bots/pepper/skills/weekly-report", { method: "DELETE" });
  });

  it("opens the shared Skills section from Add for a bot with no skills", async () => {
    const onOpenSection = vi.fn();
    request.mockResolvedValueOnce({ ...SKILLS, skills: [] });
    render({ initialPill: "skills", onOpenSection });
    await flush();
    expect(q('[data-instructions-pill="skills"]')!.textContent).toBe("Skills0");
    expect(q("[data-instructions-skills]")!.textContent).toContain("No installed skills yet.");
    await press(q("[data-instructions-skills] button"), "Add");
    expect(onOpenSection).toHaveBeenCalledWith("skills");
  });

  it("keeps a switch separate from opening the skill and offers review before enabling", async () => {
    render({ initialPill: "skills" });
    await flush();
    request.mockResolvedValueOnce({ text: skillText });
    await press(q('[data-instructions-skill="intake"] [role=switch]'), "Enable");
    expect(modal("skill")).toBeNull();
    expect(request).toHaveBeenCalledWith("/api/bots/pepper/skills/intake");
    expect(modal("skill-review")).not.toBeNull();
  });

  it("reads shared content from the library and does not offer a disabled command", async () => {
    request.mockResolvedValueOnce({ ...SKILLS, skills: [{ name: "weekly-report", description: "Shared", enabled: false, source: "org", origin: "library", warnings: [] }] });
    await openSkill();
    expect(request).toHaveBeenCalledWith("/api/skills-library/weekly-report");
    expect(action("Try with Pepper")!.hasAttribute("disabled")).toBe(true);
    expect(modal("skill")!.textContent).toContain("Turn this skill on");
    expect(modal("skill")!.querySelector('[role="alert"]')).not.toBeNull();
  });

  // The shared extension reader owns traversal and preview. The empty state
  // must leave both kinds of drop available to that enclosing surface.
  // That reader now encloses this pane, so the same drop is also followed to its one result:
  // a folder opens the review, a file takes the ordinary upload, and nothing is installed.
  it.each(["file", "folder"])("leaves a dropped %s to the shared Skills surface", async (kind) => {
    request.mockResolvedValueOnce({ ...SKILLS, skills: [] });
    render({ initialPill: "skills" });
    await flush();
    const receive = vi.fn();
    const pane = q("[data-instructions-skills]")!;
    pane.addEventListener("drop", receive, { once: true });
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    const entry = { name: "kit", isDirectory: kind === "folder", createReader: vi.fn(() => ({ readEntries: (done: (batch: never[]) => void) => done([]) })) };
    Object.defineProperty(drop, "dataTransfer", { value: {
      items: [{ kind: "file", webkitGetAsEntry: () => entry }], files: [new File([skillText], "SKILL.md")],
    } });
    request.mockClear();
    if (kind === "file") request.mockResolvedValueOnce({ items: [] });
    await act(async () => { pane.querySelector("button")!.dispatchEvent(drop); });
    await flush();
    expect(receive).toHaveBeenCalledOnce();
    expect(drop.defaultPrevented).toBe(true);
    const sent = request.mock.calls.flatMap(([path, init]) => path.endsWith("/skill-upload") ? [JSON.parse(String(init?.body))] : []);
    if (kind === "folder") {
      expect(entry.createReader).toHaveBeenCalledOnce();
      expect(sent).toEqual([]);
      expect(modal("extension")!.textContent).toContain("No SKILL.md in this folder.");
    } else {
      expect(entry.createReader).not.toHaveBeenCalled();
      expect(sent).toEqual([{ mode: "preview", files: [{ name: "SKILL.md", data: btoa(skillText) }] }]);
      expect(modal("extension")).toBeNull();
    }
  });

  it("counts a replacement once and ignores lines shifted by an insertion", async () => {
    const { changedLines } = await import("../changed-lines");
    expect(changedLines("a\nb\nc", "a\nnew\nb\nc")).toBe(1);
    expect(changedLines("a\nb\nc", "a\nx\nc\nd")).toBe(2);
    expect(changedLines("a\nb\nc", "a\nc")).toBe(1);
    expect(changedLines("a\nb", "a\nb")).toBe(0);
    expect(changedLines("", "a")).toBe(1);
    const long = "line\n".repeat(600);
    expect(changedLines("A" + long + "one", "B" + long + "two")).toBe(2);
  });
});

describe("Knowledge memory files", () => {
  const report = "memory/dreams/2026-12-20.md";
  const log = "memory/log/2026-12-20.md";
  const older = "memory/log/2026-11-30.md";
  const select = (path: string) => press(q(`[data-instructions-doc="${path}"]`), path);
  const pills = () => [...container.querySelectorAll("[data-instructions-doc]")];

  beforeEach(async () => {
    fixture.fetchWorkspace.mockResolvedValue({
      ...listing,
      entries: [
        ...listing.entries,
        file(report, { editable: false, load: "never" }),
        file(older, { load: "never" }),
        file(log, { load: "never" }),
        file("memory/archive.md", { load: "never" }),
      ],
    });
    render({ initialPill: "memory" });
    await flush();
  });

  it("distinguishes a log and an upkeep report from the same day", () => {
    const labels = pills().map(el => el.textContent);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toContain("log/2026-12-20.md");
    expect(labels).toContain("dreams/2026-12-20.md");
  });

  it("keeps topics first and sorts both daily folders together, newest first", () => {
    expect(pills().map(el => el.getAttribute("data-instructions-doc"))).toEqual([
      "MEMORY.md", "memory/vendors.md", "memory/archive.md", report, log, older,
    ]);
  });

  it("uses the workspace load badge for each file", async () => {
    for (const path of [log, report, "memory/archive.md", "memory/vendors.md"]) {
      await select(path);
      expect(q("[data-load-badge]")?.getAttribute("data-load-badge")).toBe(path === "memory/vendors.md" ? "on-demand" : "never");
    }
  });

  it("shows the memory budget only on the index", async () => {
    const header = () => q("[data-instructions-file-header]")?.textContent;
    expect(header()).toContain("200 lines");
    for (const path of ["memory/vendors.md", log, report]) {
      await select(path);
      expect(header()).not.toMatch(/200 lines|23.4 KB/);
    }
  });

  it("renders upkeep reports without an editor or mutation actions", async () => {
    await select(report);
    expect(q("[data-markdown-editor], [data-rules-save]")).toBeNull();
    expect(q("[data-instructions-memory]")?.textContent).not.toContain("Delete");
    expect(q("[data-instructions-memory]")?.textContent).toContain(`Contents of ${report}`);
    await select(log);
    expect(q("[data-rules-save]")).not.toBeNull();
  });

  it("reserves the filled background for the selected pill", () => {
    expect(q('[data-instructions-pill="memory"]')?.classList.contains("bg-selected")).toBe(true);
    expect(q('[data-instructions-pill="skills"]')?.className).not.toContain("hover:bg-");
  });
});
