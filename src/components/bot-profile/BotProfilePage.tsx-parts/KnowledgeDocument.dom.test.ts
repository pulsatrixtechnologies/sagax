// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { ConfirmProvider } from "@/components/ConfirmProvider";
import { UiCustomizeProvider, UiMovable, useUiCustomize, type UiCustomizeApi } from "@/components/ui-customize";
import { botProfileTabOrder } from "@/lib/ui-layout/bot-page-order";
import { KnowledgeDocument } from "./KnowledgeDocument";

vi.mock("../../markdown/MarkdownEditor", () => ({
  MarkdownEditor: ({ value, onChange }: { value: string; onChange: (text: string) => void }) =>
    createElement("textarea", { value, onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value) }),
}));

const doc = { text: "# Guide\n\n**Start**", path: "docs/guide.md", hash: "first", exists: true };
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
function mount(props: Partial<Parameters<typeof KnowledgeDocument>[0]> = {}) {
  setLocale("en");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(KnowledgeDocument, { doc, label: "Guide", load: "on-demand", ...props })));
}
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const button = (name: string) => Array.from(host.querySelectorAll("button")).find(b => b.textContent === name)!;
const click = async (name: string) => { await act(async () => button(name).click()); };
function type(text: string) {
  const field = host.querySelector("textarea")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("renders Markdown, path and frequency without edit controls for readers", () => {
  mount();
  expect(host.querySelector("strong")?.textContent).toBe("Start");
  expect(host.textContent).toContain(doc.path);
  expect(host.textContent).toContain("Opened when a task needs it");
  expect(host.querySelectorAll('p [aria-hidden="true"]').length).toBe(2);
  expect(button("Edit")).toBeUndefined();
});

it("leaves the inline heading to the file row", () => {
  mount();
  expect(host.textContent).not.toContain("Guide");
});

it("shows the last change under the pane title when known", () => {
  mount({ layout: "pane", changedAt: Date.now() - 86400000 });
  expect(host.querySelector("h2")?.nextElementSibling?.textContent).toBe("Changed yesterday");
});

it("cancels without writing and reads the canonical response after saving", async () => {
  const saved = { ...doc, text: "**Saved**", hash: "next" };
  const save = vi.fn(async () => ({ ok: true as const, doc: saved }));
  const accept = vi.fn();
  mount({ edit: { save, accept }, layout: "pane" });
  await click("Edit");
  type("discard");
  await click("Cancel");
  expect(save).not.toHaveBeenCalled();
  await click("Edit");
  expect(host.querySelector("textarea")?.value).toBe(doc.text);
  type("draft");
  await click("Save");
  expect(save).toHaveBeenCalledWith("draft", "first");
  expect(accept).toHaveBeenCalledWith(saved);
  expect(host.querySelector("textarea")).toBeNull();
});

it.each(["inline", "pane"] as const)("keeps exact excess next to Save only when over in %s", async layout => {
  mount({ layout, edit: { save: vi.fn(), accept: vi.fn() }, budget: { maxBytes: 4, maxLines: 1 } });
  await click("Edit");
  type("ééé");
  expect(button("Save").disabled).toBe(true);
  expect(host.querySelector('[role="alert"]')).toBeTruthy();
  const footer = button("Save").closest("footer");
  expect(footer?.textContent).toContain("2 B too long");
  type("a\nb");
  expect(footer?.textContent).toContain("1 line too long");
  expect(button("Save").disabled).toBe(true);
  type("éé");
  expect(footer?.querySelector("[role=alert]")).toBeNull();
  expect(footer?.textContent).toContain("4 B of 4 B");
  expect(button("Save").disabled).toBe(false);
});

it("counts effective rules as the server does", async () => {
  mount({ edit: { save: vi.fn(), accept: vi.fn() }, rules: true, budget: { maxBytes: 4, maxLines: 1 } });
  await click("Edit");
  type("<!-- ignored -->\nonly");
  expect(button("Save").disabled).toBe(false);
});

it("retains the draft through failure and checks the latest hash on overwrite", async () => {
  const save = vi.fn().mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ ok: false, conflict: true, current: "remote", currentHash: "second" })
    .mockResolvedValueOnce({ ok: false, conflict: true, current: "newest", currentHash: "third" });
  const accept = vi.fn();
  mount({ edit: { save, accept } });
  await click("Edit");
  type("mine");
  await click("Save");
  expect(host.querySelector('[role="alert"]')).toBeTruthy();
  expect(host.querySelector("textarea")?.value).toBe("mine");
  await click("Save");
  expect(button("Save").disabled).toBe(true);
  expect(document.activeElement).toBe(host.querySelector("[role=alert]"));
  expect(button("Reload its version").parentElement?.childElementCount).toBe(2);
  expect(button("Reload its version").parentElement).toBe(button("Save mine over it").parentElement);
  await click("Save mine over it");
  expect(save).toHaveBeenLastCalledWith("mine", "second");
  await click("Reload its version");
  expect(accept).toHaveBeenCalledWith({ ...doc, text: "newest", hash: "third" });
});

it("moves, hides and restores the reader with its Knowledge host in Customize", () => {
  let api: UiCustomizeApi;
  function Surface() {
    api = useUiCustomize();
    const list = botProfileTabOrder(api.draft.zones.botPage);
    return createElement("div", null, list.map(id => createElement(UiMovable, {
      key: id, zoneId: "botPage", id, list, inertContent: true,
      children: id === "tab:knowledge"
        ? createElement(KnowledgeDocument, { doc, label: "Guide", load: "on-demand" })
        : id,
    })));
  }
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(ConfirmProvider, null,
    createElement(UiCustomizeProvider, null, createElement(Surface)))));
  act(() => api.begin());
  const hide = () => host.querySelector<HTMLButtonElement>('[data-ui-movable-hide="tab:knowledge"]')!;
  const order = () => botProfileTabOrder(api.draft.zones.botPage).indexOf("tab:knowledge");
  const before = order();
  act(() => { hide().parentElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
  expect(order()).toBe(before - 1);
  act(() => hide().click());
  expect(host.textContent).not.toContain(doc.path);
  act(() => api.restore("botPage", "tab:knowledge"));
  expect(host.textContent).toContain(doc.path);
});
