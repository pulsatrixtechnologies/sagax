// @vitest-environment happy-dom
// #10003: the work review shows a plain field while the full editor chunk
// loads. Typing there and then loading the editor keeps the text, but the
// caret used to go back to the start, so the next keystrokes landed before
// what was already typed.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadFile } from "@/lib/chat-files";
import { setLocale } from "@/lib/i18n";
import type { Bot } from "@/state/store";
import { markdownText } from "./markdown/markdown-editor-test-utils";

// The chunk resolves only when the test lets it, so the plain field is the
// one on screen while the person types.
const { gate, release } = vi.hoisted(() => {
  let open!: () => void;
  const held = new Promise<void>((resolve) => { open = resolve; });
  return { gate: held, release: open };
});
vi.mock("./markdown/MarkdownEditorCore", async (importOriginal) => {
  const core = await importOriginal<typeof import("./markdown/MarkdownEditorCore")>();
  await gate;
  return core;
});

const { WorkReview } = await import("./WorkReview");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const file = { id: "guide", name: "Guide.md", path: "/files/Guide.md", messageId: "guide", at: Date.now(), source: "attachment", available: true } as ThreadFile;
const bot = { id: "nova", threadId: "t-nova", name: "Nova", title: "", messages: [] } as unknown as Bot;
vi.mock("./bot-settings/FilesSection", async (importOriginal) => ({
  ...await importOriginal<typeof import("./bot-settings/FilesSection")>(),
  useThreadFiles: () => ({ threadId: "t-nova", error: false, reload: () => {}, files: [file] }),
}));

const ORIGINAL = "# Guide\n**Start** [here](https://example.com)";
let root: Root;
let container: HTMLDivElement;
const drafts = new Map<string, string>();

const setText = (field: HTMLTextAreaElement, text: string, from: number, to: number) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(field, text);
    field.setSelectionRange(from, to);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  // React writes the value back, which moves the caret; put it where the
  // person left it, as a keystroke would
  act(() => { field.setSelectionRange(from, to); });
};

beforeEach(async () => {
  setLocale("en");
  drafts.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(ORIGINAL)));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root.render(createElement(WorkReview, { bot, drafts, onClose: () => {} })); });
  await act(async () => { container.querySelector<HTMLButtonElement>("button.bg-accent")!.click(); });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.unstubAllGlobals();
});

describe("the work review while the editor loads", () => {
  it("keeps the caret where the person left it when the full editor arrives", async () => {
    const field = container.querySelector<HTMLTextAreaElement>("textarea.markdown-editor-fallback")!;
    expect(field).toBeTruthy();
    const typed = ORIGINAL + " typed";
    setText(field, typed, typed.length, typed.length);
    expect([...drafts.values()]).toEqual([ORIGINAL + " typed"]);

    await act(async () => { release(); });
    const content = await (async () => {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const found = container.querySelector<HTMLElement>(".cm-content");
        if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error("no editor mounted");
    })();
    expect(markdownText(content)).toBe(typed);
    const view = EditorView.findFromDOM(content)!;
    // typing on goes after what is already there, at the caret
    expect(view.state.selection.main.from).toBe(typed.length);
    flushSync(() => view.dispatch({ changes: { from: view.state.selection.main.from, insert: "!" }, userEvent: "input.type" }));
    expect(markdownText(content)).toBe(typed + "!");
  });
});
