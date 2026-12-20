// @vitest-environment happy-dom
import { act, createElement as h, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { MemorySection } from "./MemorySection";

const { read, save, typed } = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn(), typed: { current: "" } }));
vi.mock("@/lib/memory", async (original) => ({
  ...await original<typeof import("@/lib/memory")>(),
  fetchMemoryOverview: async () => ({ topics: [] }),
  fetchMemoryJournal: async () => [],
  fetchUpkeepStatus: async () => null,
  fetchMemoryDoc: read,
  saveMemoryDoc: save,
}));
vi.mock("@/state/store-selector", () => ({ useStoreFields: () => ({ config: {} }), useStoreDispatch: () => vi.fn() }));
vi.mock("./AdvancedFold", () => ({ AdvancedFold: () => null }));
vi.mock("../settings/DeveloperLink", () => ({ DeveloperLink: () => null }));
vi.mock("./PanelPage", () => ({ PanelPage: ({ children, footer }: React.PropsWithChildren<{ footer: React.ReactNode }>) => h(Fragment, null, children, h("footer", null, footer)) }));
vi.mock("../markdown/MarkdownEditor", () => ({
  MarkdownEditor: ({ value, onChange }: { value: string; onChange: (value: string) => void }) =>
    h(Fragment, null,
      h("button", { "data-doc": "", onClick: () => onChange(value) }, value),
      h("button", { "data-type": "", onClick: () => onChange(typed.current) }, "type")),
}));

it("keeps the newest read and skips a save of already stored text", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const doc = { path: "MEMORY.md", hash: "current", text: "current", exists: true };
  let finish!: () => void;
  read.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ ...doc, text: "old" }); }))
    .mockResolvedValue(doc);
  try {
    await act(async () => root.render(h(MemorySection, { bot: { id: "demo" } as Bot, onToggle: vi.fn() })));
    const button = [...host.querySelectorAll("button")].find((item) => item.textContent.includes("MEMORY.md"))!;
    await act(async () => button.click());
    await act(async () => button.click());
    await act(async () => finish());
    const editor = host.querySelector<HTMLButtonElement>("[data-doc]")!;
    expect.soft(editor.textContent).toBe("current");
    await act(async () => editor.click());
    expect(host.querySelector<HTMLButtonElement>("footer button:last-child")?.disabled).toBe(true);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("drops a clean Save click without a conflict before any server call", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  save.mockClear();
  const host = document.createElement("div");
  const root = createRoot(host);
  const doc = { path: "MEMORY.md", hash: "current", text: "current", exists: true };
  read.mockResolvedValue(doc);
  save.mockResolvedValue({ ok: true, doc, overview: { topics: [] } });
  try {
    await act(async () => root.render(h(MemorySection, { bot: { id: "demo" } as Bot, onToggle: vi.fn() })));
    const open = [...host.querySelectorAll("button")].find((item) => item.textContent.includes("MEMORY.md"))!;
    await act(async () => open.click());
    const saveButton = () => host.querySelector<HTMLButtonElement>("footer button:last-child")!;
    expect(saveButton().disabled).toBe(true);
    // React's event gate keeps a clean Save unreachable through the UI; call
    // the wired handler directly, as any caller would, and the guard in
    // save() must drop it without any server call.
    const propsKey = Object.keys(saveButton()).find((key) => key.startsWith("__reactProps$"))!;
    await act(async () => {
      (saveButton() as unknown as Record<string, { onClick?: () => void }>)[propsKey].onClick?.();
    });
    expect(save).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("overwrites the server copy from an open conflict even on stored text", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const doc = { path: "MEMORY.md", hash: "mine", text: "mine", exists: true };
  read.mockResolvedValue(doc);
  save.mockResolvedValueOnce({ ok: false, current: "theirs", currentHash: "theirs-hash" })
    .mockResolvedValueOnce({ ok: true, doc, overview: { topics: [] } });
  typed.current = "edited";
  try {
    await act(async () => root.render(h(MemorySection, { bot: { id: "demo" } as Bot, onToggle: vi.fn() })));
    const open = [...host.querySelectorAll("button")].find((item) => item.textContent.includes("MEMORY.md"))!;
    await act(async () => open.click());
    await act(async () => host.querySelector<HTMLElement>("[data-type]")!.click());
    const saveButton = () => host.querySelector<HTMLButtonElement>("footer button:last-child")!;
    await act(async () => saveButton().click());
    typed.current = "mine";
    await act(async () => host.querySelector<HTMLElement>("[data-type]")!.click());
    expect(saveButton().disabled).toBe(true);
    const overwrite = [...host.querySelectorAll("button")].find((item) => item.textContent === "Overwrite with mine")!;
    await act(async () => overwrite.click());
    expect(save.mock.calls.map((entry) => entry.slice(1))).toEqual([
      ["MEMORY.md", "edited", "mine"],
      ["MEMORY.md", "mine", "theirs-hash"],
    ]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
