import { describe, expect, it } from "vitest";
import { releaseNotesOpenMode } from "./release-notes-ui";

describe("releaseNotesOpenMode", () => {
  it("opens the pages when this version has highlights, and the long notes otherwise", () => {
    expect(releaseNotesOpenMode(0)).toBe("current");
    expect(releaseNotesOpenMode(3)).toBe("highlights");
  });
});
