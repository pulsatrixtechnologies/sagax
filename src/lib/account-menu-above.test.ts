// @vitest-environment happy-dom
// The account menu kept open above the name is a switch the owner left off by
// default (D-20261117-010). Absent means the menu stays behind the name, the
// reference look. A stored "on" (#5016) still puts the rows up there.
import { afterEach, describe, expect, it } from "vitest";

import { accountMenuAbove } from "./account-menu-above";

afterEach(() => {
  localStorage.clear();
});

describe("account menu above the name", () => {
  it("is off when the person has not chosen, so the menu stays behind the name (D-20261117-010)", () => {
    localStorage.removeItem(accountMenuAbove.key);
    expect(accountMenuAbove.get()).toBe("off");
  });

  it("still reads on for a person who turned it on (#5016)", () => {
    accountMenuAbove.set("on");
    expect(accountMenuAbove.get()).toBe("on");
  });

  it("stays off once the person turns it off", () => {
    accountMenuAbove.set("off");
    expect(accountMenuAbove.get()).toBe("off");
  });
});
