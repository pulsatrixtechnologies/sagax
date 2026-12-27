// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { defaultUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { chooseSkin } from "@/lib/skins";
import { api } from "@/state/store";
import { ApprovalRulesSections } from "./ApprovalRulesSections";
import { SettingsChoiceBlocks } from "./SettingsChoiceBlocks";
import { AppearanceThemeRows } from "./AppearanceSettings";
import { ConfirmDialogCard } from "../ConfirmDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/state/store", () => ({ api: vi.fn(), useStoreOptional: () => null }));

const host = document.createElement("div");
function mount() {
  interfaceLayoutChoice.set("grok");
  return createRoot(host);
}
afterEach(() => {
  interfaceLayoutChoice.set("sagax");
  document.documentElement.style.removeProperty("--skin-accent-black");
  document.documentElement.removeAttribute("data-skin");
});

it("shows an unset review mode and saves a checked choice", async () => {
  vi.mocked(api).mockImplementation(async (path, init) => path.endsWith("/default")
    ? { mode: init?.method === "PUT" ? "auto" : null } : { rules: [] });
  const root = mount();
  try {
    await act(async () => root.render(createElement(ApprovalRulesSections)));
    const choices = host.querySelectorAll<HTMLInputElement>("[data-approval-mode] input");
    expect(choices).toHaveLength(3);
    expect(host.textContent).toContain("Choose a default");
    expect(host.querySelector("input:checked")).toBeNull();
    await act(async () => choices[1]!.click());
    expect(choices[1]!.checked).toBe(true);
    expect(api).toHaveBeenCalledWith("/api/approval-rules/default", { method: "PUT", body: '{"mode":"auto"}' });
    expect(host.querySelectorAll("[data-exception-head] [data-add-rule]")).toHaveLength(3);
  } finally { act(() => root.unmount()); }
});

it("places both appearance choices before the separate app accent", () => {
  chooseSkin("reference-light", false);
  document.documentElement.style.setProperty("--skin-accent-black", "#1c1c1c");
  const root = mount();
  try {
    act(() => root.render(createElement(AppearanceThemeRows)));
    expect([...host.querySelectorAll("input")].map(input => input.value)).toEqual(["auto", "light", "dark", "black", "bot"]);
    expect(host.querySelector('[data-settings-row="botAccent"]')).toBeTruthy();
    // A skin someone picked stays on that scheme. System is the other case.
    expect(host.querySelector<HTMLInputElement>('input[value="light"]')!.checked).toBe(true);
    const system = host.querySelector<HTMLInputElement>('input[value="auto"]')!;
    expect(system.checked).toBe(false);
    act(() => system.click());
    expect(system.checked).toBe(true);
  } finally { act(() => root.unmount()); }
});

it("shows System on the mode tiles when nobody has chosen a mode", () => {
  localStorage.removeItem("omb-skin");
  localStorage.removeItem("omb-skin-mode");
  localStorage.removeItem("omb-skin-tint");
  localStorage.removeItem("omb-skin-variants");
  document.documentElement.removeAttribute("data-skin");
  document.documentElement.removeAttribute("data-skin-tint");
  const root = mount();
  try {
    act(() => root.render(createElement(AppearanceThemeRows)));
    const row = host.querySelector('[data-settings-row="skinMode"]')!;
    expect(row.querySelector<HTMLInputElement>('input[value="auto"]')!.checked).toBe(true);
    expect(row.querySelector<HTMLInputElement>('input[value="light"]')!.checked).toBe(false);
    expect(row.querySelector<HTMLInputElement>('input[value="dark"]')!.checked).toBe(false);
  } finally { act(() => root.unmount()); }
});

it("uses equal confirmation columns and keeps destructive actions red", () => {
  const root = mount();
  try {
    act(() => root.render(createElement(ConfirmDialogCard, { open: true, title: "Delete?", confirmLabel: "Delete", onConfirm: vi.fn(), onCancel: vi.fn() })));
    const action = host.querySelector("[data-confirm-action]")!;
    expect(action.parentElement!.classList.contains("grid-cols-2")).toBe(true);
    expect(action.classList.contains("bg-danger")).toBe(true);
  } finally { act(() => root.unmount()); }
});

