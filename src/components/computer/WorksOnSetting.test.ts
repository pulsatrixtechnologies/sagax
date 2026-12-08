import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Bot, ConfigStatus } from "@/state/store";
import { WorksOnControl, worksOnMode, WorksOnSetting, worksOnTip } from "./WorksOnSetting";
import { SettingsSurfaceProvider } from "../SettingsPrimitives";

const fixture = vi.hoisted(() => ({ config: null as unknown, organization: false }));
vi.mock("@/lib/perspicax-org", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/perspicax-org")>(),
  usePerspicaxOrg: () => (fixture.organization ? { org: { identity: { kind: "perspicax" } } } : null),
}));
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return {
    ...original,
    useStore: () => ({
      state: { ...original.initialState, config: fixture.config ?? original.initialState.config },
      dispatch: vi.fn(),
    }),
  };
});
vi.mock("../DesktopCapabilities", () => ({
  useDesktopCapabilities: () => ({
    capabilities: {
      host: { packaged: true, platform: "darwin" },
      localComputer: { available: true, support: "supported", enabled: true, status: "enabled" },
    },
    ready: true,
  }),
}));

beforeEach(() => { vi.stubGlobal("window", {}); fixture.config = null; fixture.organization = false; });
afterEach(() => vi.unstubAllGlobals());

const labels = (markup: string) => [...markup.matchAll(/data-bot-order-choice="([^"]+)"[^>]*>(?:<span[^>]*>)?([^<]*)</g)].map((match) => match[2]);

function control(organization: boolean, order: readonly string[] | null = null) {
  return renderToStaticMarkup(createElement(WorksOnControl, { order, organization, onChange: () => {} }));
}

describe("Works on: the bot's own order, never Off", () => {
  it("offers Follows your order, Your computers, Local VM and Cloud", () => {
    expect(labels(control(false))).toEqual(["Follows your order", "Your computers", "Local VM", "Cloud"]);
    expect(labels(control(true))).toEqual(["Follows your order", "Your computers", "Local VM", "Cloud"]);
  });

  it("says the bot picks the place for each task, and never offers Off or the browser", () => {
    const markup = control(true);
    expect(markup).toMatch(/<p id="works-on-setting-hint"[^>]*>The bot picks where each task runs/);
    expect(markup).not.toContain('data-works-on-choice="off"');
    expect(markup).not.toContain('data-works-on-choice="browser"');
    expect(markup).toContain('data-bot-order-choice="follows"');
    expect(worksOnTip(null)).toMatch(/^Picks the place for each task among the available ones\. Never a place you or your organization did not allow/);
  });

  it("keeps this computer, the Local VM and the cloud computer, and reads the browser as following the person's order", () => {
    expect(worksOnMode(undefined)).toBeNull();
    expect(worksOnMode("local")).toBe("local");
    expect(worksOnMode("vm")).toBe("vm");
    expect(worksOnMode("cloud")).toBe("cloud");
    expect(worksOnMode("browser")).toBeNull();
    expect(worksOnMode("off")).toBeNull();
    const cloud = control(false, ["cloud", "computers"]);
    expect(cloud).toContain("Its own order");
    expect(cloud).toContain("Cloud");
    expect(cloud).not.toContain("then");
    expect(cloud).toMatch(/aria-checked="true"[^>]*data-bot-order-choice="cloud"/);
    expect(cloud).not.toMatch(/aria-checked="true"[^>]*data-bot-order-choice="computers"/);
    const orgCloud = control(true, ["cloud", "computers"]);
    expect(orgCloud).toContain("Cloud, then your computers");
    expect(orgCloud).toMatch(/aria-checked="true"[^>]*data-bot-order-choice="computers"/);
    expect(control(false, ["vm"])).toMatch(/aria-checked="true"[^>]*data-bot-order-choice="vm"/);
    expect(control(false, null)).toMatch(/aria-checked="true"[^>]*data-bot-order-choice="follows"/);
  });

  it("hides Local VM on a cloud home and disables it with the reason when it cannot be used", () => {
    const hidden = renderToStaticMarkup(createElement(WorksOnControl, {
      order: null, organization: false, onChange: () => {}, vm: { shown: false, selectable: false, reason: null },
    }));
    expect(hidden).not.toContain('data-bot-order-choice="vm"');
    const blocked = renderToStaticMarkup(createElement(WorksOnControl, {
      order: null, organization: true, onChange: () => {},
      vm: { shown: true, selectable: false, reason: "Your computer is not connected. Open the Sagax app on it to use its Local VM." },
    }));
    expect(blocked).toMatch(/data-bot-order-choice="vm"[^>]*disabled/);
    expect(blocked).toContain('data-works-on-vm-reason');
    expect(blocked).toMatch(/not connected/i);
  });

  it("hides the control from an organization member who cannot save where the bot works", () => {
    const bot = {
      id: "bot-1", threadId: "thread-1", name: "Scout", title: "Scout", description: "",
      notifications: false, color: "green", unread: false, messages: [],
      modelSelection: { instanceId: "local", model: "test-model" },
      ownerUserId: "owner",
    } as Bot;
    fixture.config = { viewer: { role: "member", operator: false, principalId: "ada" } } as Partial<ConfigStatus>;
    expect(renderToStaticMarkup(createElement(WorksOnSetting, { bot }))).toBe("");
    fixture.config = null;
    expect(renderToStaticMarkup(createElement(WorksOnSetting, { bot }))).toContain('data-works-on-setting="follows"');
  });
});

// The bot's profile page (#2313): the card's grey label names the place, the
// explanation is its first line and the four places are the page's segmented
// control, with no outline, underline or primary pill.
describe("Works on, on the profile page (plain surface)", () => {
  const plain = (order: readonly string[] | null) => renderToStaticMarkup(createElement(SettingsSurfaceProvider, { surface: "plain", children: createElement(WorksOnControl, { order, organization: false, onChange: () => {} }) }));

  it("labels its card and keeps the order, the hint and the selection", () => {
    const markup = plain(["computers"]);
    expect(markup).toContain(">Workspace<");
    expect(labels(markup)).toEqual(["Follows your order", "Your computers", "Local VM", "Cloud"]);
    expect(markup).toMatch(/<p id="works-on-setting-hint"[^>]*>The bot picks where each task runs/);
    expect(markup).toContain("Your computers");
    expect(markup).toMatch(/aria-checked="true"[^>]*data-bot-order-choice="computers"/);
    expect(markup).not.toContain("underline");
    expect(markup).not.toContain("ui-button-primary");
    expect(markup).not.toContain('data-works-on-choice="browser"');
  });
});
