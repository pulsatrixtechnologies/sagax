// #6378: the page list says when declared data last refreshed, or why it failed.
import { describe, expect, it } from "vitest";

import { t } from "@/lib/i18n";
import { relativeTime } from "@/lib/memory";
import { pageRefreshStatus } from "./PublishedPages";

const schedule = { enabled: true, intervalSeconds: 600, at: null as number | null, waiting: false, error: "" };

describe("pageRefreshStatus (#6378)", () => {
  it("shows the last error, a wait for an answer, and the last run", () => {
    expect(pageRefreshStatus(undefined)).toBeNull();
    expect(pageRefreshStatus({ ...schedule, enabled: false })).toBeNull();
    expect(pageRefreshStatus(schedule)).toBeNull();
    expect(pageRefreshStatus({ ...schedule, waiting: true })?.text).toBe(t("pages.refreshQueued"));
    expect(pageRefreshStatus({ ...schedule, at: 1, error: "down" })).toMatchObject({ text: t("pages.refreshFailed"), error: "down", detail: "down" });
    const at = 1_700_000_000_000;
    const now = at + 60_000;
    expect(pageRefreshStatus({ ...schedule, at }, now)?.text).toBe(t("pages.refreshed", { when: relativeTime(at, now) }));
  });
});
