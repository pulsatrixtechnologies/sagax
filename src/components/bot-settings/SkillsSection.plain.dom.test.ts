// @vitest-environment happy-dom
// Skills on the bot's profile page (#2313, plain surface): one card labelled
// "Skills" in grey above it, Add a pill at the label's right, each skill a
// row of the card (book icon, name in 14px, where it comes from and what it
// does grey under it, its switch and menu at the right). No "Manage in
// Plugins" link here: the library is managed from Access. Write a command
// and the organization's skills: their own labelled cards, pill buttons,
// plain fields. No outline, no underline, no heavy weight.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SettingsSurfaceProvider } from "@/components/SettingsPrimitives";
import { hideInZone, moveInZone } from "@/lib/ui-layout/draft";
import { defaultUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import { setLocale, t } from "@/lib/i18n";
import type { Bot } from "@/state/store";

// Let the same mounted profile lose write access while a review is pending.
let skillsLibrary = true;
const viewer = { botsReadOnly: false };
vi.mock("@/state/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/state/store")>()),
  useStore: () => ({ state: { bots: [], config: { features: { skillsLibrary }, viewer } }, dispatch: () => {}, flushBotPatches: () => Promise.resolve() }),
}));

const { SkillsSection } = await import("./SkillsSection");
const { SkillUploadPreview } = await import("./SkillUpload");
const { BotEditorContext } = await import("./BotEditorContext");

const bot = { id: "pepper", name: "Pepper", description: "" } as unknown as Bot;

type SkillsAnswer = { orphans?: unknown[]; remaining?: number; skills: unknown[]; staged: unknown[]; library: unknown[]; assignedSkills: string[] };
let skillsAnswer: SkillsAnswer | null = null;
const request = vi.fn(async (path: string, _init?: RequestInit) => {
  if (path.endsWith("/skill-upload")) return { items: [] };
  if (path.split("?")[0] === `/api/bots/${bot.id}/skills` && skillsAnswer) return skillsAnswer;
  if (path === `/api/bots/${bot.id}/skills`) {
    return {
      skills: [
        { name: "weekly-report", description: "Writes the weekly report.", enabled: true, source: "https://example.test/skills/weekly-report", warnings: [], origin: "private" },
        { name: "meeting-notes", description: "Keeps meeting notes.", enabled: true, source: "", warnings: [], origin: "me", assignedBots: [{ id: "pepper", name: "Pepper" }, { id: "juniper", name: "Juniper" }] },
        { name: "intake", description: "Sorts new requests.", enabled: false, source: "", warnings: ["changed after review"], origin: "private" },
      ],
      staged: [],
      library: [{ name: "invoice-check", description: "Checks an invoice." }],
      assignedSkills: [],
    };
  }
  if (path.startsWith("/api/org-library/skills")) {
    return {
      organization: { name: "Harbor Team" },
      skills: [{ installId: "i1", packageName: "harbor-pack", publisher: "Harbor", release: "1.0.0", name: "triage", description: "Sorts tickets.", added: false }],
    };
  }
  return {};
});

