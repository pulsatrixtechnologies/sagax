import { afterEach, describe, expect, it } from "vitest";

import { setLocale } from "./i18n";
import { localModelSubtext } from "./local-model-label";

afterEach(() => setLocale("en"));

describe("local model second line", () => {
  it("has none when the computer is the person's own and the name is unique", () => {
    expect(localModelSubtext({})).toBeUndefined();
  });

  it("says who shares a model from another person's computer, in English and French, whole", () => {
    expect(localModelSubtext({ sharedBy: "Ada Nimbus-Lachance" })).toBe("Shared by Ada Nimbus-Lachance");
    setLocale("fr");
    expect(localModelSubtext({ sharedBy: "Ada Nimbus-Lachance" })).toBe("Partagé par Ada Nimbus-Lachance");
  });

  it("adds the server beside it when a name is duplicated", () => {
    expect(localModelSubtext({ server: "Demo studio" })).toBe("Demo studio");
    expect(localModelSubtext({ sharedBy: "Ada Nimbus", server: ":4100" })).toBe("Shared by Ada Nimbus · :4100");
  });
});
