import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { clickByAccessibleNameJs, closePluginsJs, openAccountMenu, openPanelAria, openProfileView, openProfileViewJs, openTeamMenuJs, overlaysOpenJs, stillJs, waitForStill } from "./ui-click.ts";

describe("renderer e2e click helpers", () => {
  it("opens the account menu only when it is collapsed", async () => {
    const click = vi.fn().mockResolvedValue(undefined);
    await openAccountMenu({ click, snapshot: async () => 'menu "You"\nbutton "You" [expanded=true]' });
    expect(click).not.toHaveBeenCalled();
    await openAccountMenu({ click, snapshot: async () => 'button "You" [expanded=false]' });
    expect(click).toHaveBeenCalledExactlyOnceWith("You");
  });

  it("uses the possessive panel aria from chat.openPanelAria", () => {
    expect(openPanelAria("Quill")).toBe("Open Quill's panel");
    expect(openPanelAria("Quill")).not.toBe("Open Quill panel");
  });

  it("embeds the accessible name in a DOM click that bypasses hit-testing", () => {
    const source = clickByAccessibleNameJs("Open Quill's profile");
    expect(source).toContain("Open Quill's profile");
    expect(source).toContain(".click()");
    expect(source).toContain("aria-label");
  });

  it("prefers a visible match inside the top dialog over the first node in the page", () => {
    const source = clickByAccessibleNameJs("Create team");
    expect(source).toContain("Create team");
    expect(source).toContain("[role=dialog]");
    expect(source).toContain("data-bot-catalog-modal");
    expect(source).toContain("getBoundingClientRect");
  });

  it("treats the bot catalog modal as an overlay that covers the sidebar", () => {
    expect(overlaysOpenJs()).toContain("data-bot-catalog-modal");
    expect(overlaysOpenJs()).toContain("[role=dialog]");
  });
});

describe("Plugins' close in the bot tools smoke (#3910)", () => {
  it("names Plugins' own close button, never a button called just Close", () => {
    expect(closePluginsJs()).toContain("[data-plugins-page] [data-tour='apps-close']");
    const smoke = readFileSync(new URL("./bot-tools-ui.e2e.test.ts", import.meta.url), "utf8");
    expect(smoke).not.toMatch(/click\(\s*["']Close["']\s*\)/);
    expect(smoke).toContain("closePluginsJs()");
    // the frame still carries the mark the helper names
    const frame = readFileSync(new URL("../../src/components/PluginsPanel.tsx-parts/PluginsPanelView.tsx", import.meta.url), "utf8");
    expect(frame).toContain('data-tour="apps-close"');
    expect(frame).toContain("data-plugins-page={page.page}");
  });
});

describe("openNewBotDialog reuse", () => {
  it("reuses an open dialog only when Create bot is on it", () => {
    const src = readFileSync(new URL("./compose-flow.ts", import.meta.url), "utf8");
    expect(src).toContain('trim() === "Create bot"');
    expect(src).toContain("createBotReady");
    expect(src).toContain('snap.includes("Create bot")');
  });
});

describe("former Tools pages through My profile (#6476)", () => {
  it("opens the account menu, then My profile, then the view's pill until it is drawn", async () => {
    const click = vi.fn().mockResolvedValue(undefined);
    const evaluate = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await openProfileView({ click, evaluate, snapshot: async () => 'button "You" [expanded=false]' }, "team-map");
    expect(click.mock.calls).toEqual([["You"], ["My profile"]]);
    expect(evaluate).toHaveBeenCalledTimes(2);
    expect(evaluate).toHaveBeenCalledWith(openProfileViewJs("team-map"));
  });

  it("names marks the app still draws, and no renderer smoke looks for Tools", () => {
    expect(openProfileViewJs("team-map")).toContain("[data-my-profile-open=");
    // a pill on another tab of the profile opens that tab first (My profile v2, lot 1)
    expect(openProfileViewJs("routines")).toContain('"routines"');
    expect(openProfileViewJs("routines")).toContain("[data-my-profile-tab=");
    expect(openTeamMenuJs("")).toContain("[data-team-map-team-more]");
    const sections = readFileSync(new URL("../../src/components/my-profile/profile-sections.tsx", import.meta.url), "utf8");
    expect(sections).toContain("data-my-profile-open={view}");
    const teamMenu = readFileSync(new URL("../../src/components/team-map/TeamMenu.tsx", import.meta.url), "utf8");
    expect(teamMenu).toContain('kind="team-map-team"');
    for (const smoke of ["./compose-flow.ts", "./team-computers-ui.e2e.test.ts", "./trust-controls-ui.e2e.test.ts"]) {
      expect(readFileSync(new URL(smoke, import.meta.url), "utf8")).not.toMatch(/click\(\s*["']Tools["']\s*\)/);
    }
  });
});

describe("waiting for an element at rest (#11736)", () => {
  const animation = (playState: string, endTime: number) => ({ playState, effect: { getComputedTiming: () => ({ endTime }) } });
  const node = (animations: unknown[], parentElement: unknown = null) => ({ getAnimations: () => animations, parentElement });
  const still = (element: unknown) => new Function("document", `return ${stillJs("[data-row]")}`)({ querySelector: () => element }) as boolean;

  it("is not still while it or what holds it travels, nor before it is there", () => {
    expect(still(node([animation("running", 320)]))).toBe(false);
    expect(still(node([], node([animation("running", 320)])))).toBe(false);
    expect(still(null)).toBe(false);
  });

  it("is still once the travel ended, whatever loops for ever around it", () => {
    expect(still(node([animation("finished", 320)], node([animation("running", Infinity)])))).toBe(true);
  });

  it("asks until it is still, and gives up with the element's name", async () => {
    const evaluate = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    await waitForStill({ evaluate }, "[data-row]");
    expect(evaluate).toHaveBeenCalledTimes(2);
    await expect(waitForStill({ evaluate: async () => false }, "[data-row]", 60)).rejects.toThrow("[data-row] was not still within 60ms");
  });
});
