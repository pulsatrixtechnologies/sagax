// @vitest-environment happy-dom
// `#code` opens its screen at load and when the hash changes in an open tab;
// `#approvals…` and `#inbox` open the Inbox tray at the bell [D-20261212-052];
// any other hash is left alone.
import { afterEach, describe, expect, it, vi } from "vitest";
import { closeInboxTray, inboxTrayOpen } from "./inbox-tray";
import { clearLeftViewHash, followViewHash, watchViewHash } from "./view-hash";

function setHash(hash: string) {
  history.replaceState(null, "", `/${hash}`);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

describe("view hash", () => {
  afterEach(() => { history.replaceState(null, "", "/"); closeInboxTray(); });

  // The Inbox was a screen whose filters stayed in the address. It is a tray
  // now: the address says where it opens (the tab, the filters), changes no
  // view of the app, and clears so that following it again opens it again.
  it("opens the Inbox tray on the tab and the filters its address carries, and clears the address", () => {
    const dispatch = vi.fn();
    const loc = { hash: "#approvals?tab=history&q=rm", pathname: "/app", search: "?x=1" };
    const historyApi = { state: { k: 1 }, replaceState: vi.fn() };
    expect(followViewHash(dispatch, loc, historyApi)).toBe(true);
    expect(inboxTrayOpen()).toMatchObject({ filters: { tab: "history", q: "rm", scope: "all" }, key: null });
    expect(dispatch).not.toHaveBeenCalled();
    expect(historyApi.replaceState).toHaveBeenCalledWith({ k: 1 }, "", "/app?x=1");
    followViewHash(dispatch, { hash: "#approvals?scope=mine&kind=question&risky=1", pathname: "/", search: "" }, historyApi);
    expect(inboxTrayOpen()?.filters).toMatchObject({ tab: "pending", scope: "mine", kind: "question", risky: true });
  });

  it("opens the Inbox page from its own address, which stays (#11389)", () => {
    const dispatch = vi.fn();
    const historyApi = { state: null, replaceState: vi.fn() };
    expect(followViewHash(dispatch, { hash: "#inbox/page?tab=history", pathname: "/", search: "" }, historyApi)).toBe(true);
    expect(dispatch).toHaveBeenCalledWith({ type: "showInbox" });
    expect(inboxTrayOpen()).toBeNull();
    expect(historyApi.replaceState).not.toHaveBeenCalled();
  });

  it("opens the Inbox tray on Waiting from `#inbox` and its legacy `#todo`", () => {
    for (const hash of ["#inbox", "#todo"]) {
      closeInboxTray();
      const historyApi = { state: null, replaceState: vi.fn() };
      expect(followViewHash(vi.fn(), { hash, pathname: "/", search: "" }, historyApi)).toBe(true);
      expect(inboxTrayOpen()?.filters).toMatchObject({ tab: "pending", scope: "all" });
      expect(historyApi.replaceState).toHaveBeenCalledWith(null, "", "/");
    }
  });

  it("opens a Code run and clears the hash", () => {
    const dispatch = vi.fn();
    const historyApi = { state: { k: 1 }, replaceState: vi.fn() };
    followViewHash(dispatch, { hash: "#code/run_1", pathname: "/app", search: "?x=1" }, historyApi);
    expect(dispatch).toHaveBeenCalledWith({ type: "showCode", runId: "run_1" });
    expect(historyApi.replaceState).toHaveBeenCalledWith({ k: 1 }, "", "/app?x=1");
  });

  it("opens Achievements on All or on the category the address names, and clears the hash", () => {
    const cases: Array<[string, unknown]> = [
      ["#achievements", { type: "showAchievements" }],
      ["#achievements/mastery", { type: "showAchievements", category: "mastery" }],
      ["#achievements/settings", { type: "showAchievements", category: "settings" }],
      ["#achievements/nope", { type: "showAchievements" }],
    ];
    for (const [hash, action] of cases) {
      const dispatch = vi.fn();
      const historyApi = { state: null, replaceState: vi.fn() };
      expect(followViewHash(dispatch, { hash, pathname: "/app", search: "" }, historyApi), hash).toBe(true);
      expect(dispatch).toHaveBeenCalledWith(action);
      expect(historyApi.replaceState).toHaveBeenCalledWith(null, "", "/app");
    }
  });

  it("opens the creation view from #new-bot and Edit bot from #edit-bot/:id", () => {
    const create = vi.fn();
    const historyApi = { state: null, replaceState: vi.fn() };
    expect(followViewHash(create, { hash: "#new-bot", pathname: "/app", search: "" }, historyApi)).toBe(true);
    expect(create).toHaveBeenCalledWith({ type: "openBotWizard" });
    expect(historyApi.replaceState).toHaveBeenCalledWith(null, "", "/app");

    const edit = vi.fn();
    const editHistory = { state: { k: 1 }, replaceState: vi.fn() };
    expect(followViewHash(edit, { hash: "#edit-bot/bot%2F1", pathname: "/app", search: "?x=1" }, editHistory)).toBe(true);
    expect(edit).toHaveBeenCalledWith({ type: "openPersonaEditor", botId: "bot/1" });
    expect(editHistory.replaceState).toHaveBeenCalledWith({ k: 1 }, "", "/app?x=1");
  });

  it("leaves other hashes alone", () => {
    for (const hash of ["#inboxes", "#approvalsx", "#code=abc", "#achievementsx", "#thread=t&bot=b", "#edit-bot/", "#new-bots", ""]) {
      const dispatch = vi.fn();
      const historyApi = { state: null, replaceState: vi.fn() };
      expect(followViewHash(dispatch, { hash, pathname: "/pair", search: "" }, historyApi)).toBe(false);
      expect(dispatch).not.toHaveBeenCalled();
      expect(historyApi.replaceState).not.toHaveBeenCalled();
      expect(inboxTrayOpen()).toBeNull();
    }
  });

  it("follows hash changes after mount and stops on cleanup", () => {
    const dispatch = vi.fn();
    const stop = watchViewHash(dispatch);
    expect(dispatch).not.toHaveBeenCalled();

    setHash("#approvals");
    expect(inboxTrayOpen()).not.toBeNull();
    expect(location.hash).toBe("");
    expect(dispatch).not.toHaveBeenCalled();

    setHash("#code/run_2");
    expect(dispatch).toHaveBeenLastCalledWith({ type: "showCode", runId: "run_2" });
    expect(location.hash).toBe("");

    setHash("#thread=t&bot=b");
    expect(dispatch).toHaveBeenCalledTimes(1);

    stop();
    closeInboxTray();
    setHash("#approvals");
    expect(inboxTrayOpen()).toBeNull();
    setHash("#code/run_3");
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  // My profile (#6129, #6476): its addresses open it for everyone.
  it("opens My profile on the view `#profile/<view>` names, and clears the address", () => {
    const cases: Array<[string, unknown]> = [
      ["#profile", { type: "showProfile", view: "profile" }],
      ["#profile/routines-calendar", { type: "showProfile", view: "routines-calendar" }],
      ["#profile/profile-edit", { type: "showProfile", view: "profile-edit" }],
      ["#profile/browse-bots", { type: "showProfile", view: "browse-bots" }],
    ];
    for (const [hash, action] of cases) {
      const dispatch = vi.fn();
      const historyApi = { state: { k: 1 }, replaceState: vi.fn() };
      expect(followViewHash(dispatch, { hash, pathname: "/app", search: "?x=1" }, historyApi), hash).toBe(true);
      expect(dispatch).toHaveBeenCalledWith(action);
      expect(historyApi.replaceState).toHaveBeenCalledWith({ k: 1 }, "", "/app?x=1");
    }
    // a view no one knows is left alone
    const dispatch = vi.fn();
    expect(followViewHash(dispatch, { hash: "#profile/nope", pathname: "/", search: "" }, { state: null, replaceState: vi.fn() })).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("keeps the older Tools addresses: the store names the view they open", () => {
    // `#achievements/settings` still dispatches the Achievements settings;
    // the store opens Edit profile from it (reduce-profile.ts)
    const dispatch = vi.fn();
    expect(followViewHash(dispatch, { hash: "#achievements/settings", pathname: "/", search: "" }, { state: null, replaceState: vi.fn() })).toBe(true);
    expect(dispatch).toHaveBeenCalledWith({ type: "showAchievements", category: "settings" });
  });

  it("follows a `#profile…` address at each hash change", () => {
    const dispatch = vi.fn();
    const stop = watchViewHash(dispatch);
    setHash("#profile/team-map");
    expect(dispatch).toHaveBeenLastCalledWith({ type: "showProfile", view: "team-map" });
    expect(location.hash).toBe("");
    setHash("#profile/memory");
    expect(dispatch).toHaveBeenLastCalledWith({ type: "showProfile", view: "memory" });
    expect(location.hash).toBe("");
    stop();
  });

  it("drops the Code address once that screen is left", () => {
    const historyApi = { state: { k: 1 }, replaceState: vi.fn() };
    const at = (hash: string) => ({ hash, pathname: "/app", search: "?x=1" });
    expect(clearLeftViewHash("code", at("#code/run_1"), historyApi)).toBe(false);
    expect(clearLeftViewHash("chat", at("#inbox"), historyApi)).toBe(false);
    expect(clearLeftViewHash("chat", at("#code=abc"), historyApi)).toBe(false);
    expect(historyApi.replaceState).not.toHaveBeenCalled();
    expect(clearLeftViewHash("chat", at("#code"), historyApi)).toBe(true);
    expect(historyApi.replaceState).toHaveBeenNthCalledWith(1, { k: 1 }, "", "/app?x=1");
    expect(historyApi.replaceState).toHaveBeenCalledTimes(1);
  });

  it("opens the Inbox tray again from the same address after it was closed", () => {
    const stop = watchViewHash(vi.fn());
    setHash("#approvals");
    const first = inboxTrayOpen()!.nonce;
    // the address no longer names the Inbox once the tray is open
    expect(location.hash).toBe("");
    closeInboxTray();
    // so following #approvals again is a real change, and it opens again
    location.hash = "#approvals";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(inboxTrayOpen()!.nonce).toBeGreaterThan(first);
    stop();
  });
});
