// @vitest-environment happy-dom
// M-20261224-016: wherever the person's rules are listed, an Always allow kept in the app says whether it also answers
// what comes by email or by text, off until they turn it on.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { api } from "@/state/store";
import { OwnerPermissionsCard, type OwnerRuleRow } from "../bot-settings/OwnerPermissionsCard";
import { CustomRulesCard } from "../bot-settings/CustomRulesCard";
import { ApprovalRulesSections } from "./ApprovalRulesSections";
import { MyApprovalRules } from "./MyApprovalRules";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RULE: OwnerRuleRow = { id: "rule-1", botId: "bot-1", tool: "parcels__write_file", scope: {}, behavior: "allow", description: "Change files" };
vi.mock("@/lib/perspicax-org", async (original) => ({
  ...await original<typeof import("@/lib/perspicax-org")>(),
  usePerspicaxOrg: () => rows.organization ? {} : null,
}));
const rows = vi.hoisted(() => ({ organization: false, rules: [] as unknown[], refuse: false }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(async (path: string, init?: { method?: string; body?: string }) => {
    if (init?.method !== "PATCH") return path.includes("default") ? { mode: null } : { rules: rows.rules };
    if (rows.refuse) throw new Error("no");
    const id = path.split("/").at(-1);
    rows.rules = rows.rules.map((rule: any) => (rule.id === id ? { ...rule, ...JSON.parse(init.body!), outside: JSON.parse(init.body!).outside || undefined } : rule));
    return { rule: rows.rules.find((rule: any) => rule.id === id) };
  }),
}));
vi.mock("@/state/store-selector", async (importOriginal) => ({ ...await importOriginal<typeof import("@/state/store-selector")>(), useStoreFields: () => ({ bots: [] }) }));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { setLocale("en"); rows.organization = false; rows.refuse = false; vi.mocked(api).mockClear(); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const LISTS: Array<[string, () => Promise<void>]> = [
  ["Settings > Permissions", async () => { await act(async () => root.render(createElement(ApprovalRulesSections))); }],
  ["Settings > Security", async () => {
    await act(async () => root.render(createElement(MyApprovalRules)));
    await act(async () => host.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click());
  }],
  ["the bot's panel", async () => { await act(async () => root.render(createElement(OwnerPermissionsCard, { bot: { id: "bot-1", name: "Cora" } }))); }],
];
const switches = () => [...host.querySelectorAll<HTMLButtonElement>("[data-rule-outside] [role=switch]")];

it.each(LISTS)("%s: off, turned on, then off again", async (_name, shows) => {
  rows.rules = [RULE];
  await shows();
  expect(host.textContent).toContain("Also for requests by email, by text or from an authorized application");
  expect(switches().map((one) => one.getAttribute("aria-checked"))).toEqual(["false"]);
  for (const outside of [true, false]) {
    await act(async () => switches()[0]!.click());
    expect(vi.mocked(api).mock.calls.filter(([, init]) => init?.method === "PATCH").at(-1)).toEqual(["/api/approval-rules/rule-1", { method: "PATCH", body: JSON.stringify({ outside }) }]);
    expect(switches()[0]!.getAttribute("aria-checked")).toBe(String(outside));
  }
});

it.each(LISTS)("%s: a refusal is said, and nothing changes", async (_name, shows) => {
  rows.rules = [RULE];
  await shows();
  rows.refuse = true;
  await act(async () => switches()[0]!.click());
  expect(host.querySelector("[role=alert], [data-settings-notice]")?.textContent ?? host.textContent).toContain("Could not save the rule");
  expect(switches()[0]!.getAttribute("aria-checked")).toBe("false");
});

it.each(LISTS)("%s: not on a rule that has nothing to say of it", async (_name, shows) => {
  rows.rules = [
    { ...RULE, id: "a", behavior: "deny" }, { ...RULE, id: "b", behavior: "ask" }, { ...RULE, id: "c", from: "unproven", scope: { call: "x", source: "email" } },
    { ...RULE, id: "d", byOther: true }, { ...RULE, id: "e", legacy: true, tool: "delegate:bot-2" }, { ...RULE, id: "f", legacy: true }, { ...RULE, id: "g", from: "origin" },
  ];
  await shows();
  expect(switches()).toHaveLength(2);
});

const WORDS = { id: "crule_1", ownerId: "me", botId: "bot-1", when: "read the parcel list", behavior: "allow", riskScope: [], enabled: true, createdAt: 1, updatedAt: 1 };

it("the rules in the person's words: the same switch, off, on, then off again", async () => {
  rows.rules = [WORDS];
  await act(async () => root.render(createElement(CustomRulesCard, { bot: { id: "bot-1", name: "Cora" } })));
  expect(host.textContent).toContain("Also for requests by email, by text or from an authorized application");
  expect(switches().map((one) => one.getAttribute("aria-checked"))).toEqual(["false"]);
  for (const outside of [true, false]) {
    await act(async () => switches()[0]!.click());
    expect(vi.mocked(api).mock.calls.filter(([, init]) => init?.method === "PATCH").at(-1)).toEqual(["/api/custom-rules/crule_1", { method: "PATCH", body: JSON.stringify({ outside }) }]);
    expect(switches()[0]!.getAttribute("aria-checked")).toBe(String(outside));
  }
  rows.refuse = true;
  await act(async () => switches()[0]!.click());
  expect(host.querySelector("[role=alert]")?.textContent).toContain("Could not save the rule");
});

it("the rules in the person's words: not on one that refuses or asks first, nor on the organization's", async () => {
  rows.rules = [{ ...WORDS, id: "a", behavior: "deny" }, { ...WORDS, id: "b", behavior: "ask" }, { ...WORDS, id: "c", behavior: "ask", org: true }];
  await act(async () => root.render(createElement(CustomRulesCard, { bot: { id: "bot-1", name: "Cora" } })));
  expect(host.querySelectorAll("[data-custom-rule-row]")).toHaveLength(3);
  expect(switches()).toHaveLength(0);
});

const creation = { ...RULE, tool: "sagax:routine", scope: { action: "create" }, description: "Create routines" };
const exact = { ...creation, from: "unproven", scope: { source: "text", call: "digest" }, createsRoutine: true, description: "Morning brief" };
const access = "If this rule creates a routine for a request from outside the app, that routine runs without the bot’s saved logins and keys.";

it.each(LISTS)("%s explains exact creations only, even after a rename (#10770)", async (_name, shows) => {
  rows.organization = true;
  rows.rules = [exact, { ...exact, id: "deny", behavior: "deny" }, { ...RULE, id: "other", from: "unproven" }];
  await shows();
  expect(host.textContent!.split(access)).toHaveLength(2);
  expect(switches()).toHaveLength(0);
});

it.each(LISTS)("%s omits the line for a pause, even with an outside setting", async (_name, shows) => {
  rows.organization = true;
  rows.rules = [{ ...exact, createsRoutine: false, description: "Create routines" },
    { ...creation, id: "pause", scope: { action: "pause" }, outside: true }];
  await shows();
  expect(host.textContent).not.toContain(access);
});

it.each(LISTS)("%s omits the routine notice for another tool's create action", async (_name, shows) => {
  rows.organization = true;
  rows.rules = [{ ...RULE, scope: { action: "create" }, outside: true }];
  await shows();
  expect(switches()[0]?.getAttribute("aria-checked")).toBe("true");
  expect(host.textContent).not.toContain(access);
});

it.each(LISTS)("%s keeps the creation switch and follows its current value", async (_name, shows) => {
  rows.organization = true;
  rows.rules = [creation];
  await shows();
  for (const [index, on] of [false, true, false].entries()) {
    expect(switches()).toHaveLength(1);
    expect(switches()[0]!.getAttribute("aria-checked")).toBe(String(on));
    expect(host.textContent!.split(access)).toHaveLength(on ? 2 : 1);
    if (index < 2) {
      await act(async () => switches()[0]!.click());
    }
  }
});

it("keeps solo approval rows free of the organization notice", async () => {
  rows.rules = [exact, { ...creation, id: "ordinary", outside: true }];
  await LISTS[1]![1]();
  expect(host.textContent).not.toContain(access);
});
