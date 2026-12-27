// @vitest-environment happy-dom
// Settings > Usage, 2026-10-16: the Plan card was gone from the owner's desktop
// (0.5.7, after #583): only Cost was drawn. The card returned nothing while it
// loaded, after a failed read and when no provider answered, so any of those
// erased it. It is now always drawn under Cost, with the 5-hour session and
// the week each on their own gauge, for an admin and a member, in an
// organization and solo. Since #4095 it is the page's Usage limits group;
// since #4445 the first group of the page (My plan is gone).
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "@/state/store";
import { setLocale } from "@/lib/i18n";
import type { PlanProvider, PlanUsageReport } from "@/lib/plan-usage";

const scene = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  org: null as unknown,
  plan: null as unknown,
  planFails: false,
  cap: null as unknown,
}));

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(async (path: string) => {
    if (path.startsWith("/api/plan-usage")) {
      if (scene.planFails) throw new Error("forbidden");
      return scene.plan;
    }
    if (path.startsWith("/api/me/spend-cap")) {
      if (scene.cap) return scene.cap;
      throw new Error("not found");
    }
    return { groups: [], total: { key: "total", label: "Total", turns: 4, costUsd: 12, apiCostUsd: 12 } };
  }),
  useStore: () => ({ state: { instances: [], bots: [], config: scene.config }, dispatch: () => {} }),
}));
vi.mock("@/lib/perspicax-org", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/perspicax-org")>(),
  usePerspicaxOrg: () => scene.org,
}));

import { UsageBreakdown, UsageSection } from "./UsageSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const claude: PlanProvider = {
  id: "claude", name: "Claude", driver: "claude", plan: "Max", ok: true, error: null,
  access: "subscription", instanceId: "claude", failure: null, state: "windows",
  fiveHour: { available: true, remainingPercent: 73, usedPercent: 27, resetsAt: "2026-10-16T18:00:00Z" },
  weekly: { available: true, remainingPercent: 60, usedPercent: 40, resetsAt: "2026-10-21T23:59:00Z" },
  extra: [], models: [],
};
const report: PlanUsageReport = { providers: [claude] };
const ORG = { org: { identity: { issuer: "https://px.example.test" } } };

let host: HTMLDivElement;
let root: Root;

async function mount(): Promise<HTMLElement> {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(UsageSection)); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  return host;
}

beforeEach(() => {
  setLocale("fr");
  scene.plan = report;
  scene.planFails = false;
  scene.cap = null;
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  setLocale("en");
});

it("keeps a full line for the rank and name above the figures in narrow Show all lists", async () => {
  const groups = Array.from({ length: 7 }, (_, i) => ({
    key: String(i), label: `Project ${i}`, turns: 1000, costUsd: 12, apiCostUsd: 12,
  }));
  const summary = { groups, total: { ...groups[0]!, turns: 7000 } };
  const usage = { month: summary, previous: summary, days30: summary, byBot: summary, byModel: summary };
  host = document.createElement("div");
  root = createRoot(host);
  await act(async () => root.render(createElement(UsageBreakdown, { usage, initialSegment: "bot" })));
  await act(async () => host.querySelector<HTMLButtonElement>("[data-usage-all] button")!.click());
  const rows = host.querySelectorAll("[data-usage-all-list] li");
  expect(rows).toHaveLength(groups.length);
  rows.forEach((row, i) => {
    expect(row.querySelector("[title]")?.textContent).toBe(groups[i]!.label);
    expect(row.classList.contains("grid-cols-[auto_minmax(0,1fr)]")).toBe(true);
    expect(row.lastElementChild?.classList.contains("col-span-2")).toBe(true);
  });
});

const roles = [
  { name: "admin d'organisation", org: ORG, config: { viewer: { role: "admin" } } },
  { name: "membre d'organisation", org: ORG, config: { viewer: { role: "member", capabilities: { viewUsage: false } } } },
  { name: "admin solo", org: null, config: { viewer: { role: "owner" } } },
];

