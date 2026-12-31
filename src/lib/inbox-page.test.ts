// The Inbox page's address (#11389): what it carries, and its one model of the
// browser's history, the same for the three tabs.
import { describe, expect, it } from "vitest";
import { DEFAULT_INBOX_FILTERS } from "../../shared/approvals-inbox";
import { clearInboxAddress, inboxPageHash, landInboxAddress, leaveInboxStep, onInboxRequestStep, parseInboxPageHash, writeInboxAddress } from "./inbox-page";

/** A tab's session history, over the one entry the app is on. */
function browser(hash = "") {
  const entries = [{ hash, state: null as unknown }];
  let at = 0;
  const loc = { get hash() { return entries[at]!.hash; }, pathname: "/app", search: "?x=1" };
  const entry = (state: unknown, url?: string | URL | null) => ({ state, hash: String(url).includes("#") ? String(url).slice(String(url).indexOf("#")) : "" });
  const history = {
    get state() { return entries[at]!.state; },
    pushState: (state: unknown, _title: string, url?: string | URL | null) => { entries.splice(++at, Infinity, entry(state, url)); },
    replaceState: (state: unknown, _title: string, url?: string | URL | null) => { entries[at] = entry(state, url); },
    back: () => { at -= 1; },
  };
  return { loc, history, steps: () => entries.slice(0, at + 1).map((each) => each.hash) };
}

describe("the Inbox page's address", () => {
  it("carries the tab, the filters and the open request, defaults left out", () => {
    expect(inboxPageHash(DEFAULT_INBOX_FILTERS, null)).toBe("#inbox/page");
    const filters = { ...DEFAULT_INBOX_FILTERS, scope: "mine" as const, bot: "b1", kind: "question" as const, risky: true, q: "a & b" };
    expect(parseInboxPageHash(inboxPageHash(filters, "t1:req-1"))).toEqual({ filters, key: "t1:req-1" });
    expect(parseInboxPageHash("#inbox/page")).toEqual({ filters: DEFAULT_INBOX_FILTERS });
    expect(parseInboxPageHash("#inbox/page?tab=nope&kind=x&bot=<b>")).toEqual({ filters: DEFAULT_INBOX_FILTERS });
    for (const other of ["#inbox", "#approvals", "#inbox/pages", ""]) expect(parseInboxPageHash(other)).toBeNull();
  });

  const LIST = { pending: "#inbox/page", history: "#inbox/page?tab=history", journal: "#inbox/page?tab=journal" } as const;
  const opening = (list: string) => `${list}${list.includes("?") ? "&" : "?"}open=k`;
  const TABS = ["pending", "history", "journal"] as const;
  /** The page's own cycle: write, and once the browser moved, land. */
  function page(start = "") {
    const { loc, history, steps } = browser(start);
    const write = (list: string, request: string | null, stacked: boolean) => {
      const from = onInboxRequestStep(history);
      writeInboxAddress({ list, request, stacked }, loc, history);
      if (from && !onInboxRequestStep(history)) landInboxAddress(true, request ?? list, loc, history);
      return steps();
    };
    return { loc, history, steps, write };
  }

  it.each(TABS)("%s: a request in the list's place is one step over its list, taken back when it closes", (tab) => {
    const { write } = page();
    const list = LIST[tab];
    const request = opening(list);
    expect(write(list, null, false)).toEqual(["", list]);
    for (let round = 0; round < 2; round++) {
      expect(write(list, request, true)).toEqual(["", list, request]);
      expect(write(list, request, true)).toEqual(["", list, request]);
      expect(write(list, null, false)).toEqual(["", list]);
    }
  });

  it.each(TABS.flatMap((from) => TABS.filter((to) => to !== from).map((to) => [from, to] as const)))("a request of %s closed by the %s tab lands on that tab's list", (from, to) => {
    const { write } = page();
    write(LIST[from], null, false);
    write(LIST[from], opening(LIST[from]), true);
    expect(write(LIST[to], null, false)).toEqual(["", LIST[to]]);
  });

  it("puts the list under a request opened by a link, and never goes back out of the app by itself", () => {
    const request = "#inbox/page?open=k";
    const { write, history } = page(request);
    expect(write("#inbox/page", request, true)).toEqual(["#inbox/page", request]);
    expect(write("#inbox/page", null, false)).toEqual(["#inbox/page"]);
    expect(leaveInboxStep(history)).toBe(false);
  });

  it("opens over the conversation on a request: the list is under it", () => {
    const { write } = page();
    expect(write("#inbox/page", "#inbox/page?open=k", true)).toEqual(["", "#inbox/page", "#inbox/page?open=k"]);
  });

  it("replaces the row beside a wide list, the tab and the filters", () => {
    const { write, loc, history, steps } = page();
    write("#inbox/page", "#inbox/page?open=a", false);
    expect(write("#inbox/page", "#inbox/page?open=b", false)).toEqual(["", "#inbox/page?open=b"]);
    // made narrow: the request is a step over its list; made wide again: one step
    expect(write("#inbox/page", "#inbox/page?open=b", true)).toEqual(["", "#inbox/page", "#inbox/page?open=b"]);
    expect(write("#inbox/page", "#inbox/page?open=b", false)).toEqual(["", "#inbox/page?open=b"]);
    expect(leaveInboxStep(history)).toBe(true);
    expect(steps()).toEqual([""]);
    landInboxAddress(false, "", loc, history);
  });

  it("goes back once while the browser has not landed yet", () => {
    const { loc, history, write } = page();
    write("#inbox/page", null, false);
    write("#inbox/page", "#inbox/page?open=k", true);
    let backs = 0;
    const slow = { get state() { return history.state; }, pushState: history.pushState, replaceState: history.replaceState, back: () => { backs += 1; } };
    const list = { list: "#inbox/page", request: null, stacked: false };
    writeInboxAddress(list, loc, slow);
    writeInboxAddress(list, loc, slow);
    expect(backs).toBe(1);
    history.back();
    expect(landInboxAddress(true, "#inbox/page?tab=history", loc, history)).toBe(true);
    expect(loc.hash).toBe("#inbox/page?tab=history");
  });

  it("goes with the page, and leaves another address alone", () => {
    const mine = browser("#inbox/page?tab=history");
    clearInboxAddress(mine.loc, mine.history);
    expect(mine.steps()).toEqual([""]);
    const other = browser("#code/run");
    clearInboxAddress(other.loc, other.history);
    expect(other.steps()).toEqual(["#code/run"]);
  });
});
