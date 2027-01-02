// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { defaultUiLayout, resetUiLayoutStoreForTests, setUiLayout } from "@/lib/ui-layout/preference";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
import { chatAccent } from "@/lib/chat-accent";
import { chooseSkin } from "@/lib/skins";
import { api } from "@/state/store";
import { ApprovalRulesSections, unsetApprovalMode } from "./ApprovalRulesSections";
import { SettingsChoiceBlocks } from "./SettingsChoiceBlocks";
import { AppearanceThemeRows } from "./AppearanceSettings";
import { ConfirmDialogCard } from "../ConfirmDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const store = vi.hoisted(() => ({ config: null as object | null }));
vi.mock("@/state/store", () => ({ api: vi.fn(), useStoreOptional: () => store.config && { state: { bots: [], config: store.config } } }));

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

it("lets each inline Add rule button wrap below its explanation in narrow settings", async () => {
  vi.mocked(api).mockImplementation(async (path) => path.endsWith("/default") ? { mode: null } : { rules: [] });
  const root = mount();
  try {
    await act(async () => root.render(createElement(ApprovalRulesSections)));
    const headers = host.querySelectorAll("[data-exception-head]");
    expect(headers).toHaveLength(3);
    for (const header of headers) {
      expect(header.querySelector("[data-add-rule]")).not.toBeNull();
      expect(header.classList.contains("flex-wrap")).toBe(true);
      expect(header.querySelector("h4")?.parentElement?.classList.contains("basis-[240px]")).toBe(true);
    }
  } finally { act(() => root.unmount()); }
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

const appearanceRow = (id: string) => host.querySelector(`[data-settings-row="${id}"]`)!;
const pill = (id: string) => appearanceRow(id).querySelector<HTMLButtonElement>("button")!;
/** Opens a row's menu, reads its options in order, and picks one when asked. */
function menu(id: string, pick?: string) {
  act(() => pill(id).click());
  const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  const read = options.map(option => ({ text: option.textContent, on: option.getAttribute("aria-selected") === "true" }));
  act(() => (pick ? options.find(option => option.textContent === pick)! : pill(id)).click());
  return read;
}

it("draws theme, message accent and app accent as rows, in the reference's order and words", () => {
  chooseSkin("reference-light", false);
  document.documentElement.style.setProperty("--skin-accent-black", "#1c1c1c");
  document.body.append(host);
  const root = mount();
  try {
    act(() => root.render(createElement(AppearanceThemeRows)));
    expect([...host.querySelectorAll("[data-settings-row]")].map(row => row.getAttribute("data-settings-row")))
      .toEqual(["skinMode", "chatAccent", "botAccent"]);
    // no tile: every choice is a row with its name in sight and one menu
    expect(host.querySelector("input, legend")).toBeNull();
    const names = ["skinMode", "chatAccent", "botAccent"].map(id =>
      host.ownerDocument.getElementById(appearanceRow(id).getAttribute("aria-labelledby")!)!.textContent);
    expect(names[0]).toBe("Theme");
    expect(names[1]).toContain("Accent for your messages");
    expect(names[2]).toBe("App accent");
    // A skin someone picked stays on that scheme. Follow system is the other case.
    expect(menu("skinMode", "Follow system")).toEqual([
      { text: "Follow system", on: false }, { text: "Light", on: true }, { text: "Dark", on: false },
    ]);
    expect(pill("skinMode").textContent).toBe("Follow system");
    expect(menu("chatAccent", "Black")).toEqual([{ text: "Black", on: false }, { text: "Bot color", on: true }]);
    expect(pill("chatAccent").textContent).toBe("Black");
    // the app's own accent did not follow the messages'
    expect(pill("botAccent").textContent).toBe("Theme color");
  } finally { act(() => { chatAccent.set("bot"); root.unmount(); }); host.remove(); }
});

it("shows Follow system on the theme row when nobody has chosen a mode", () => {
  localStorage.removeItem("omb-skin");
  localStorage.removeItem("omb-skin-mode");
  localStorage.removeItem("omb-skin-tint");
  localStorage.removeItem("omb-skin-variants");
  document.documentElement.removeAttribute("data-skin");
  document.documentElement.removeAttribute("data-skin-tint");
  const root = mount();
  try {
    act(() => root.render(createElement(AppearanceThemeRows)));
    expect(pill("skinMode").textContent).toBe("Follow system");
  } finally { act(() => root.unmount()); }
});

it.each(["sagax", "claude", "dots"] as const)("keeps the words and the order of the %s layout", (layoutId) => {
  chooseSkin("reference-light", false);
  document.body.append(host);
  const root = mount();
  interfaceLayoutChoice.set(layoutId);
  try {
    act(() => root.render(createElement(AppearanceThemeRows)));
    expect([...host.querySelectorAll("[data-settings-row]")].map(row => row.getAttribute("aria-labelledby"))
      .map(id => document.getElementById(id!)!.textContent)).toEqual(["Mode", "Accent"]);
    expect(menu("skinMode").map(option => option.text)).toEqual(["Light", "Dark", "Auto (follow the system)"]);
  } finally { act(() => root.unmount()); host.remove(); }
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

it("marks the review mode that applies until one is chosen", async () => {
  vi.mocked(api).mockImplementation(async (path, init) => path.endsWith("/default")
    ? { mode: init?.method === "PUT" ? "full" : null } : { rules: [] });
  store.config = { membership: { authority: "local", pairingCodes: true }, signIn: { admins: [], members: [] } };
  const root = mount();
  try {
    await act(async () => root.render(createElement(ApprovalRulesSections)));
    const marks = () => [...host.querySelectorAll("[data-mode-applied]")].map(mark => mark.closest("label")!.querySelector("input")!.value);
    expect(marks()).toEqual(["full"]);
    // applied, not chosen: it can still be chosen
    expect(host.querySelector("input:checked")).toBeNull();
    await act(async () => host.querySelector<HTMLInputElement>('input[value="full"]')!.click());
    expect(marks()).toEqual([]);
    expect(host.querySelector<HTMLInputElement>("input:checked")!.value).toBe("full");
  } finally { store.config = null; act(() => root.unmount()); }
});

it("names the review mode that applies on the closed select too, with no option chosen", async () => {
  vi.mocked(api).mockImplementation(async (path) => path.endsWith("/default") ? { mode: null } : { rules: [] });
  const root = mount();
  interfaceLayoutChoice.set("sagax");
  try {
    await act(async () => root.render(createElement(ApprovalRulesSections)));
    const select = () => host.querySelector("[data-approval-mode] button")!;
    expect(select().textContent).toBe("Choose a default");
    store.config = { membership: { authority: "local", pairingCodes: true }, signIn: { admins: [], members: [] } };
    await act(async () => root.render(createElement(ApprovalRulesSections, { key: "known" })));
    expect(select().textContent).toBe("Full access · Default");
    expect(host.querySelector("[data-approval-mode] p")!.textContent).toContain("can act without asking");
  } finally { store.config = null; act(() => root.unmount()); }
});

it("reads the unset review mode from the kind of server", () => {
  const local = { authority: "local" as const, pairingCodes: false };
  expect(unsetApprovalMode(null)).toBeUndefined();
  expect(unsetApprovalMode({ membership: { ...local, pairingCodes: true } })).toBe("full");
  expect(unsetApprovalMode({ membership: local })).toBe("auto");
  expect(unsetApprovalMode({ membership: local, newBotDefaults: { profile: { approvalMode: "ask" } } })).toBe("ask");
  expect(unsetApprovalMode({ membership: local, signIn: { admins: [], members: [] } })).toBe("ask");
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

it.each(["accountEmail", "usageBreakdown", "planFigures"] as const)("keeps both %s controls independently hideable", (zoneId) => {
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

it("moves the global limit beside the other server controls and hides it independently", () => {
  const root = mount();
  try {
    const layout = defaultUiLayout();
    const items = { global: "limit", turns: "room", calls: "calls" };
    for (const hidden of [false, true]) {
      layout.zones.botLimits = hidden
        ? { order: ["turns", "calls"], hidden: ["global"] }
        : { order: ["turns", "global", "calls"], hidden: [] };
      act(() => {
        setUiLayout(layout);
        root.render(createElement(SettingsChoiceBlocks, { zoneId: "botLimits", items }));
      });
      expect(host.textContent).toBe(hidden ? "roomcalls" : "roomlimitcalls");
    }
  } finally { act(() => root.unmount()); resetUiLayoutStoreForTests(); }
});

it("moves automatic replies above the timeout and hides them independently", () => {
  const root = mount();
  try {
    const layout = defaultUiLayout();
    const items = { turns: "Time", replies: "Replies", calls: "Calls" };
    for (const hide of [false, true]) {
      layout.zones.botLimits = hide
        ? { order: ["turns", "calls"], hidden: ["replies"] }
        : { order: ["replies", "turns", "calls"], hidden: [] };
      act(() => {
        setUiLayout(layout);
        root.render(createElement(SettingsChoiceBlocks, { zoneId: "botLimits", items }));
      });
      expect(host.textContent).toBe(hide ? "TimeCalls" : "RepliesTimeCalls");
    }
  } finally { act(() => root.unmount()); resetUiLayoutStoreForTests(); }
});
