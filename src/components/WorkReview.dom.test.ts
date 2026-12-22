// @vitest-environment happy-dom
// The work review sheet (#8717) lists what the main bot delivered in its
// conversation, opens a text to edit a copy, and keeps that copy until it is
// exported.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadFile } from "@/lib/chat-files";
import { setLocale } from "@/lib/i18n";
import type { Bot } from "@/state/store";
import { loadMarkdownEditorCore } from "./markdown/MarkdownEditor";
import { markdownEditorIn, markdownText, typeMarkdown } from "./markdown/markdown-editor-test-utils";

const file = (id: string, name: string, patch: Partial<ThreadFile> = {}): ThreadFile =>
  ({ id, name, path: "/files/" + name, messageId: id, at: Date.now(), source: "attachment", available: true, ...patch } as ThreadFile);
vi.mock("./bot-settings/FilesSection", async (importOriginal) => ({
  ...await importOriginal<typeof import("./bot-settings/FilesSection")>(),
  useThreadFiles: (bot: Bot) => ({ threadId: bot.threadId, error: false, reload: () => {}, files: bot.id !== "nova" ? [] : [
    file("guide", "Guide.md"),
    file("data", "Data.csv", { at: 2 }), file("demo", "Demo.py", { at: 1 }),
    file("input", "Input.md", { source: "sent" as ThreadFile["source"] }), file("missing", "Missing.md", { available: false }),
  ] }),
}));

const { WorkReview } = await import("./WorkReview");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = (id: string): Bot => ({ id, threadId: `t-${id}`, name: "Nova", title: "", messages: [] } as unknown as Bot);
const ORIGINAL = "# Guide\n**Start** [here](https://example.com)";
let root: Root;
let container: HTMLDivElement;
const close = vi.fn();
const drafts = new Map<string, string>();
const draw = (of?: Bot) => act(async () => { root.render(createElement(WorkReview, { bot: of, drafts, onClose: close })); });

// The editor is its own chunk, and a plain textarea stands in until it
// arrives. Loaded first, so the field never changes under a test.
beforeAll(async () => { await loadMarkdownEditorCore(); });
beforeEach(async () => {
  setLocale("en");
  drafts.clear();
  close.mockClear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(ORIGINAL)));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.unstubAllGlobals();
});

describe("the work review sheet", () => {
  it("lists only what the bot delivered, the newest first and ready to review", async () => {
    await draw(bot("nova"));
    expect(container.querySelector("h2")?.textContent).toBe("Guide");
    expect(container.textContent).not.toMatch(/Input|Missing/);
    expect([...container.querySelectorAll("a")].map((link) => link.download).sort()).toEqual(["Data.csv", "Demo.py"]);
    expect(container.querySelector("button.bg-accent")?.textContent).toBe("Review and edit");
  });

  it("says so when nothing was delivered", async () => {
    await draw(bot("atlas"));
    expect(container.textContent).toContain("Files delivered");
  });

  it("keeps edits across Escape and Close, gives the focus back and exports the edited copy", async () => {
    await draw(bot("nova"));
    const open = () => container.querySelector<HTMLButtonElement>("button.bg-accent")!;
    const field = () => markdownEditorIn(container);
    const origin = open();
    await act(async () => origin.click());
    expect(document.activeElement).toBe(await field());
    const revised = ORIGINAL + "\nUpdated";
    await act(async () => typeMarkdown(await field(), revised));
    await act(async () => { (await field()).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    // Escape leaves the text, never the sheet
    expect(close).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(origin);
    await act(async () => open().click());
    expect(markdownText(await field())).toBe(revised);
    await act(async () => container.querySelector<HTMLButtonElement>(".ui-button")!.click());
    expect(document.activeElement).toBe(origin);
    await act(async () => open().click());
    const blob = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:copy");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    try {
      await act(async () => open().click());
      expect(await (blob.mock.calls[0]![0] as Blob).text()).toBe(revised);
      expect(click.mock.instances[0]).toMatchObject({ download: "Guide.md" });
    } finally {
      blob.mockRestore();
      click.mockRestore();
    }
  });
});
