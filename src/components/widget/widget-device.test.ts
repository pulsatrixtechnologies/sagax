// A widget button that names a place opens it on this device. The Inbox is a
// tray at the sidebar's bell [D-20261212-052]: "open the approvals" opens
// that tray on Waiting and changes no view of the app.
import { afterEach, describe, expect, it, vi } from "vitest";

import { closeInboxTray, inboxTrayOpen } from "@/lib/inbox-tray";
import { performWidgetAppAction } from "./widget-device";

describe("a widget's place buttons", () => {
  afterEach(() => { closeInboxTray(); });

  it("opens the Inbox tray on Waiting for the approvals page, with no view change", () => {
    const dispatch = vi.fn();
    performWidgetAppAction(dispatch, { type: "open_page", page: "approvals" }, "bot-1");
    expect(inboxTrayOpen()).toMatchObject({ filters: { tab: "pending", scope: "all" }, key: null, focus: false });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("still opens the other places as views", () => {
    const dispatch = vi.fn();
    performWidgetAppAction(dispatch, { type: "open_page", page: "routines" }, "bot-1");
    performWidgetAppAction(dispatch, { type: "open_page", page: "team_map" }, "bot-1");
    expect(dispatch.mock.calls.map(([action]) => action)).toEqual([{ type: "showRoutines", botId: "bot-1" }, { type: "showTeamMap" }]);
    expect(inboxTrayOpen()).toBeNull();
  });
});
