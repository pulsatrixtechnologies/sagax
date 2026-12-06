// The profile's summary read (#6179): the figures when the server has the route, nothing (and no second ask) when it
// does not; and the newest pinned note, named through the source it lives in.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { loadProfileSummary, newestPinnedNote } from "./profile-summary";
import { resetServerFeatures, serverFeature } from "./server-features";

const SUMMARY = { memory: { notes: 12, proposals: 1, pinned: null }, computers: null };
const noRoute = () => Object.assign(new Error("no route"), { status: 404, body: { error: "no route: GET /api/me/profile-summary" } });

beforeEach(() => resetServerFeatures());

describe("loadProfileSummary", () => {
  it("answers the server's figures and notes that the server has them", async () => {
    const request = vi.fn(async () => SUMMARY);
    expect(await loadProfileSummary(request)).toEqual(SUMMARY);
    expect(request).toHaveBeenCalledWith("/api/me/profile-summary");
    expect(serverFeature("profileSummary")).toBe("yes");
  });

  it("answers nothing on a server from before the route, and does not ask it again", async () => {
    const request = vi.fn(async () => { throw noRoute(); });
    expect(await loadProfileSummary(request)).toBeNull();
    expect(serverFeature("profileSummary")).toBe("no");
    expect(await loadProfileSummary(request)).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("answers nothing when the server cannot be reached or says something else", async () => {
    expect(await loadProfileSummary(async () => { throw new Error("offline"); })).toBeNull();
    expect(await loadProfileSummary(async () => ({ error: "later" }))).toBeNull();
    expect(serverFeature("profileSummary")).toBe("unknown");
  });
});

describe("newestPinnedNote", () => {
  const sources = async () => ({ sources: [{ id: "bot:ada", kind: "bot" as const, name: "Ada's memory", mayWrite: true, botId: "ada" }], perspicax: { available: false } });
  const browse = vi.fn(async () => ({ folders: [], mayWrite: true, notes: [{ id: "memory/checklist.md", title: "Release checklist", updatedAt: 42 }] }));

  it("names the newest pin from the one source it lives in", async () => {
    browse.mockClear();
    expect(await newestPinnedNote(["bot:ada|memory/checklist.md", "bot:nimbus|x"], { sources, browse })).toEqual({ key: "bot:ada|memory/checklist.md", title: "Release checklist", source: "Ada's memory", updatedAt: 42 });
    expect(browse).toHaveBeenCalledTimes(1);
  });

  it("is nothing without a pin, for a pin whose note or source is gone, or when the read fails", async () => {
    expect(await newestPinnedNote([], { sources, browse })).toBeNull();
    expect(await newestPinnedNote(["bot:ada|gone.md"], { sources, browse })).toBeNull();
    expect(await newestPinnedNote(["bot:gone|memory/checklist.md"], { sources, browse })).toBeNull();
    expect(await newestPinnedNote(["no-separator"], { sources, browse })).toBeNull();
    expect(await newestPinnedNote(["bot:ada|memory/checklist.md"], { sources: async () => { throw new Error("offline"); }, browse })).toBeNull();
  });
});
