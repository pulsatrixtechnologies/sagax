// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { chooseSkin } from "@/lib/skins";
import { api } from "@/state/store";
import { ApprovalRulesSections } from "./ApprovalRulesSections";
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
    const system = host.querySelector<HTMLInputElement>('input[value="auto"]')!;
    act(() => system.click());
    expect(system.checked).toBe(true);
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
