// PATCH /api/groups/:id { avatarUrl } stores the group's own picture through
// updateChannel (M-20261207-033, #6664): a stored image is kept, null takes it
// off, anything else is a 400 before the store is touched.
import { describe, expect, it, vi } from "vitest";

import { createUpdateChannel } from "./updateChannel.ts";

const PICTURE = "/api/attachments/crew-photo.png";

function world(group: Record<string, unknown> = {}) {
  const record: Record<string, unknown> = { id: "crew", threadId: "t-crew", name: "Crew", memberIds: [], humanIds: ["pr_ada"], bulletin: "", ...group };
  const patchGroup = vi.fn((_id: string, patch: Record<string, unknown>) => Object.assign(record, patch));
  const host: Record<string, unknown> = {
    store: { group: (id: string) => (id === "crew" ? record : undefined), patchGroup },
    phoneSecretSubmissions: { hasGroup: () => false },
    channelTaskBlocked: () => false,
    channelTurnOpen: () => false,
    failTurnIfMemberLeft: () => undefined,
    audienceChanged: () => undefined,
    storedAvatarExists: (url: string) => url === PICTURE,
  };
  const update = createUpdateChannel(() => host) as (groupId: string, body: unknown) => Record<string, unknown>;
  return { record, patchGroup, update };
}

describe("updateChannel: the group's picture", () => {
  it("keeps a stored image as the group's picture", () => {
    const w = world();
    expect(w.update("crew", { avatarUrl: PICTURE }).avatarUrl).toBe(PICTURE);
    expect(w.patchGroup).toHaveBeenCalledWith("crew", { avatarUrl: PICTURE });
  });

  it("takes the picture off with null", () => {
    const w = world({ avatarUrl: PICTURE });
    w.update("crew", { avatarUrl: null });
    expect(w.patchGroup).toHaveBeenCalledWith("crew", { avatarUrl: undefined });
    expect(w.record.avatarUrl).toBeUndefined();
  });

  it("refuses an image this server does not hold, and a bot pair's picture, without touching the store", () => {
    const w = world();
    expect(() => w.update("crew", { avatarUrl: "/api/attachments/missing.png" })).toThrow(expect.objectContaining({ status: 400 }));
    expect(() => w.update("crew", { avatarUrl: "https://example.test/a.png" })).toThrow(expect.objectContaining({ status: 400 }));
    const pair = world({ dm: true });
    expect(() => pair.update("crew", { avatarUrl: PICTURE })).toThrow(/only a group/);
    expect(w.patchGroup).not.toHaveBeenCalled();
    expect(pair.patchGroup).not.toHaveBeenCalled();
  });

  it("refuses a picture the viewer cannot open, and keeps one they already can (#6675)", () => {
    const ben = orgWorld("pr_ben");
    expect(() => ben.update("crew", { avatarUrl: PICTURE })).toThrow(/you can already open/);
    expect(ben.patchGroup).not.toHaveBeenCalled();
    const ada = orgWorld("pr_ada");
    expect(ada.update("crew", { avatarUrl: PICTURE }).avatarUrl).toBe(PICTURE);
    ada.update("crew", { avatarUrl: null });
    expect(ada.patchGroup).toHaveBeenLastCalledWith("crew", { avatarUrl: undefined });
  });
});

function orgWorld(viewer: string) {
  const record: Record<string, unknown> = { id: "crew", threadId: "t-crew", name: "Crew", memberIds: [], humanIds: ["pr_ada"], bulletin: "" };
  const patchGroup = vi.fn((_id: string, patch: Record<string, unknown>) => Object.assign(record, patch));
  const host: Record<string, unknown> = {
    store: { group: (id: string) => (id === "crew" ? record : undefined), patchGroup },
    phoneSecretSubmissions: { hasGroup: () => false },
    channelTaskBlocked: () => false,
    channelTurnOpen: () => false,
    failTurnIfMemberLeft: () => undefined,
    audienceChanged: () => undefined,
    storedAvatarExists: (url: string) => url === PICTURE,
    privateThreads: () => true,
    attachmentSeenBy: (_name: string, person: string) => person === "pr_ada",
    scopedThreadViewer: () => viewer,
  };
  const update = createUpdateChannel(() => host) as (groupId: string, body: unknown) => Record<string, unknown>;
  return { patchGroup, update };
}
