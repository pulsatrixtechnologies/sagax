// A stored image a person names for others to see must be one they already
// read (the card's images now; a bot's or a group's picture with #6675).
import { describe, expect, it } from "vitest";

import { readableImageRefusal, serverImageReach, type ImageReach } from "./readable-image.ts";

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
