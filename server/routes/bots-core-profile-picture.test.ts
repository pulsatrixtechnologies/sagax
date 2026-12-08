// PATCH /api/bots/:id/profile refuses a picture the person cannot already open (#6675).
import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import type { ImageReach } from "../attachments/readable-image.ts";
import type { BotsCoreRouteDeps } from "./bots-core-deps.ts";
import { createBotsCoreProfileRoutes } from "./bots-core-profile.ts";
import type { RouteContext } from "./table.ts";

const PICTURE = "/api/attachments/crew-photo.png";
const auth = { kind: "loopback", trust: "owner", scopes: ["client"] } as unknown as RequestAuth;

function harness(reach: ImageReach | undefined, viewer = "pr_ada") {
  const bot = { id: "b1", name: "Ada", title: "Helper", description: "Helps", soul: "Be helpful." };
  const patchBotProfile = vi.fn(() => bot);
  const deps = {
    store: { bot: () => bot, patchBotProfile },
    wireBot: (value: unknown) => value,
    storedAvatarExists: (url: string) => url === PICTURE,
    imageReach: reach,
    botEditsNeedOwner: () => false,
    memberOwnsBot: () => true,
    viewerBotLevel: () => "owner",
    lockedLookRefusal: () => null,
    ownerSettingsForbidden: () => null,
    recordPersonaSave: () => undefined,
    broadcast: () => undefined,
    scopedThreadViewer: () => viewer,
    requesterPrincipal: () => viewer,
  } as unknown as BotsCoreRouteDeps;
  const route = createBotsCoreProfileRoutes(deps);
  const sent: Array<{ status: number; body: unknown }> = [];
  const call = (body: unknown) => route({
    req: {} as IncomingMessage,
    res: {} as ServerResponse,
    url: new URL("http://127.0.0.1/api/bots/b1/profile"),
    path: "/api/bots/b1/profile",
    method: "PATCH",
    auth,
    json: ((_res, status, payload) => { sent.push({ status, body: payload }); }) as RouteContext["json"],
    readBody: (async () => body) as RouteContext["readBody"],
  });
  return { call, sent, patchBotProfile };
}

describe("bot profile picture read check", () => {
  it("keeps a stored image when no reach is wired", async () => {
    const h = harness(undefined);
    await h.call({ avatarUrl: PICTURE });
    expect(h.sent[0]?.status).toBe(200);
    expect(h.patchBotProfile).toHaveBeenCalled();
  });

  it("still refuses a file this server does not hold", async () => {
    const h = harness(undefined);
    await h.call({ avatarUrl: "/api/attachments/gone.png" });
    expect(h.sent).toEqual([{ status: 400, body: { error: "avatarUrl must reference an existing stored image" } }]);
    expect(h.patchBotProfile).not.toHaveBeenCalled();
  });

  it("refuses a stored image the viewer cannot open, and keeps one they can (#6675)", async () => {
    const reach: ImageReach = {
      stored: (url) => url === PICTURE,
      reads: (person) => person === "pr_ada",
    };
    const ben = harness(reach, "pr_ben");
    await ben.call({ avatarUrl: PICTURE });
    expect(ben.sent[0]).toMatchObject({ status: 400, body: { error: expect.stringMatching(/you can already open/) } });
    expect(ben.patchBotProfile).not.toHaveBeenCalled();

    const ada = harness(reach, "pr_ada");
    await ada.call({ avatarUrl: PICTURE });
    expect(ada.sent[0]?.status).toBe(200);
    expect(ada.patchBotProfile).toHaveBeenCalledWith("b1", expect.objectContaining({ avatarUrl: PICTURE }));

    ada.sent.length = 0;
    await ada.call({ avatarUrl: null });
    expect(ada.sent[0]?.status).toBe(200);
    expect(ada.patchBotProfile).toHaveBeenLastCalledWith("b1", expect.objectContaining({ avatarUrl: undefined }));
  });
});
