import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import type { AppSettingsSection } from "@/state/store";
import { SettingsModal } from "./SettingsModal";

const fixture = vi.hoisted(() => ({ section: "general" as AppSettingsSection }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  // #4457: "appearance" opens General; the tool calls row is on General > More appearance
  useStore: () => ({ state: { appSettingsSection: fixture.section, appSettingsSubPage: fixture.section === "appearance" ? "general.appearance" : null, instances: [], bots: [] }, dispatch: vi.fn() }),
}));

const stored = new Map<string, string>();

beforeEach(async () => {
  stored.clear();
  fixture.section = "general";
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  });
  vi.stubGlobal("window", {});
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  setLocale("en");
  const { AppearanceSettings } = await import("./lazy-settings-sections");
  await AppearanceSettings.preload();
  const { DeveloperSettings } = await import("./lazy-settings-sections");
  await DeveloperSettings.preload();
});

afterEach(() => {
  vi.unstubAllGlobals();
  setLocale("en");
});

const render = () => renderToStaticMarkup(createElement(SettingsModal));

describe("Settings shows Advanced", () => {
  it("starts in Advanced with the technical sections and no switch", () => {
    const html = render();
    // M-20261208-053: the switch is hidden on both pages.
    expect(html).not.toContain('aria-label="Advanced mode"');
    fixture.section = "developer";
    const dev = render();
    expect(dev).not.toContain('aria-label="Advanced mode"');
    expect(dev).toContain('data-settings-card="developer.conversation"');
    fixture.section = "general";
    // #4457: Models and Developer are Providers and Updates sub-pages
    for (const id of ["providers", "usage", "computer", "updates"]) {
      expect(html, id).toContain(`<option value="${id}"`);
    }
  });

  it("uses Advanced when Simple was previously stored", () => {
    stored.set("sagax.interfaceMode.v1", "simple");
    const html = render();
    expect(html).not.toContain('data-settings-card="general.advancedFold"');
    expect(html).toContain('data-settings-card="general.advanced"');
    expect(html).not.toContain("data-settings-scope");
    // #4457: the same seven pages for legacy Simple preferences
    for (const id of ["connections", "connectedApps", "account", "appearance", "engines", "voice"]) {
      expect(html, id).not.toContain(`<option value="${id}"`);
    }
    for (const id of ["general", "computer", "security", "credentials", "providers", "updates"]) {
      expect(html, id).toContain(`<option value="${id}"`);
    }
    // 2026-10-15: Usage (the person's own plan and cost) remains available
    expect(html).toContain('<option value="usage"');
    expect(html).not.toContain('aria-label="Show tool calls in chat"');
    expect(html).not.toContain("Maximum turn length");
  });

  it("shows the current sections when Advanced is the stored choice", () => {
    stored.set("sagax.interfaceMode.v1", "advanced");
    const html = render();
    // M-20261208-053: the switch is hidden on both pages.
    expect(html).not.toContain('aria-label="Advanced mode"');
    fixture.section = "developer";
    const dev = render();
    expect(dev).not.toContain('aria-label="Advanced mode"');
    expect(dev).toContain('data-settings-card="developer.conversation"');
    fixture.section = "general";
    for (const id of ["providers", "usage", "computer", "updates"]) {
      expect(html, id).toContain(`<option value="${id}"`);
    }
    // Integrations is no longer an entry: it is part of Models and voice.
    expect(html).not.toContain('<option value="connections"');
    fixture.section = "appearance";
    expect(render()).toContain('aria-label="Show tool calls in chat"');
  });
});
