// The Inbox page's address (#11389): what it carries, which moves add a step
// to the browser's history, and which steps are ours to go back on.
import { describe, expect, it } from "vitest";
import { DEFAULT_INBOX_FILTERS } from "../../shared/approvals-inbox";
import { clearInboxAddress, inboxPageHash, parseInboxPageHash, stepBackInboxAddress, writeInboxAddress } from "./inbox-page";

function browser(hash = "") {
  const loc = { hash, pathname: "/app", search: "?x=1" };
  const log: string[] = [];
  const put = (kind: string) => (state: unknown, _title: string, url?: string | URL | null) => {
    const text = String(url);
    loc.hash = text.includes("#") ? text.slice(text.indexOf("#")) : "";
    history.state = state;
    log.push(`${kind} ${text}`);
  };
  const history = { state: null as unknown, pushState: put("push"), replaceState: put("replace"), back: () => { log.push("back"); } };
  return { loc, history, log };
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

  it("adds a step on entering and on a phone's request, and replaces it for the rest", () => {
    const { loc, history, log } = browser();
    writeInboxAddress("#inbox/page", false, loc, history);
    writeInboxAddress("#inbox/page?bot=b1", false, loc, history);
    expect(stepBackInboxAddress("request", history)).toBe(false);
    writeInboxAddress("#inbox/page?bot=b1&open=t%3Ar", true, loc, history);
    writeInboxAddress("#inbox/page?bot=b1&open=t%3Ar", true, loc, history);
    expect(log).toEqual(["push /app?x=1#inbox/page", "replace /app?x=1#inbox/page?bot=b1", "push /app?x=1#inbox/page?bot=b1&open=t%3Ar"]);
    expect(stepBackInboxAddress("page", history)).toBe(false);
    expect(stepBackInboxAddress("request", history)).toBe(true);
    expect(log.at(-1)).toBe("back");
  });

  it("goes with the page, and leaves another address alone", () => {
    const mine = browser("#inbox/page?tab=history");
    clearInboxAddress(mine.loc, mine.history);
    expect(mine.log).toEqual(["replace /app?x=1"]);
    const other = browser("#code/run");
    clearInboxAddress(other.loc, other.history);
    expect(other.log).toEqual([]);
  });
});
