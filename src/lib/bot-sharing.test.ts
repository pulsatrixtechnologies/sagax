import { describe, expect, it } from "vitest";

import { accessModeOf, botIsPrivate, personaSharingSummary, sharePillKind } from "./bot-sharing";
import { setLocale } from "./i18n";

describe("botIsPrivate", () => {
  it("is private with no grants and no widened visibility", () => {
    expect(botIsPrivate({})).toBe(true);
    expect(botIsPrivate({ grants: [], directGrants: [] })).toBe(true);
  });

  it("is not private when grants or visibility widen access", () => {
    expect(botIsPrivate({ grants: [{ principalId: "u1" } as never] })).toBe(false);
    expect(botIsPrivate({ directGrants: [{ principalId: "u1" } as never] })).toBe(false);
    expect(botIsPrivate({ visibility: "everyone" })).toBe(false);
    expect(botIsPrivate({ visibility: "admins" })).toBe(false);
    expect(botIsPrivate({ visibility: { people: ["u1"] } })).toBe(false);
  });
});

describe("sharePillKind", () => {
  it("is private when visibility is absent, even if that field was not sent", () => {
    expect(sharePillKind({})).toBe("private");
    expect(accessModeOf({})).toBe("onlyYou");
    expect(sharePillKind({ grants: [], directGrants: [] })).toBe("private");
  });

  it("is shared for grants or a people list, and organization only for everyone or admins", () => {
    expect(sharePillKind({ grants: [{ principalId: "u1" } as never] })).toBe("shared");
    expect(accessModeOf({ directGrants: [{ principalId: "u1" } as never] })).toBe("people");
    expect(sharePillKind({ visibility: { people: ["u1"] } })).toBe("shared");
    expect(sharePillKind({ visibility: "everyone" })).toBe("organization");
    expect(sharePillKind({ visibility: "admins", grants: [{ principalId: "u1" } as never] })).toBe("organization");
  });
});

describe("personaSharingSummary", () => {
  it("uses empty sharing copy only when the bot is private", () => {
    setLocale("en");
    expect(personaSharingSummary({} as never)).toBe("Not shared with anyone yet.");
    expect(personaSharingSummary({ visibility: "everyone" } as never)).not.toBe(
      "Not shared with anyone yet.",
    );
  });
});
