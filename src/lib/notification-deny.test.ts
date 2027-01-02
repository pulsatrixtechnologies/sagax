import { describe, expect, it, vi } from "vitest";

import { notificationDenyAction } from "./notification-deny";

const open = {
  bots: [{ threadId: "t1", messages: [{ card: { requestId: "r1", tool: "Bash", options: ["Allow", "Deny"] } }] }],
  groups: [],
};
const target = { threadId: "t1", requestId: "r1", botId: "scout" };

describe("notificationDenyAction", () => {
  it("reports a failed denial to the desktop without another action", () => {
    const notify = vi.fn();
    vi.stubGlobal("window", { ogb: { notify } });
    try {
      const action = notificationDenyAction(open, target)!;
      action.onError?.("Internal detail");
      expect(notify).toHaveBeenCalledOnce();
      expect(notify.mock.calls[0]![0]).toMatchObject({ target, body: expect.stringContaining("not denied") });
      expect(notify.mock.calls[0]![0]).not.toHaveProperty("actions");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("denies an open approval and never offers allow or always", () => {
    expect(notificationDenyAction(open, target)).toMatchObject({
      type: "decideRequest",
      threadId: "t1",
      requestId: "r1",
      behavior: "deny",
      message: "Denied by the user.",
      settle: { answered: "deny" },
      resumes: true,
    });
    expect(notificationDenyAction(open, target)).not.toMatchObject({ behavior: "allow" });
    expect(notificationDenyAction(open, target)).not.toHaveProperty("always");
    expect(notificationDenyAction(open, target)).not.toHaveProperty("rule");
  });

  it("a later answer already on the card is left as it is", () => {
    const allowed = {
      bots: [{ threadId: "t1", messages: [{ card: { requestId: "r1", answered: "allow" } }] }],
      groups: [],
    };
    expect(notificationDenyAction(allowed, target)).toBeNull();
    const denied = {
      bots: [],
      groups: [{ threadId: "t1", messages: [{ card: { requestId: "r1", answered: "deny" } }] }],
    };
    expect(notificationDenyAction(denied, target)).toBeNull();
    expect(notificationDenyAction({
      bots: [{ threadId: "t1", messages: [{ card: { requestId: "r1", dismissed: true } }] }],
      groups: [],
    }, target)).toBeNull();
  });

  it("does not mistake a settled card in a different thread for this one", () => {
    const other = { threadId: "other", messages: [{ card: { requestId: "r1", answered: "allow" } }] };
    expect(notificationDenyAction({ bots: [other], groups: [] }, target)?.behavior).toBe("deny");
  });

  it("still sends the deny when this screen has not loaded the card", () => {
    expect(notificationDenyAction({ bots: [], groups: [] }, target)).toMatchObject({ behavior: "deny", requestId: "r1" });
  });

  it("does nothing without a thread and a request", () => {
    expect(notificationDenyAction(open, { threadId: "t1" })).toBeNull();
    expect(notificationDenyAction(open, { requestId: "r1" })).toBeNull();
  });
});