describe("Réglages > Utilisation : Mes forfaits en tête de page", () => {
  for (const role of roles) {
    it(`${role.name} : Forfait avec la session de 5 heures et la semaine`, async () => {
      scene.org = role.org;
      scene.config = role.config;
      const page = await mount();
      const html = page.innerHTML;
      // #4445: no My plan card above it any more
      expect(html).not.toContain('data-settings-card="usage.headline"');
      expect(html.indexOf('data-settings-card="usage.plan"')).toBeGreaterThanOrEqual(0);
      expect(page.querySelector("[data-usage-cycle-cost]")?.textContent).toContain("12,00");
      const card = page.querySelector('[data-settings-card="usage.plan"]')!;
      expect(card.textContent).toContain("Mes forfaits");
      expect(card.querySelector('[data-plan-row="claude"]')).not.toBeNull();
      expect(card.querySelector('[data-plan-window-kind="fiveHour"]')?.textContent).toContain("Session de 5 h");
      expect(card.querySelector('[data-plan-window-kind="weekly"] [data-limit-footer]')?.textContent).toMatch(/\d/);
      expect(card.querySelector("[data-plan-refresh]")).toBeNull();
      expect(card.textContent).toContain("27 % utilisé");
      expect(card.textContent).not.toContain("restant");
      expect(card.textContent).toContain("40 % utilisé");
      expect(card.querySelectorAll('[role="meter"]')).toHaveLength(2);
      expect(page.querySelector('[data-usage-unavailable]')).toBeNull();
    });
  }

  it("membre solo : la carte reste, avec une ligne claire, sans demander au serveur", async () => {
    scene.org = null;
    scene.config = { viewer: { role: "member", capabilities: { viewUsage: false } } };
    const page = await mount();
    const card = page.querySelector('[data-settings-card="usage.plan"]');
    expect(card).not.toBeNull();
    expect(card!.querySelector('[data-plan-status="unavailable"]')?.textContent).toContain("Forfait indisponible pour ce compte.");
  });

  it("une lecture qui échoue laisse la carte avec « Forfait indisponible pour ce compte »", async () => {
    scene.org = ORG;
    scene.config = { viewer: { role: "admin" } };
    scene.planFails = true;
    const page = await mount();
    expect(page.querySelector('[data-plan-status="unavailable"]')?.textContent).toContain("Forfait indisponible pour ce compte.");
  });

  it("aucun fournisseur listé : « Connecte un abonnement »", async () => {
    scene.org = ORG;
    scene.config = { viewer: { role: "member" } };
    scene.plan = { providers: [] };
    const page = await mount();
    expect(page.querySelector('[data-plan-status="none"]')?.textContent).toContain("Connecte un abonnement");
  });

  // #4418: connecting lives in Providers; Usage shows only signed-in accounts.
  it("abonnement déconnecté : aucune ligne, ni Connecter ni Non connecté, ni lien vers les clés", async () => {
    scene.org = ORG;
    scene.config = { viewer: { role: "member" } };
    scene.plan = { providers: [{ ...claude, state: "signed-out", ok: false, plan: null }] };
    const page = await mount();
    const card = page.querySelector('[data-settings-card="usage.plan"]')!;
    expect(card.querySelector('[data-plan-row="claude"]')).toBeNull();
    expect(card.textContent).not.toContain("Non connecté");
    expect(card.textContent).not.toContain("Connecter Claude");
    expect(card.querySelector("[data-plan-keys-link]")).toBeNull();
    expect(card.querySelector('[data-plan-status="none"]')).not.toBeNull();
  });

  it("fournisseur en erreur (429) : la ligne reste avec la raison pendant la reprise automatique (#1774)", async () => {
    scene.org = ORG;
    scene.config = { viewer: { role: "admin" } };
    scene.plan = { providers: [{ ...claude, state: "error", ok: false, plan: null, failure: { kind: "http", status: 429 } }] };
    const page = await mount();
    const row = page.querySelector('[data-plan-row="claude"]');
    expect(row).not.toBeNull();
    expect(row!.querySelector('[data-plan-state="error"]')?.textContent).toMatch(/limite les requêtes/);
    expect(row!.querySelector("[data-plan-retry]")).toBeNull();
    expect(page.querySelector('[data-plan-status]')).toBeNull();
  });
});

// #4095 review: the page said the month's cost twice (My plan and the head
// of the bots' usage) and the renewal twice (My plan and under the spending
// limit). Each is now said once: the cost as the bots' usage large figure,
// the renewal on the spending limit's row (#4445: My plan is gone).
describe("Réglages > Utilisation : chaque état dit une seule fois (#4095)", () => {
  it("les tours et le coût API restent visibles quand la limite de dépenses est cachée", async () => {
    scene.org = null;
    scene.config = { viewer: { role: "owner" } };
    scene.cap = { supported: true, minUsd: 1, cap: { month: "2026-10", monthlyUsd: 50, spentUsd: 12, percent: 24, warn: false, exceeded: false } };
    const page = await mount();
    expect(page.querySelector('[data-usage-bar="cap"]')).toBeNull();
    expect(page.querySelectorAll("[data-usage-cost], [data-usage-cycle-cost]")).toHaveLength(1);
    expect(page.querySelector("[data-usage-cycle-turns]")?.textContent).toBe("4 tours");
    expect(vi.mocked(api).mock.calls.some(([path]) => path === "/api/me/spend-cap")).toBe(false);
    expect(page.querySelector('[data-settings-card="usage.headline"]')).toBeNull();
  });
});
