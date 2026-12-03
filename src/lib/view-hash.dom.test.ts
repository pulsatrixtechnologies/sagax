// @vitest-environment happy-dom
// `#approvals` and `#code` open their screen at load and when the hash changes
// in an open tab; any other hash is left alone.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearLeftViewHash, followProfileHash, followViewHash, watchViewHash } from "./view-hash";

function setHash(hash: string) {
  history.replaceState(null, "", `/${hash}`);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

describe("view hash", () => {
  afterEach(() => { history.replaceState(null, "", "/"); });

  it("opens Approvals and keeps its filters in the address", () => {
    const dispatch = vi.fn();
    const loc = { hash: "#approvals?tab=history", pathname: "/", search: "" };
    const historyApi = { state: null, replaceState: vi.fn() };
    expect(followViewHash(dispatch, loc, historyApi)).toBe(true);
    expect(dispatch).toHaveBeenCalledWith({ type: "showApprovals" });
    expect(historyApi.replaceState).not.toHaveBeenCalled();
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
    for (const hash of ["#inbox", "#code=abc", "#achievementsx", "#thread=t&bot=b", "#edit-bot/", "#new-bots", ""]) {
      const dispatch = vi.fn();
      const historyApi = { state: null, replaceState: vi.fn() };
      expect(followViewHash(dispatch, { hash, pathname: "/pair", search: "" }, historyApi)).toBe(false);
      expect(dispatch).not.toHaveBeenCalled();
      expect(historyApi.replaceState).not.toHaveBeenCalled();
    }
  });

  it("follows hash changes after mount and stops on cleanup", () => {
    const dispatch = vi.fn();
    const stop = watchViewHash(dispatch);
    expect(dispatch).not.toHaveBeenCalled();

    setHash("#approvals");
    expect(dispatch).toHaveBeenLastCalledWith({ type: "showApprovals" });

    setHash("#code/run_2");
    expect(dispatch).toHaveBeenLastCalledWith({ type: "showCode", runId: "run_2" });
    expect(location.hash).toBe("");

    setHash("#inbox");
    expect(dispatch).toHaveBeenCalledTimes(2);

    stop();
    setHash("#approvals");
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  // My profile (#6129): its addresses open it only while its switch is on.
  it("leaves `#profile` alone while My profile is off, as any unknown address", () => {
    for (const hash of ["#profile", "#profile/routines", "#profile/profile-edit"]) {
      const dispatch = vi.fn();
      const historyApi = { state: null, replaceState: vi.fn() };
      expect(followViewHash(dispatch, { hash, pathname: "/app", search: "" }, historyApi), hash).toBe(false);
      expect(followViewHash(dispatch, { hash, pathname: "/app", search: "" }, historyApi, false), hash).toBe(false);
      expect(dispatch).not.toHaveBeenCalled();
      expect(historyApi.replaceState).not.toHaveBeenCalled();
    }
  });

  it("opens My profile on the view `#profile/<view>` names while it is on, and clears the address", () => {
    const cases: Array<[string, unknown]> = [
      ["#profile", { type: "showProfile", view: "profile" }],
      ["#profile/routines-calendar", { type: "showProfile", view: "routines-calendar" }],
      ["#profile/profile-edit", { type: "showProfile", view: "profile-edit" }],
      ["#profile/browse-bots", { type: "showProfile", view: "browse-bots" }],
    ];
    for (const [hash, action] of cases) {
      const dispatch = vi.fn();
      const historyApi = { state: { k: 1 }, replaceState: vi.fn() };
      expect(followViewHash(dispatch, { hash, pathname: "/app", search: "?x=1" }, historyApi, true), hash).toBe(true);
      expect(dispatch).toHaveBeenCalledWith(action);
      expect(historyApi.replaceState).toHaveBeenCalledWith({ k: 1 }, "", "/app?x=1");
    }
    // a view no one knows is left alone
    const dispatch = vi.fn();
    expect(followProfileHash(dispatch, { hash: "#profile/nope", pathname: "/", search: "" }, { state: null, replaceState: vi.fn() })).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("keeps the older Tools addresses as they are with My profile on: the store names the view they open", () => {
    // `#achievements/settings` still dispatches the Achievements settings;
    // with My profile on, the store opens Edit profile from it (reduce-profile.ts)
    const dispatch = vi.fn();
    expect(followViewHash(dispatch, { hash: "#achievements/settings", pathname: "/", search: "" }, { state: null, replaceState: vi.fn() }, true)).toBe(true);
    expect(dispatch).toHaveBeenCalledWith({ type: "showAchievements", category: "settings" });
  });

  it("reads the switch at each hash change", () => {
    let profilePage = false;
    const dispatch = vi.fn();
    const stop = watchViewHash(dispatch, () => profilePage);
    setHash("#profile/team-map");
    expect(dispatch).not.toHaveBeenCalled();
    expect(location.hash).toBe("#profile/team-map");
    profilePage = true;
    setHash("#profile/memory");
    expect(dispatch).toHaveBeenLastCalledWith({ type: "showProfile", view: "memory" });
    expect(location.hash).toBe("");
    stop();
  });

  it("drops the Approvals or Code address once that screen is left", () => {
    const historyApi = { state: { k: 1 }, replaceState: vi.fn() };
    const at = (hash: string) => ({ hash, pathname: "/app", search: "?x=1" });
    expect(clearLeftViewHash("approvals", at("#approvals?tab=history"), historyApi)).toBe(false);
    expect(clearLeftViewHash("code", at("#code/run_1"), historyApi)).toBe(false);
    expect(clearLeftViewHash("chat", at("#inbox"), historyApi)).toBe(false);
    expect(clearLeftViewHash("chat", at("#code=abc"), historyApi)).toBe(false);
    expect(historyApi.replaceState).not.toHaveBeenCalled();
    expect(clearLeftViewHash("chat", at("#approvals?tab=history"), historyApi)).toBe(true);
    expect(clearLeftViewHash("approvals", at("#code"), historyApi)).toBe(true);
    expect(historyApi.replaceState).toHaveBeenNthCalledWith(1, { k: 1 }, "", "/app?x=1");
    expect(historyApi.replaceState).toHaveBeenCalledTimes(2);
  });

  it("opens Approvals again from the same address after leaving it", () => {
    const dispatch = vi.fn();
    const stop = watchViewHash(dispatch);
    setHash("#approvals");
    expect(dispatch).toHaveBeenCalledTimes(1);
    // the person goes back to a chat: the address no longer names Approvals
    clearLeftViewHash("chat");
    expect(location.hash).toBe("");
    // so following #approvals again is a real change, and it opens again
    location.hash = "#approvals";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenLastCalledWith({ type: "showApprovals" });
    stop();
  });
});
