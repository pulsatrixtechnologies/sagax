import { describe, expect, it } from "vitest";

import { notificationDenyAction } from "./notification-deny";

const open = {
  bots: [{ messages: [{ card: { requestId: "r1", tool: "Bash", options: ["Allow", "Deny"] } }] }],
  groups: [],
};
const target = { threadId: "t1", requestId: "r1", botId: "scout" };

describe("notificationDenyAction", () => {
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
      bots: [{ messages: [{ card: { requestId: "r1", answered: "allow" } }] }],
      groups: [],
    };
    expect(notificationDenyAction(allowed, target)).toBeNull();
    const denied = {
      bots: [],
      groups: [{ messages: [{ card: { requestId: "r1", answered: "deny" } }] }],
    };
    expect(notificationDenyAction(denied, target)).toBeNull();
    expect(notificationDenyAction({
      bots: [{ messages: [{ card: { requestId: "r1", dismissed: true } }] }],
      groups: [],
    }, target)).toBeNull();
  });

  it("still sends the deny when this screen has not loaded the card", () => {
    expect(notificationDenyAction({ bots: [], groups: [] }, target)).toMatchObject({ behavior: "deny", requestId: "r1" });
  });

  it("does nothing without a thread and a request", () => {
    expect(notificationDenyAction(open, { threadId: "t1" })).toBeNull();
    expect(notificationDenyAction(open, { requestId: "r1" })).toBeNull();
  });
});
