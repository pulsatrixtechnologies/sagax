// @vitest-environment happy-dom
// The outbound cap on "Sending on your behalf" is gone (upstream #4676):
// the server never enforced the daily cap (the count only counts), so the
// number field, its "used today" line and the 1..1000 save validation stay
// out of the bot's permissions, in every language the pack ships.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Bot, ConfigStatus } from "@/state/store";
import { setLocale } from "@/lib/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = vi.hoisted(() => ({
  api: vi.fn(),
  dispatch: vi.fn(),
  fetch: vi.fn(),
  config: undefined as unknown,
}));

vi.mock("@/state/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/state/store")>();
  return {
    ...actual,
    api: (...args: unknown[]) => fixture.api(...args),
    useStore: () => ({ state: { ...actual.initialState, config: fixture.config, bots: [] }, dispatch: fixture.dispatch }),
  };
});
vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("@/lib/perspicax-org", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/perspicax-org")>()),
  usePerspicaxOrg: () => null,
  useOrgPeople: () => new Map(),
}));

const { PermissionsSection } = await import("./PermissionsSection");

// The cap strings are gone from every pack, not only English.
// Keys resolved from this file, the way unused-keys.test.ts reads the packs.
const catalogs = import.meta.glob("../../../src/locales/*.json", { eager: true }) as Record<string, { default: Record<string, string> }>;
const packOf = (code: string): Record<string, string> => {
  const found = Object.entries(catalogs).find(([path]) => path.endsWith(`/${code}.json`));
  expect(found, `the ${code} catalog`).toBeDefined();
  return found![1].default;
};

const botFixture = (): Bot => ({
  id: "bot-1", threadId: "thread-1", name: "Scout", title: "Scout", description: "",
  notifications: false, color: "green", unread: false,
  modelSelection: { instanceId: "local", model: "test-model" }, messages: [],
  ownerUserId: "pr_owner", approvalMode: "ask",
  outbound: { policy: "allow", dailyCap: 7 },
} as Bot);

let host: HTMLDivElement;
let root: Root;

async function render(current: Bot) {
  const tree = createElement(PermissionsSection, { bot: current, derived: { patch: fixture.api, engine: undefined, canCoordinate: true, approvalMode: "ask", trustedModesAvailable: true, sectionName: undefined, currentChief: undefined } as never });
  await act(async () => { root.render(tree); });
  for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
}

const openFold = () => {
  const fold = host.querySelector<HTMLDetailsElement>("details[data-advanced-fold=permissions]");
  expect(fold, "the permissions Advanced fold").not.toBeNull();
  fold!.open = true;
};

const outboundText = () => {
  const group = host.querySelector<HTMLElement>("[data-settings-group=outbound]");
  expect(group, "the Sending on your behalf card").not.toBeNull();
  return group!.textContent ?? "";
};

beforeEach(() => {
  fixture.api = vi.fn(async (path: string) => (String(path).includes("lifecycle-hooks") ? { enabled: false, events: [] } : { bot: botFixture() }));
  fixture.dispatch = vi.fn();
  fixture.fetch = vi.fn(() => new Promise<Response>(() => {}));
  vi.stubGlobal("fetch", fixture.fetch);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("no daily cap on sending on your behalf (upstream #4676)", () => {
  it("keeps the policy choice only: no number field and no used-today line", async () => {
    setLocale("en");
    fixture.config = { viewer: { operator: true, role: "admin" } } as unknown as ConfigStatus;
    await render(botFixture());
    openFold();
    expect(outboundText()).toContain("Sending on your behalf");
    expect(outboundText()).toContain("Before sending");
    expect(host.querySelectorAll("[data-settings-group=outbound] input[type=number], [data-settings-group=outbound] input[inputmode=numeric]")).toHaveLength(0);
    expect(outboundText()).not.toContain("Daily outbound limit");
    expect(outboundText()).not.toContain("used today");
  });

  it("leaves no cap label or used-today string in the English pack", () => {
    const pack = packOf("en");
    expect(pack["botPanel.permissions.dailyLimit"]).toBeUndefined();
    expect(pack["botPanel.permissions.aDay"]).toBeUndefined();
    expect(pack["botPanel.permissions.usedToday"]).toBeUndefined();
  });
});

describe("the cap strings leave every pack", () => {
  it("reads none of the cap keys", () => {
    const gone = ["botPanel.permissions.dailyLimit", "botPanel.permissions.aDay", "botPanel.permissions.usedToday"];
    for (const [path, module] of Object.entries(catalogs)) {
      if (!path.endsWith(".json") || path.endsWith("source-hashes.json")) continue;
      for (const key of gone) {
        expect(module.default[key], `${path} still holds ${key}`).toBeUndefined();
      }
    }
    expect(Object.keys(catalogs).filter((path) => path.endsWith(".json") && !path.endsWith("source-hashes.json")).length).toBeGreaterThan(1);
  });
});

describe("the phone app's panel follows (upstream #4676)", () => {
  it("offers the same two choices, with no cap field and no used-today line", () => {
    const panel = readFileSync(join(process.cwd(), "ios/App/Desktop/BotPanelFallback.swift"), "utf8");
    expect(panel).toContain('choice("allow", title: "Send without asking")');
    expect(panel).not.toContain("Daily outbound limit");
    expect(panel).not.toContain("used today");
    expect(panel).not.toContain("botOutboundToday");
  });
});
