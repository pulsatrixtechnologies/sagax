import { describe, expect, it } from "vitest";
import {
  APP_MENTIONS_MAX,
  appMentionPrompt,
  appsFromClient,
  appsTheBotMayUse,
  grantsAfterMention,
  taggedAllowedApps,
  type ConnectedApp,
} from "./app-mentions";

const connected: ConnectedApp[] = [
  { slug: "ledger", label: "Ledger" },
  { slug: "shore-log", label: "Shore Log" },
];

describe("app mentions prefer a connected app and grant nothing", () => {
  it("lists an app the bot may use and prefers it for that message", () => {
    const allowed = appsTheBotMayUse(connected, ["ledger"], ["Quill"]);
    expect(allowed.map((app) => app.slug)).toEqual(["ledger"]);
    const named = taggedAllowedApps("Please check @Ledger today", allowed);
    expect(named.map((app) => app.slug)).toEqual(["ledger"]);
    expect(appMentionPrompt(named.map((app) => app.slug))).toMatch(/ledger/);
    expect(appMentionPrompt(named.map((app) => app.slug))).toMatch(/no new access/);
  });

  it("drops an app the bot may not use and leaves grants unchanged", () => {
    const grants = ["ledger"];
    const allowed = appsTheBotMayUse(connected, grants, []);
    expect(allowed.map((app) => app.slug)).toEqual(["ledger"]);
    expect(taggedAllowedApps("Use @shore-log now", allowed)).toEqual([]);
    expect(grantsAfterMention(grants)).toBe(grants);
    expect(grants).toEqual(["ledger"]);
    expect(appsFromClient(["shore-log", "ledger"], ["ledger"])).toEqual(["ledger"]);
    expect(appsFromClient(null, ["ledger"])).toEqual([]);
  });

  it("does not offer a name a bot or a person already has, or any app when the grant list is empty", () => {
    expect(appsTheBotMayUse([{ slug: "quill", label: "Quill" }], null, ["Quill"])).toEqual([]);
    expect(appsTheBotMayUse(connected, [], [])).toEqual([]);
    expect(appMentionPrompt([])).toBe("");
  });

  it("keeps at most five named apps", () => {
    const many = Array.from({ length: 7 }, (_, index) => ({ slug: `app${index}`, label: `App${index}` }));
    const allowed = appsTheBotMayUse(many, null, []);
    expect(taggedAllowedApps(many.map((app) => `@${app.label}`).join(" "), allowed)).toHaveLength(APP_MENTIONS_MAX);
  });
});
