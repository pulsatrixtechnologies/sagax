// @vitest-environment happy-dom
import { act, createElement as h, Fragment } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Bot } from "@/state/store";
import { MemorySection } from "./MemorySection";

const { read, save } = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn() }));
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
    h("button", { "data-doc": "", onClick: () => onChange(value) }, value),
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
