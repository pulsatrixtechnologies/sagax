import { describe, expect, it } from "vitest";

import { accountIdentityKey } from "./account-identity";

describe("accountIdentityKey: one rule for the same account (M-20261209-024)", () => {
  it("one address, in any case or with spaces, is one account on a solo server", () => {
    expect(accountIdentityKey({ instanceId: "a", email: "Ada@Acme.test" })).toBe(accountIdentityKey({ instanceId: "b", email: " ada@acme.test " }));
    expect(accountIdentityKey({ instanceId: "a", email: "ada@acme.test" })).not.toBe(accountIdentityKey({ instanceId: "b", email: "sam@acme.test" }));
  });
  it("with no address the instance is its own account", () => {
    expect(accountIdentityKey({ instanceId: "a" })).not.toBe(accountIdentityKey({ instanceId: "b" }));
  });
  it("on an organization server the shared sign-in decides, never the address", () => {
    const key = (instanceId: string, sharesSignInWith?: string) => accountIdentityKey({ instanceId, email: "ada@acme.test", sharesSignInWith, orgMode: true });
    expect(key("chatgpt", "codex")).toBe(key("codex"));
    expect(key("a")).not.toBe(key("b"));
  });
});