const plainSurface = (element: ReactElement) => createElement(SettingsSurfaceProvider, { surface: "plain", children: element });
// the HelpTip popovers (<details>) carry the app's popover outline
const stripHelp = (html: string) => html.replace(/<details[\s\S]*?<\/details>/g, "");
const expectPlain = (raw: string) => {
  const html = stripHelp(raw);
  expect(html).not.toMatch(/\bborder(-\[|-border|-hairline|-accent)/);
  expect(html).not.toContain("underline");
  expect(html).not.toContain("ui-button-primary");
  expect(html).not.toContain("font-medium");
  expect(html).not.toContain("font-semibold");
  expect(html).not.toContain("bg-elevated");
};

describe("Skills on the profile page (plain)", () => {
  let root: Root;
  let container: HTMLDivElement;
  const flush = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };

  beforeEach(() => {
    setLocale("en");
    skillsLibrary = true;
    viewer.botsReadOnly = false;
    request.mockClear();
    skillsAnswer = null;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const render = async (props: Record<string, unknown> = {}) => {
    act(() => root.render(plainSurface(createElement(BotEditorContext.Provider, {
      value: { request: request as never },
      children: createElement(SkillsSection, { bot, ...props }),
    }))));
    await flush();
    await flush();
  };

  it("shows a blocker before the list, retries and refreshes after archive", async () => {
    skillsAnswer = { orphans: [{ name: "Notes", fileCount: 4, hasSkillMd: true, unsafe: false }],
      skills: [skill("agenda")], staged: [], library: [], assignedSkills: [] };
    await render();
    const button = (label: string) => Array.from(container.querySelectorAll("button")).find(el => el.textContent === label)!;
    expect(container.textContent).toContain("4 files");
    expect(container.textContent!.indexOf("Notes")).toBeLessThan(container.textContent!.indexOf("agenda"));
    request.mockRejectedValueOnce(new Error("failed"));
    await act(async () => button("Import again").click());
    expect(button("Retry")).toBeTruthy();
    skillsAnswer.orphans = [];
    await act(async () => button("Archive").click());
    expect(request).toHaveBeenCalledWith("/api/bots/pepper/skills/orphans/Notes/recover",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ action: "archive" }) }));
    expect(container.textContent).toContain("Folder archived");
    expect(button("Retry")).toBeUndefined();
  });

  it("respects the customized order and visibility of recovery and its actions", async () => {
    skillsAnswer = { orphans: [{ name: "Notes", fileCount: 1, hasSkillMd: true, unsafe: false }],
      skills: [skill("agenda")], staged: [], library: [], assignedSkills: [] };
    const layout = moveInZone(defaultUiLayout(), "botPage", "skills:list", 0);
    try {
      setUiLayout(hideInZone(layout, "botPage", "skills:archive"));
      await render();
      expect(container.textContent!.indexOf("Notes")).toBeGreaterThan(container.textContent!.indexOf("agenda"));
      expect(container.querySelector('[data-recover="archive"]')).toBeNull();
      expect(container.querySelector('[data-recover="reimport"]')).not.toBeNull();
      act(() => setUiLayout(hideInZone(layout, "botPage", "skills:recovery")));
      expect(container.querySelector("[data-skill-recovery]")).toBeNull();
    } finally {
      act(() => resetUiLayoutStoreForTests());
    }
  });

  it("only offers archive when the folder cannot be imported", async () => {
    skillsAnswer = { orphans: [{ name: "folder", fileCount: 0, hasSkillMd: false, unsafe: false }],
      skills: [], staged: [], library: [], assignedSkills: [] };
    await render();
    expect(container.querySelector('[data-recover="archive"]')).not.toBeNull();
    expect(container.querySelector('[data-recover="reimport"]')).toBeNull();
    viewer.botsReadOnly = true;
    await render();
    expect(container.querySelector("[data-recover]")).toBeNull();
  });

  it("shows index places and template origin, then searches the person's skills without changing capacity", async () => {
    skillsAnswer = {
      skills: [skill("report", { template: true }), skill("notes", { origin: "me" })],
      remaining: 12, library: [], assignedSkills: [], staged: [],
    };
    await render();
    expect(container.textContent).toContain("12 more skills");
    expect(container.querySelector('[data-skill-row="report"]')?.textContent).toContain("Template");
    const search = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "NOTES");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(shownSkills()).toEqual(["notes"]);
    expect(container.textContent).toContain("12 more skills");
  });

  it("reloads the open conversation's counts when switching threads on the same bot", async () => {
    for (const [threadId, uses] of [["side/one", 3], ["side&two", 7]] as const) {
      const path = `/api/bots/${bot.id}/skills?threadId=${encodeURIComponent(threadId)}`;
      skillsAnswer = {
        skills: [{ name: "report", description: "Report", source: "", enabled: true, warnings: [], uses }],
        staged: [], library: [], assignedSkills: [],
      };
      await render({ bot: { ...bot, threadId } });
      expect(request.mock.calls.map(([url]) => url)).toContain(path);
      expect(container.querySelector('[data-skill-row="report"]')?.textContent).toContain(`Uses: ${uses}`);
    }
  });

  it("shows the count on each skill, including skills never used", async () => {
    skillsAnswer = {
      skills: [0, 3].map(uses => ({ name: `report-${uses}`, description: "Report", source: "", enabled: true, warnings: [], uses })),
      staged: [], library: [], assignedSkills: [],
    };
    await render();
    for (const count of [0, 3]) {
      expect(container.querySelector(`[data-skill-row="report-${count}"]`)?.textContent).toContain(`Uses: ${count}`);
    }
  });

  const drop = async (transfer: object) => {
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: transfer });
    await act(async () => { container.querySelector("[data-skills-section] [data-settings-surface]")!.dispatchEvent(event); });
    await flush();
  };

  const folder = { items: [{ kind: "file", webkitGetAsEntry: () => ({
    name: "notes", isDirectory: true, createReader: () => ({ readEntries: (done: (entries: unknown[]) => void) => done([]) }),
  }) }] };

  it("keeps the list available without opening an upload for a read-only viewer", async () => {
    viewer.botsReadOnly = true;
    await render();
    expect(container.querySelector("[data-skill-row]")).not.toBeNull();
    expect(container.querySelector('input[type="file"]')).toBeNull();
    await drop(folder);
    expect(document.querySelector('[data-bot-page-modal="extension"], [data-extension-pending]')).toBeNull();
  });

  it("hides pending reviews and ignores folder and file drops when access becomes read-only", async () => {
    await render();
    await drop(folder);
    expect(container.querySelector("[data-extension-pending]")).not.toBeNull();
    viewer.botsReadOnly = true;
    await render();
    expect(container.querySelector("[data-skill-row]")).not.toBeNull();
    expect(container.querySelector('input[type="file"], [data-extension-pending]')).toBeNull();
    await drop(folder);
    await drop({ files: [new File(["notes"], "notes.md")] });
    expect(document.querySelector('[data-bot-page-modal="extension"]')).toBeNull();
    expect(request.mock.calls.some(([path]) => path.endsWith("/skill-upload"))).toBe(false);
  });

  it("previews loose files through upload even with a folder waiting for review", async () => {
    await render();
    await drop(folder);
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-bot-page-modal="extension"] button')!.click(); });
    await drop({ items: [], files: [new File(["notes"], "notes.md")] });
    expect(document.querySelector('[data-bot-page-modal="extension"]')).toBeNull();
    expect(container.querySelector("[data-extension-pending]")).not.toBeNull();
    // FileReader completes asynchronously and can outlive a single render tick.
    const upload = await vi.waitFor(() => {
      const call = request.mock.calls.find(([path]) => path.endsWith("/skill-upload"));
      expect(call).toBeDefined();
      return call;
    });
    expect(JSON.parse(String(upload?.[1]?.body))).toEqual({ mode: "preview", files: [{ name: "notes.md", data: btoa("notes") }] });
  });

  it("handles a drop on the Skills modal itself and leaves an empty folder uninstalled", async () => {
    await render();
    // Use the same empty folder as the read-only cases to isolate the access change.
    await drop(folder);
    const modal = document.querySelector('[data-bot-page-modal="extension"]');
    expect(modal?.textContent).toContain("No SKILL.md");
    expect(modal?.querySelector<HTMLButtonElement>("[data-bot-page-modal-footer] button:last-child")?.disabled).toBe(true);
    expect(request.mock.calls.some(([path]) => path.endsWith("/skill-upload"))).toBe(false);
  });

  it("is one card labelled Skills, a skill a row, one + Add a pill at the label, no Manage in Plugins link", async () => {
    await render();
    const section = container.querySelector("[data-skills-section]")!;
    expect(section.querySelector("h3")?.textContent).toBe("Skills");
    const cards = section.querySelectorAll(":scope [data-settings-surface]");
    expect(cards).toHaveLength(1);
    const card = cards[0]!;
    expect(card.className).toContain("bg-card");

    // #3400: one "+ Add" at the label, no library select, no separate Add, no Upload pill with its help
    const adds = section.querySelectorAll<HTMLElement>("[data-bot-profile-add]");
    expect(adds).toHaveLength(1);
    expect(adds[0]!.className).toContain("ui-button");
    expect(card.contains(adds[0]!)).toBe(false);
    expect(section.querySelector("[data-pill-select], select")).toBeNull();
    expect(card.querySelector("[data-skill-upload-button]")).toBeNull();
    expect(card.textContent).not.toContain("Upload a SKILL.md file");

    const rows = card.querySelectorAll("[data-skill-row]");
    expect(rows).toHaveLength(3);
    const report = card.querySelector('[data-skill-row="weekly-report"]') ?? rows[0]!;
    expect(report.querySelector("svg")).not.toBeNull();
    expect(report.querySelector("[data-profile-row-label]")!.className).toContain("text-[14px]");
    expect(report.textContent).toContain("Writes the weekly report.");
    // #4148: the shared skill names the other bots on its glyph, not in a line
    expect(card.querySelector('[data-skill-row="meeting-notes"] [data-skill-shared]')?.getAttribute("aria-label")).toBe("Shared with Pepper, Juniper");
    expect(card.textContent).not.toContain("Juniper");
    expect(container.querySelector("[data-manage-in-connect-apps]")).toBeNull();
    expectPlain(container.innerHTML);
  });

  it("draws Write a command and the organization's skills as their own labelled cards", async () => {
    await render();
    const write = container.querySelector("[data-write-command]")!;
    expect(write.querySelector("h3")?.textContent).toBe("Write a command");
    const form = write.querySelector("form[data-settings-surface]")!;
    expect(form.className).toContain("bg-card");
    for (const field of form.querySelectorAll("input, textarea")) expect(field.className).toContain("bg-inset");
    const save = [...form.querySelectorAll("button")].find((button) => button.textContent === "Save command");
    expect(save?.className).toContain("ui-button");

    const org = container.querySelector("[data-org-skills]")!;
    expect(org.querySelector("h3")?.textContent).toBe("From Harbor Team");
    const offered = org.querySelector('[data-org-skill="triage"]')!;
    expect(offered.querySelector("button")!.className).toContain("ui-button");
    expectPlain(container.innerHTML);
  });

  it.each(["plain", "classic"])("leaves IME confirmation in the %s skill import field", async (surface) => {
    skillsLibrary = false;
    if (surface === "plain") {
      await render();
      await act(async () => { container.querySelector<HTMLButtonElement>("[data-bot-profile-add]")!.click(); });
      await act(async () => { document.querySelector<HTMLElement>('[data-bot-profile-add-item="import"]')!.click(); });
    } else {
      await act(async () => root.render(createElement(BotEditorContext.Provider, {
        value: { request: request as never },
        children: createElement(SkillsSection, { bot }),
      })));
    }
    const input = container.querySelector<HTMLInputElement>(`input[aria-label="${t("botPanel.skills.importAria")}"]`)!;
    for (const [init, prevent] of [[{ isComposing: true }, true], [{ keyCode: 229 }, true], [{}, false]] as const) {
      const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
      act(() => { input.dispatchEvent(enter); });
      expect(enter.defaultPrevented).toBe(prevent);
    }
  });

  it("keeps Manage in Plugins on the bordered surface", async () => {
    act(() => root.render(createElement(BotEditorContext.Provider, {
      value: { request: request as never },
      children: createElement(SkillsSection, { bot }),
    })));
    await flush();
    await flush();
    expect(container.querySelector("[data-skills-section]")).toBeNull();
    expect(container.querySelector('[data-manage-in-connect-apps="skills"]')).not.toBeNull();
  });

  it("shows an upload's preview as filled tiles, the skill name in 14px", () => {
    const html = renderToStaticMarkup(plainSurface(createElement(SkillUploadPreview, {
      items: [{ file: "triage.md", kind: "markdown", errors: [], ignored: [], ignoredCount: 0, skills: [{ name: "triage", description: "Sorts tickets.", path: "SKILL.md", bytes: 120, warnings: [], skippedFiles: [], skippedCount: 0 }] }],
      onRemove: () => {},
    })));
    const host = document.createElement("div");
    host.innerHTML = html;
    const tile = host.querySelector("[data-skill-upload-item]")!;
    expect(tile.className).toContain("bg-card");
    expect(tile.textContent).toContain("triage");
    expect(html).toContain("text-[14px]");
    expectPlain(html);
  });

  it("opens the mounted directory picker from Add", async () => {
    await render();
    const picker = container.querySelector<HTMLInputElement>('input[type="file"][webkitdirectory]');
    expect(picker).toBeTruthy();
    // The hidden upload controls must never open both native choosers.
    const files = container.querySelector<HTMLInputElement>('input[type="file"]:not([webkitdirectory])')!;
    const fileClick = vi.spyOn(files, "click").mockImplementation(() => {});
    const clicked = vi.spyOn(picker!, "click").mockImplementation(() => {});
    await act(async () => { container.querySelector<HTMLElement>("[data-bot-profile-add]")!.click(); });
    await flush();
    await act(async () => { document.querySelector<HTMLElement>('[data-bot-profile-add-item="folder"]')!.click(); });
    expect(clicked).toHaveBeenCalledOnce();
    expect(fileClick).not.toHaveBeenCalled();
  });

  it("#3400: + Add opens described items (library, upload, command) that work with the arrows", async () => {
    await render();
    const section = container.querySelector("[data-skills-section]")!;
    const add = section.querySelector<HTMLButtonElement>("[data-bot-profile-add]")!;
    await act(async () => { add.focus(); add.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    await flush();
    const items = [...document.querySelectorAll<HTMLElement>("[data-bot-profile-add-item]")];
    // Folder selection needs its own native picker alongside the existing file picker.
    expect(items.map((item) => item.getAttribute("data-bot-profile-add-item"))).toEqual(["library", "upload", "folder", "command"]);
    for (const item of items) expect(item.querySelector("[data-bot-profile-add-description]")?.textContent?.trim()).toBeTruthy();
    expect(document.activeElement).toBe(items[0]);
    await act(async () => { items[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    expect(document.activeElement).toBe(items[1]);
    // From the library lists what the library still offers, each with its Add
    await act(async () => { items[0]!.click(); });
    await flush();
    const offered = container.querySelector('[data-skills-library-item="invoice-check"]');
    expect(offered?.querySelector("[data-skills-add]")).not.toBeNull();
  });

  it("shows available places without a search box when both lists are empty", async () => {
    skillsAnswer = { remaining: 30, skills: [], staged: [], library: [], assignedSkills: [] };
    await render();
    expect(container.textContent).toContain("30 more skills");
    expect(container.querySelector('input[type="search"]')).toBeNull();
  });

  it("#3400: no skill is one row with a title, a grey line and + Add; 'already assigned' only when the library has skills", async () => {
    skillsAnswer = { skills: [], staged: [], library: [], assignedSkills: [] };
    await render();
    const card = container.querySelector("[data-skills-section] [data-settings-surface]")!;
    const empty = card.querySelector<HTMLElement>("[data-skills-empty]")!;
    expect(empty.textContent).toContain("No skills yet");
    expect(empty.querySelector("[data-bot-profile-add]")).not.toBeNull();
    expect(container.querySelectorAll("[data-bot-profile-add]")).toHaveLength(1);
    expect(card.textContent).not.toContain("No installed skills yet.");
    expect(card.textContent).not.toContain("already assigned");

    act(() => root.unmount());
    root = createRoot(container);
    skillsAnswer = { skills: [{ name: "invoice-check", description: "Checks an invoice.", enabled: true, source: "", warnings: [], origin: "library" }], staged: [], library: [], assignedSkills: ["invoice-check"] };
    await render();
    expect(container.querySelector("[data-skills-section] [data-settings-surface]")!.textContent).toContain("already assigned");
  });

  // #4104: the owner, "make sure to only show like 3 or 4 skill and add a show more".
  const skill = (name: string, extra: Record<string, unknown> = {}) => ({ name, description: `Does ${name}.`, enabled: true, source: "", warnings: [], origin: "private", ...extra });
  const many = (count: number) => Array.from({ length: count }, (_, index) => skill(`skill-${index + 1}`));
  const skillsCard = () => container.querySelector<HTMLElement>("[data-skills-section] [data-settings-surface]")!;
  const shownSkills = () => [...skillsCard().querySelectorAll("[data-skill-row]")].map((row) => row.getAttribute("data-skill-row"));

  it("#4104: nine skills show the first four, then Show 5 more that opens in place and folds back", async () => {
    skillsAnswer = { skills: many(9), staged: [], library: [], assignedSkills: [] };
    await render();
    expect(shownSkills()).toEqual(["skill-1", "skill-2", "skill-3", "skill-4"]);
    // the Learn from use row stays at the top of the card
    const card = skillsCard();
    const more = card.querySelector<HTMLButtonElement>("[data-skills-fold]")!;
    expect(more.tagName).toBe("BUTTON");
    expect(more.textContent).toBe("Show 5 more");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(more.getAttribute("data-skills-fold")).toBe("more");
    await act(async () => { more.click(); });
    expect(shownSkills()).toHaveLength(9);
    const less = card.querySelector<HTMLButtonElement>("[data-skills-fold]")!;
    expect(less.textContent).toBe("Show less");
    expect(less.getAttribute("aria-expanded")).toBe("true");
    // the control follows the last skill
    expect(card.querySelector('[data-skill-row="skill-9"]')!.compareDocumentPosition(less) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => { less.click(); });
    expect(shownSkills()).toHaveLength(4);
    expect(container.querySelectorAll("[data-skills-section] [data-bot-profile-add]")).toHaveLength(1);
  });

  it("#4104: two or four skills show no control; French counts the hidden ones", async () => {
    skillsAnswer = { skills: many(2), staged: [], library: [], assignedSkills: [] };
    await render();
    expect(shownSkills()).toHaveLength(2);
    expect(skillsCard().querySelector("[data-skills-fold]")).toBeNull();

    act(() => root.unmount());
    root = createRoot(container);
    skillsAnswer = { skills: many(4), staged: [], library: [], assignedSkills: [] };
    await render();
    expect(shownSkills()).toHaveLength(4);
    expect(skillsCard().querySelector("[data-skills-fold]")).toBeNull();

    act(() => root.unmount());
    root = createRoot(container);
    setLocale("fr");
    skillsAnswer = { skills: many(6), staged: [], library: [], assignedSkills: [] };
    await render();
    expect(skillsCard().querySelector("[data-skills-fold]")?.textContent).toBe("Afficher 2 autres");
  });

  it("#4104: a blocked skill beyond the fourth is never hidden: it comes first, its short orange state on the row", async () => {
    const skills = many(9);
    skills[6] = skill("blocked-one", { enabled: false, warnings: ["stored SKILL.md changed after review - enablement is blocked"] });
    skillsAnswer = { skills, staged: [], library: [], assignedSkills: [] };
    await render();
    expect(shownSkills()).toEqual(["blocked-one", "skill-1", "skill-2", "skill-3"]);
    const blocked = skillsCard().querySelector<HTMLElement>('[data-skill-row="blocked-one"]')!;
    expect(blocked.querySelector("[data-skill-needs]")?.textContent).toBe("Needs review");
    expect(blocked.querySelector("[data-skill-needs]")?.className).toContain("text-warning");
    expect(skillsCard().querySelector("[data-skills-fold]")?.textContent).toBe("Show 5 more");
  });

  it("#4104: a skill just added stays in view though it lands beyond the fourth", async () => {
    skillsAnswer = { skills: many(5), staged: [], library: [{ name: "invoice-check", description: "Checks an invoice." }], assignedSkills: [] };
    await render();
    expect(shownSkills()).toEqual(["skill-1", "skill-2", "skill-3", "skill-4"]);
    const add = container.querySelector<HTMLButtonElement>("[data-skills-section] [data-bot-profile-add]")!;
    await act(async () => { add.focus(); add.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    await flush();
    await act(async () => { document.querySelector<HTMLElement>('[data-bot-profile-add-item="library"]')!.click(); });
    await flush();
    skillsAnswer = { skills: [...many(5), skill("invoice-check", { origin: "library" })], staged: [], library: [], assignedSkills: ["invoice-check"] };
    await act(async () => { container.querySelector<HTMLElement>('[data-skills-add="invoice-check"]')!.click(); });
    await flush();
    await flush();
    expect(shownSkills()).toContain("invoice-check");
    expect(shownSkills()).toHaveLength(4);
    expect(skillsCard().querySelector("[data-skills-fold]")?.textContent).toBe("Show 2 more");
  });
});
