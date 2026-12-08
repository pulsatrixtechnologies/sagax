// A group's own picture (M-20261207-033, #6664): a stored image like a bot's,
// removed with null, refused for a bot pair and a conversation between two
// people, and read by whoever sees a group that wears it.
import { describe, expect, it } from "vitest";

import { changesGroupPicture, checkedGroupPicture, groupPictureUse } from "./group-picture.ts";

const PICTURE = "/api/attachments/3f2a9c1e-acme.png";
const stored = (url: string) => url === PICTURE;

describe("checkedGroupPicture", () => {
  it("keeps a stored image of this server", () => {
    expect(checkedGroupPicture({}, PICTURE, stored)).toBe(PICTURE);
  });

  it("removes the picture with null or an empty string", () => {
    expect(checkedGroupPicture({}, null, stored)).toBeUndefined();
    expect(checkedGroupPicture({}, "", stored)).toBeUndefined();
  });

  it("refuses an address outside the attachment store, a script-capable type and a file it does not hold", () => {
    for (const value of ["https://example.test/a.png", "/api/attachments/a.svg", "/api/attachments/../secrets.png", 42, {}]) {
      expect(() => checkedGroupPicture({}, value, stored)).toThrow(expect.objectContaining({ status: 400 }));
    }
    expect(() => checkedGroupPicture({}, "/api/attachments/gone.png", stored)).toThrow(/existing stored image/);
  });

  it("gives no picture to a bot pair or a conversation between two people", () => {
    expect(() => checkedGroupPicture({ dm: true }, PICTURE, stored)).toThrow(expect.objectContaining({ status: 400 }));
    expect(() => checkedGroupPicture({ peopleDm: true }, null, stored)).toThrow(/only a group/);
  });

  it("refuses a stored image the person cannot open, and still clears without asking (#6675)", () => {
    const held = "/api/attachments/held-photo.png";
    expect(() => checkedGroupPicture({}, held, () => true, () => false)).toThrow(/you can already open/);
    expect(checkedGroupPicture({}, PICTURE, stored, (url) => url === PICTURE)).toBe(PICTURE);
    expect(checkedGroupPicture({}, null, stored, () => { throw new Error("reads"); })).toBeUndefined();
  });
});

describe("changesGroupPicture", () => {
  it("reads a removal of no picture as no change", () => {
    expect(changesGroupPicture({}, null)).toBe(false);
    expect(changesGroupPicture({ avatarUrl: null }, "")).toBe(false);
    expect(changesGroupPicture({ avatarUrl: PICTURE }, PICTURE)).toBe(false);
    expect(changesGroupPicture({ avatarUrl: PICTURE }, null)).toBe(true);
    expect(changesGroupPicture({}, PICTURE)).toBe(true);
  });
});

describe("groupPictureUse", () => {
  const groups = [{ id: "crew", avatarUrl: PICTURE }, { id: "board", avatarUrl: null }];

  it("is seen when a group that wears it is seen", () => {
    expect(groupPictureUse(groups, PICTURE, (group) => group.id === "crew")).toEqual({ seen: true, referenced: true });
  });

  it("is referenced, not seen, when only hidden groups wear it", () => {
    expect(groupPictureUse(groups, PICTURE, () => false)).toEqual({ seen: false, referenced: true });
  });

  it("is neither for an image no group wears", () => {
    expect(groupPictureUse(groups, "/api/attachments/other.png", () => true)).toEqual({ seen: false, referenced: false });
  });
});
