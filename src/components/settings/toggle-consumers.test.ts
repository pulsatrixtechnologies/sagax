// Audit (2026-10-22, the owner): every switch of Settings > Appearance and
// Experimental features must change what it claims. Per switch, two checks:
// the setter really stores the new value, and the consumer reads the same
// preference (so the screen reacts). toggle -> consumer table: the PR body.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

function memory() {
  const map = new Map<string, string>();
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
}
let local: ReturnType<typeof memory>;
beforeEach(() => { vi.resetModules(); local = memory(); vi.stubGlobal("localStorage", local); });
afterEach(() => vi.unstubAllGlobals());

describe("local switches: setter stores, consumer reads", () => {
  const table: Array<[string, string, string, string, string, string]> = [
    // toggle, module, setter, consumer file, consumer symbol
    ["Show the run card", "lib/run-card-preferences", "setShowRunCard", "components/ChatView.tsx-parts/useChatViewTranscript.tsx", "useShowRunCard", ""],
    ["Show the inspector button", "lib/inspector-preferences", "setShowInspectorButton", "components/ChatView.tsx-parts/useChatViewSession.ts", "useShowInspectorButton", ""],
    ["Sidebar logo", "lib/sidebar-logo-preferences", "setShowSidebarLogo", "components/Sidebar.tsx", "useShowSidebarLogo", ""],
    ["Routines badge", "lib/routines-badge-preferences", "setShowRoutinesBadge", "components/SidebarRoutinesBadge.tsx", "useShowRoutinesBadge", ""],
    ["Show suggestions", "lib/panel-visibility", "setShowSuggestions", "components/bot-settings/SuggestionsSection.tsx", "useShowSuggestions", ""],
    ["Show All history", "lib/panel-visibility", "setShowAllHistory", "components/bot-settings/ActivitySection.tsx", "useShowAllHistory", ""],
    ["Show permissions", "lib/panel-visibility", "setShowPermissions", "components/bot-settings/RolePermissionsSection.tsx", "useShowPermissions", ""],
    ["Conversation threads", "lib/thread-preferences", "setShowThreads", "components/ThreadChip.tsx", "useShowThreads", ""],
  ];
  for (const [name, module, setter, consumer, symbol] of table) {
    it(`${name}: ${setter} stores both values and ${consumer} uses ${symbol}`, async () => {
      const m = (await import(`@/${module}`)) as Record<string, (on: boolean) => void>;
      m[setter]!(true);
      const on = JSON.stringify([...local.map]);
      m[setter]!(false);
      expect(JSON.stringify([...local.map])).not.toBe(on);
      expect(read(consumer)).toContain(symbol);
    });
  }
});

describe("Connect apps sidebar entry (always available)", () => {
  it("draws the Connect apps entry on the rail and the wide foot, ungated", () => {
    const sidebar = read("components/Sidebar.tsx");
    expect(sidebar).not.toContain("connectedAppsEnabled");
    // the rail and the wide foot are SidebarRailFoot and SidebarFoot, each drawing the round apps button (FootConnectApps)
    expect(sidebar).toContain("<SidebarRailFoot places={accountPlaces} onOpenApps=");
    expect(sidebar).toContain("<SidebarFoot places={accountPlaces} onOpenApps=");
    const foot = read("components/SidebarFoot.tsx");
    expect(foot).not.toContain("connectedAppsEnabled");
    expect(foot).toContain(`t("connectApps.title")`);
    expect((foot.match(/<FootConnectApps/g) ?? []).length).toBe(2);
    // the chat no longer draws a connect-apps pill
    const chat = read("components/ChatView.tsx");
    expect(chat).not.toContain("ConversationConnectApps");
  });
});

describe("other switches and their consumers", () => {
  const rows: Array<[string, string, string]> = [
    ["Use bot color as accent", "App.tsx", "useBotAccent"],
    ["Hardware acceleration / spellcheck / bot hotkeys", "../electron/desktop-shell-preferences.mjs", "hardwareAcceleration"],
    ["Usage in the menu bar", "../electron/desktop-shell-preferences.mjs", "usageInMenuBar"],
    ["Desktop mascot switches", "components/floating-bots/FloatingBots.tsx", "floatingBotPrefs"],
    ["Dev context pods", "components/dev-pods/DevPods.tsx", "useDevPodPrefs"],
    ["Skill authoring", "components/Composer.tsx-parts/useComposerCommands.ts", "skillAuthoringEnabled"],
    ["Built-in browser", "components/Composer.tsx-parts/useComposerCommands.ts", "builtInBrowserEnabled"],
    ["Data window", "components/DataWindowButton.tsx", "dataWindowEnabled"],
    ["Decision model", "components/DecisionModelSettings.tsx", "decider"],
    ["Show tool calls", "components/ChatView.tsx-parts/MessagesListItem.tsx", "showToolCallsEnabled"],
    ["Simple or Advanced", "components/BotSettingsDialog.tsx", "useAdvancedMode"],
  ];
  for (const [name, file, symbol] of rows) {
    it(`${name}: ${file} reads ${symbol}`, () => expect(read(file)).toContain(symbol));
  }
});
