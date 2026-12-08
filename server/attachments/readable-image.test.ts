// A stored image a person names for others to see must be one they already
// read (the card's images now; a bot's or a group's picture with #6675).
import { describe, expect, it } from "vitest";

import { pictureFieldRefusal, pictureReaderId, readableImageRefusal, serverImageReach, type ImageReach } from "./readable-image.ts";

const image = (name: string) => `/api/attachments/${name}`;

describe("readableImageRefusal", () => {
  const reach: ImageReach = {
    stored: (url) => url !== image("gone.png"),
    reads: (person, url) => person === "pr_ann" || url === image("shared.png"),
  };

  it("passes a stored image the person reads", () => {
    expect(readableImageRefusal(image("mine.png"), "pr_ann", reach)).toBeNull();
    expect(readableImageRefusal(image("shared.png"), "pr_ben", reach)).toBeNull();
  });

  it("refuses an address outside the store, a missing file, and a file the person cannot open", () => {
    expect(readableImageRefusal("https://tracker.example.test/pixel.png", "pr_ann", reach)).toMatch(/stored PNG, JPEG, GIF, or WebP/);
    expect(readableImageRefusal(image("notes.pdf"), "pr_ann", reach)).toMatch(/stored PNG, JPEG, GIF, or WebP/);
    expect(readableImageRefusal(image("gone.png"), "pr_ann", reach)).toMatch(/existing stored image/);
    // a file of a conversation Ben does not see, its name known to him
    expect(readableImageRefusal(image("theirs.png"), "pr_ben", reach)).toMatch(/you can already open/);
  });
});

describe("pictureFieldRefusal", () => {
  const stored = (url: string) => url === image("mine.png");
  const reach: ImageReach = {
    stored,
    reads: (person) => person === "pr_ann",
  };

  it("clears on null or an empty string and does not ask who can read", () => {
    const ask = () => { throw new Error("reads"); };
    expect(pictureFieldRefusal(null, stored, { stored, reads: ask }, "pr_ann")).toBeNull();
    expect(pictureFieldRefusal("", stored, { stored, reads: ask }, "pr_ann")).toBeNull();
    expect(pictureFieldRefusal(undefined, stored, reach, "pr_ann")).toBeNull();
  });

  it("keeps the existence check when no reach is wired", () => {
    expect(pictureFieldRefusal(image("mine.png"), stored, undefined, "pr_ben")).toBeNull();
    expect(pictureFieldRefusal(image("gone.png"), stored, undefined, "pr_ann")).toMatch(/existing stored image/);
  });

  it("refuses a stored image the person cannot open (#6675)", () => {
    expect(pictureFieldRefusal(image("mine.png"), stored, reach, "pr_ben")).toMatch(/you can already open/);
    expect(pictureFieldRefusal(image("mine.png"), stored, reach, "pr_ann")).toBeNull();
    expect(pictureFieldRefusal(image("gone.png"), stored, reach, "pr_ann")).toMatch(/existing stored image/);
  });
});

describe("pictureReaderId", () => {
  it("uses the scoped viewer, then the signed-in person, and fails closed when both are blank", () => {
    expect(pictureReaderId(" pr_ann ", "pr_ben")).toBe("pr_ann");
    expect(pictureReaderId("  ", null, "pr_ben")).toBe("pr_ben");
    expect(pictureReaderId(undefined, "")).toBe("");
  });
});

describe("serverImageReach", () => {
  it("asks attachmentSeenBy on an organization server, by the file's name", () => {
    const asked: string[] = [];
    const reach = serverImageReach(() => ({ privateThreads: () => true, attachmentSeenBy: (name, viewer) => (asked.push(`${name}:${viewer}`), viewer === "pr_ann") }));
    expect(reach.reads("pr_ann", image("a.png"))).toBe(true);
    expect(reach.reads("pr_ben", image("a.png"))).toBe(false);
    expect(asked).toEqual(["a.png:pr_ann", "a.png:pr_ben"]);
  });

  it("lets the one person of a personal server read every file", () => {
    const reach = serverImageReach(() => ({ privateThreads: () => false, attachmentSeenBy: () => false }));
    expect(reach.reads("pr_local", image("a.png"))).toBe(true);
  });
});
