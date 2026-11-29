// @vitest-environment happy-dom
// The wide sidebar can list the account rows above the name (#4541, #5016).
// Absent means off (D-20261117-010): the menu stays behind the name, the
// reference look. "on" shows the rows without opening the menu.
import { afterEach, describe, expect, it } from "vitest";

import { accountMenuAbove } from "./account-menu-above";

afterEach(() => {
  localStorage.clear();
});

describe("account menu above the name", () => {
  it("is off when the person has not chosen (D-20261117-010)", () => {
    localStorage.removeItem(accountMenuAbove.key);
    expect(accountMenuAbove.get()).toBe("off");
  });

  it("stays on once the person turns it on", () => {
    accountMenuAbove.set("on");
    expect(accountMenuAbove.get()).toBe("on");
  });
});
