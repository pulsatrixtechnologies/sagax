// What a person's card may name, read from the server's records
// (profileCardAccess): her own bot and published app, and for a colleague
// only what that colleague already sees (D-20261207-003, D-20261207-032).
import { describe, expect, it } from "vitest";

import { createProfileCardAccess } from "./profileCardAccess.ts";
import type { ProfileCardAccess } from "../achievements/profile-card.ts";

const ANN = "pr_ann";
const BEN = "pr_ben";
const CY = "pr_cy";
const DAY = 86_400_000;

function world(kind: "perspicax" | "local" = "perspicax") {
  const bots: Array<Record<string, unknown>> = [
    { id: "nimbus", ownerUserId: ANN },
    { id: "helper", ownerUserId: ANN, temporary: { kind: "agent" } },
    { id: "bens", ownerUserId: BEN },
  ];
  const pages: Array<Record<string, unknown>> = [
    { id: "page_org01", ownerId: ANN, botId: "nimbus", status: "published", access: "org", expiresAt: null },
    { id: "page_own01", ownerId: ANN, botId: "nimbus", status: "published", access: "private", expiresAt: null, invites: { people: [BEN], teams: [] } },
    { id: "page_draft", ownerId: ANN, botId: "nimbus", status: "draft", access: "org", expiresAt: null },
    { id: "page_old01", ownerId: ANN, botId: "nimbus", status: "published", access: "org", expiresAt: Date.now() - DAY },
    { id: "page_solo1", botId: "nimbus", status: "published", access: "private", expiresAt: null },
  ];
  const host: Record<string, any> = {
    IDENTITY: { kind },
    store: { bot: (id: string) => bots.find((bot) => bot.id === id) },
    effectiveBotOwner: (bot: { ownerUserId?: string }) => (bot.ownerUserId ?? "pr_local").toLowerCase(),
    listedBotVisible: (bot: { id: string }, viewer: string) => bot.id === "nimbus" && viewer === BEN,
    publishedPages: { get: (id: string) => pages.find((page) => page.id === id) ?? null, policy: () => ({ linkSharing: true }) },
    publishedPageOptions: () => ({ teamsOf: () => [], mayUseBot: () => false }),
    privateThreads: () => kind === "perspicax",
    attachmentSeenBy: (name: string, viewer: string) => name === "ann-wide.png" && viewer === ANN,
  };
  return createProfileCardAccess(() => host) as ProfileCardAccess;
}

describe("profileCardAccess", () => {
  it("features her own lasting bot only", () => {
    const access = world();
    expect(access.ownsBot(ANN, "nimbus")).toBe(true);
    expect(access.ownsBot("PR_Ann", "nimbus")).toBe(true);
    expect(access.ownsBot(ANN, "helper")).toBe(false);
    expect(access.ownsBot(ANN, "bens")).toBe(false);
    expect(access.ownsBot(ANN, "nobody")).toBe(false);
  });

  it("shows the bot to a colleague who already sees it, to nobody else", () => {
    const access = world();
    expect(access.seesBot(BEN, ANN, "nimbus")).toBe(true);
    expect(access.seesBot(CY, ANN, "nimbus")).toBe(false);
    expect(access.seesBot(ANN, ANN, "nimbus")).toBe(true);
    // a bot she no longer owns is not on her card
    expect(access.seesBot(BEN, ANN, "bens")).toBe(false);
  });

  it("features a published, unexpired app of hers only", () => {
    const access = world();
    expect(access.ownsPage(ANN, "page_org01")).toBe(true);
    expect(access.ownsPage(ANN, "page_draft")).toBe(false);
    expect(access.ownsPage(ANN, "page_old01")).toBe(false);
    expect(access.ownsPage(BEN, "page_org01")).toBe(false);
    // a page without a person belongs to nobody on an organization server
    expect(access.ownsPage(ANN, "page_solo1")).toBe(false);
  });

  it("shows the app to a colleague its sharing reads for, to nobody else", () => {
    const access = world();
    expect(access.seesPage(CY, ANN, "page_org01")).toBe(true);
    expect(access.seesPage(BEN, ANN, "page_own01")).toBe(true);
    expect(access.seesPage(CY, ANN, "page_own01")).toBe(false);
    expect(access.seesPage(CY, ANN, "page_draft")).toBe(false);
  });

  it("on a personal server, its one person's bots and pages", () => {
    const access = world("local");
    expect(access.ownsPage("pr_local", "page_solo1")).toBe(true);
    expect(access.seesPage("pr_local", "pr_local", "page_solo1")).toBe(true);
    expect(access.images.reads("pr_local", "/api/attachments/any.png")).toBe(true);
  });

  it("reads an image as attachmentSeenBy decides on an organization server", () => {
    const access = world();
    expect(access.images.reads(ANN, "/api/attachments/ann-wide.png")).toBe(true);
    expect(access.images.reads(BEN, "/api/attachments/ann-wide.png")).toBe(false);
  });
});
