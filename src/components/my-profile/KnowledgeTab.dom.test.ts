// @vitest-environment happy-dom
// Knowledge tab management (My profile v2, lot 11 [M-20261207-056, D-20261207-047]): each row's destination and its
// count. Connect apps is the existing panel, stood in here so the click's landing is the store. The real panel is
// what the headless capture opens.
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { currentProfileView } from "@/state/store/reduce-profile";
import { mountProfile, type MountedProfile } from "./my-profile-fixture";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../lazy-profile-screens", () => {
  const page = (name: string) => () => createElement("div", { "data-stand-in": name });
  return { AchievementsScreen: page("achievements"), RemoteSessionsAdminPage: page("remote"), RoutinesPage: page("routines"), TeamMapPage: page("team-map") };
});
vi.mock("../memory-manager/MemoryProfilePage", () => ({ MemoryProfilePage: () => createElement("div", { "data-stand-in": "memory" }) }));
vi.mock("../lazy-panels", () => ({
  PluginsPanel: () => createElement("div", { "data-stand-in": "connect-apps" }),
  MemoryManagerPanel: () => null,
}));
vi.mock("../lazy-bot-catalog", () => ({ BotCatalogPane: () => null }));

const { MyProfileHost } = await import("./MyProfileHost");

let page: MountedProfile | null = null;
const open = async (fixture: Parameters<typeof mountProfile>[2] = {}) => { page = await mountProfile(MyProfileHost, "profile", fixture); return page; };
afterEach(() => { page?.unmount(); page = null; });

const text = (root: ParentNode, selector: string) => root.querySelector(selector)?.textContent ?? "";
const rows = (root: ParentNode) => [...root.querySelectorAll('[data-my-profile-section="knowledge"] [data-bot-profile-row]')].map((node) => node.getAttribute("data-bot-profile-row"));

describe("Knowledge: memory, global rules, library and skills (M-20261207-056)", () => {
  it("counts the rules every bot follows and the installed skills, and opens each where it is managed", async () => {
    const mounted = await open({ viewer: { principalId: "pr_sam" } });
    await mounted.click('[data-my-profile-tab="knowledge"]');
    expect(text(mounted.container, '[data-my-profile-section="knowledge"] h3')).toBe("What your bots know and follow");
    expect(rows(mounted.container)).toEqual(["memory", "proposals", "pinned", "rules", "library", "skills"]);
    expect(text(mounted.container, '[data-bot-profile-row="library"]')).toContain("2 documents · Your bots and your group chats");
    expect(text(mounted.container, "[data-my-profile-search]")).toBe("Search");
    expect(text(mounted.container, '[data-bot-profile-row="rules"]')).toContain("3 rules every bot follows · Add, change or remove");
    expect(text(mounted.container, '[data-bot-profile-row="skills"]')).toContain("2 installed · Add, turn on per bot, or remove");

    await mounted.click('[data-bot-profile-row="memory"] [data-card-row-open]');
    expect(currentProfileView(mounted.state())).toBe("memory");
    expect(mounted.state().profileView.focusSearch).toBeUndefined();

    await mounted.send({ type: "showProfileTab", tab: "knowledge" });
    await mounted.click("[data-my-profile-search]");
    expect(currentProfileView(mounted.state())).toBe("memory");
    expect(mounted.state().profileView.focusSearch).toBe(true);

    await mounted.send({ type: "showProfileTab", tab: "knowledge" });
    await mounted.click('[data-bot-profile-row="rules"] [data-card-row-open]');
    const rules = document.body.querySelector('[data-bot-page-modal="my-profile-rules"]');
    expect(rules).not.toBeNull();
    expect(rules!.querySelector("[data-custom-rules]")?.getAttribute("data-custom-rules")).toBe("2");
    expect(rules!.textContent).toContain("send the weekly note");
    expect(rules!.textContent).not.toContain("delete a folder");
    expect(rules!.querySelector('[data-settings-card="myApprovalRules"]')).not.toBeNull();
    expect(currentProfileView(mounted.state())).toBe("profile");
    await mounted.press({ key: "Escape" });
    expect(document.body.querySelector('[data-bot-page-modal="my-profile-rules"]')).toBeNull();
    expect(currentProfileView(mounted.state())).toBe("profile");

    await mounted.click('[data-bot-profile-row="library"] [data-card-row-open]');
    const library = document.body.querySelector('[data-bot-page-modal="my-profile-library"]');
    expect(library).not.toBeNull();
    expect(library!.querySelector("[data-library-file='aaaaaaaaaaaaaaaaaaaaaaaa']")).not.toBeNull();
    expect(library!.textContent).toContain("notes.md");
    expect(currentProfileView(mounted.state())).toBe("profile");
    await mounted.press({ key: "Escape" });
    expect(document.body.querySelector('[data-bot-page-modal="my-profile-library"]')).toBeNull();
    expect(currentProfileView(mounted.state())).toBe("profile");

    await mounted.click('[data-bot-profile-row="skills"] [data-card-row-open]');
    expect(mounted.state()).toMatchObject({ pluginsOpen: true, pluginsPage: "skills", activeView: "profile" });
    expect(document.body.querySelector("[data-stand-in='connect-apps']")).not.toBeNull();
    await mounted.press({ key: "Escape" });
    expect(mounted.state().pluginsOpen).toBe(false);
    expect(mounted.state().activeView).toBe("profile");
  });
});