it("previews review modes without saving until confirmed and keeps focus", async () => {
  const writes: string[] = [];
  vi.mocked(api).mockImplementation(async (path, init) => {
    if (!path.endsWith("/default")) return { rules: [] };
    if (init?.method !== "PUT") return { mode: "ask" };
    const { mode } = JSON.parse(String(init.body));
    writes.push(mode);
    return { mode };
  });
  document.body.append(host);
  const root = mount();
  try {
    await act(async () => root.render(createElement(ApprovalRulesSections)));
    const [ask, auto, full] = host.querySelectorAll<HTMLInputElement>("[data-approval-mode] input");
    const press = async (key: string) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      await act(async () => { document.activeElement!.dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(true);
    };
    ask!.focus();
    await press("ArrowUp");
    expect(document.activeElement).toBe(full);
    expect(ask!.checked).toBe(true);
    await press("ArrowDown");
    expect(document.activeElement).toBe(ask);
    await press("ArrowRight");
    await press("ArrowLeft");
    await press("ArrowDown");
    expect(document.activeElement).toBe(auto);
    expect(writes).toEqual([]);
    await press("Enter");
    expect(writes).toEqual(["auto"]);
    expect(auto!.checked).toBe(true);
    expect(document.activeElement).toBe(auto);
  } finally { act(() => root.unmount()); host.remove(); }
});

it("insets the review rows and separates adjacent choices", async () => {
  vi.mocked(api).mockResolvedValue({ mode: "ask", rules: [] });
  const root = mount();
  try {
    await act(async () => root.render(createElement(ApprovalRulesSections)));
    const rows = host.querySelectorAll("[data-approval-mode] label");
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row.classList.contains("px-3")).toBe(true);
    expect(rows[1]!.classList.contains("border-t")).toBe(true);
  } finally { act(() => root.unmount()); }
});

it("fills the selected preview and puts captions below without a check", () => {
  chooseSkin("reference-light", false);
  document.documentElement.style.setProperty("--skin-accent-black", "#1c1c1c");
  const root = mount();
  try {
    act(() => root.render(createElement(AppearanceThemeRows)));
    for (const id of ["skinMode", "chatAccent"]) {
      const group = host.querySelector(`[data-settings-row="${id}"]`)!;
      expect(group.querySelector(".lucide-check")).toBeNull();
      expect(group.querySelector("input:checked + .bg-selected")).toBeTruthy();
      for (const label of group.querySelectorAll("label")) {
        expect(label.querySelector("input + span + span")?.textContent).toBeTruthy();
      }
    }
  } finally { act(() => root.unmount()); }
});

it("honors saved order and visibility without changing review permissions", async () => {
  chooseSkin("reference-light", false);
  document.documentElement.style.setProperty("--skin-accent-black", "#1c1c1c");
  vi.mocked(api).mockResolvedValue({ mode: "ask", rules: [] });
  const root = mount();
  try {
    const layout = defaultUiLayout();
    layout.zones.appearanceChoices = { order: ["chatAccent", "skinMode"], hidden: ["botAccent"] };
    layout.zones.reviewChoices = { order: ["exceptions"], hidden: ["reviewMode"] };
    setUiLayout(layout);
    await act(async () => root.render(createElement("div", null,
      createElement(AppearanceThemeRows), createElement(ApprovalRulesSections))));
    expect([...host.querySelectorAll("[data-settings-row]")].map(row => row.getAttribute("data-settings-row")))
      .toEqual(["chatAccent", "skinMode"]);
    expect(host.querySelector("[data-approval-mode]")).toBeNull();
    expect(host.querySelectorAll("[data-add-rule]")).toHaveLength(3);
  } finally { act(() => root.unmount()); resetUiLayoutStoreForTests(); }
});

it.each(["grok", "sagax", "claude", "dots"] as const)("leaves Escape to Settings from the review control in the %s layout", async (layoutId) => {
  vi.mocked(api).mockImplementation(async (path, init) => !path.endsWith("/default")
    ? { rules: [] } : { mode: init?.method === "PUT" ? "auto" : "ask" });
  document.body.append(host);
  const root = mount();
  interfaceLayoutChoice.set(layoutId);
  const reached = vi.fn((event: KeyboardEvent) => event.defaultPrevented);
  window.addEventListener("keydown", reached);
  try {
    await act(async () => root.render(createElement(ApprovalRulesSections)));
    const escape = async () => {
      reached.mockClear();
      await act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(reached).toHaveBeenCalledOnce();
      expect(reached.mock.results[0]!.value).toBe(false);
    };
    const radios = host.querySelectorAll<HTMLInputElement>("[data-approval-mode] input");
    expect(radios).toHaveLength(layoutId === "grok" ? 3 : 0);
    const control = radios[0] ?? host.querySelector<HTMLButtonElement>("[data-approval-mode] button")!;
    control.focus();
    await escape();
    if (radios[1]) {
      await act(async () => radios[1]!.click());
      radios[1].focus();
      await escape();
    }
  } finally { window.removeEventListener("keydown", reached); act(() => root.unmount()); host.remove(); }
});

it.each(["accountEmail", "usageBreakdown"] as const)("keeps both %s controls independently hideable", (zoneId) => {
  const root = mount();
  try {
    const layout = defaultUiLayout();
    const ids = layout.zones[zoneId].order;
    expect(ids).toHaveLength(2);
    const items = Object.fromEntries(ids.map(id => [id, id]));
    for (const hidden of ids) {
      const order = ids.filter(id => id !== hidden);
      layout.zones[zoneId] = { order, hidden: [hidden] };
      act(() => {
        setUiLayout(layout);
        root.render(createElement(SettingsChoiceBlocks, { zoneId, items }));
      });
      expect(host.textContent).toBe(order[0]);
    }
  } finally { act(() => root.unmount()); resetUiLayoutStoreForTests(); }
});
