import { afterEach, describe, expect, it } from "vitest";

import { closeNotices, noticesOpen, toggleNotices } from "./notices-focus";

describe("notices open state", () => {
  afterEach(() => closeNotices());

  it("toggles the same flag the rail and the shortcut share, and closes when nothing is shown", () => {
    expect(noticesOpen()).toBe(false);
    toggleNotices();
    expect(noticesOpen()).toBe(true);
    toggleNotices();
    expect(noticesOpen()).toBe(false);
    toggleNotices();
    closeNotices();
    expect(noticesOpen()).toBe(false);
  });
});
