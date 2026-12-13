// [D-20261212-052] The Inbox tray's open state: every entry to the Inbox
// asks it to open on a tab, with filters, on one request; the bell toggles it.
import { afterEach, describe, expect, it } from "vitest";

import { DEFAULT_INBOX_FILTERS } from "../../shared/approvals-inbox";
import { closeInboxTray, inboxTrayOpen, openInboxTray, toggleInboxTray } from "./inbox-tray";

describe("the Inbox tray's open state", () => {
  afterEach(() => { closeInboxTray(); });

  it("is closed until an entry opens it, on Waiting with everything by default", () => {
    expect(inboxTrayOpen()).toBeNull();
    openInboxTray();
    expect(inboxTrayOpen()).toMatchObject({ filters: DEFAULT_INBOX_FILTERS, key: null, focus: false });
  });

  it("opens on the tab, the filters and the request an entry names, the rest at their defaults", () => {
    openInboxTray({ filters: { tab: "history", q: "deploy" }, key: "thread:request", focus: true });
    expect(inboxTrayOpen()).toMatchObject({
      filters: { ...DEFAULT_INBOX_FILTERS, tab: "history", q: "deploy" }, key: "thread:request", focus: true,
    });
  });

  it("numbers each request, so an open tray follows a second entry", () => {
    openInboxTray();
    const first = inboxTrayOpen()!;
    openInboxTray({ filters: { tab: "journal" } });
    const second = inboxTrayOpen()!;
    expect(second.nonce).toBeGreaterThan(first.nonce);
    expect(second.filters.tab).toBe("journal");
  });

  it("toggles from the bell: opens when closed, closes when open, never both", () => {
    toggleInboxTray({ focus: true });
    expect(inboxTrayOpen()?.focus).toBe(true);
    toggleInboxTray({ focus: true });
    expect(inboxTrayOpen()).toBeNull();
  });
});
