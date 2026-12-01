import { expect, it } from "vitest";

import { createApplyDesktopMutationTokenMessage } from "./applyDesktopMutationTokenMessage.ts";

const type = "openmausbot:desktop-mutation-token";
const token = "a".repeat(43);
const companionToken = "b".repeat(43);

function harness() {
  const posted: Record<string, unknown>[] = [];
  const host: Record<string, unknown> = {
    desktopMutationToken: "old-owner",
    companionMutationToken: "old-relay",
    postDesktopPrivateMessage: (message: Record<string, unknown>) => { posted.push(message); return true; },
  };
  return { host, posted, apply: createApplyDesktopMutationTokenMessage(() => host) };
}

it("applies the capability pair and tells the app it took it", () => {
  const { host, posted, apply } = harness();
  expect(apply({ type, token, companionToken })).toBe(true);
  expect(host.desktopMutationToken).toBe(token);
  expect(host.companionMutationToken).toBe(companionToken);
  expect(posted).toEqual([{ type: "openmausbot:desktop-mutation-token-accepted" }]);
});

it("leaves every other private message to the rest of the channel", () => {
  const { host, posted, apply } = harness();
  for (const message of [{ type: "openmausbot:browser-control" }, "not an object", null, []]) {
    expect(apply(message)).toBe(false);
  }
  expect(host.desktopMutationToken).toBe("old-owner");
  expect(posted).toEqual([]);
});

it("refuses a half pair outright, keeping the capabilities it already had", () => {
  for (const message of [{ type, token }, { type, companionToken }, { type, token, companionToken: "short" }]) {
    const { host, posted, apply } = harness();
    expect(() => apply(message)).toThrow(/invalid desktop mutation capabilities/);
    expect(host.desktopMutationToken).toBe("old-owner");
    expect(host.companionMutationToken).toBe("old-relay");
    expect(posted).toEqual([]);
  }
});
