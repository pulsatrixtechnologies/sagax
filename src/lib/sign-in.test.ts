import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ComputerControl } from "../../server/computer/computer-control.ts";
import { createSignInCardRoutes, createSignInCardSettlement } from "../../server/routes/sign-in-cards.ts";
import type { RouteContext } from "../../server/routes/table.ts";
import type { BotRecord, Message } from "../../server/store.ts";
import { answerSignIn } from "./sign-in";

const api = vi.hoisted(() => vi.fn());
vi.mock("@/state/store", () => ({ api }));

afterEach(() => {
  api.mockReset();
  vi.unstubAllGlobals();
});

describe("desktop sign-in answer after a lost response", () => {
  it.each([
    ["done", "vm", "viewer-lease"],
    ["cancel", "cloud", "viewer-lease"],
    ["done", "cloud", undefined],
    ["cancel", "vm", undefined],
  ] as const)("replays %s on %s and closes the non-native viewer (lease %s)", async (answer, place, leaseId) => {
    const control = new ComputerControl();
    const ref = { botId: "bot", threadId: "thread", messageId: "card", site: "example.com", place };
    if (leaseId) control.acquireLease(ref.botId, leaseId);
    else control.take(ref.botId);
    control.requestHelp(ref.botId, "sign in", ref);
    const answerCardNode = vi.fn(() => true);
    const message = {
      id: ref.messageId, kind: "signin", signIn: { site: ref.site, url: "https://example.com", place },
    } as Message;
    const route = createSignInCardRoutes({ settle: createSignInCardSettlement({
      store: {
        bot: () => ({ id: ref.botId }) as BotRecord,
        activePath: () => [message],
        patchMessage: (_thread, _id, patch) => Object.assign(message, patch),
      },
      connectorThread: () => ({}),
      handSignInPlaceBack: (bot, messageId, _place, explicitAnswer, viewerLeaseId) =>
        control.settleSignInHelp(messageId, bot.id, explicitAnswer, viewerLeaseId),
      desktopHeld: (botId) => control.snapshot(botId).held,
      viewerHandbackPending: (messageId, viewerLeaseId) => control.viewerHandbackPending(messageId, viewerLeaseId),
      answerCardNode,
    }) });
    const send = async (path: string, init: RequestInit) => {
      const req = new IncomingMessage(new Socket());
      const res = new ServerResponse(req);
      const json = vi.fn<RouteContext["json"]>();
      await route({
        req, res, url: new URL(path, "http://localhost"), path, method: init.method ?? "GET",
        auth: { kind: "loopback", scopes: ["admin"] },
        json, readBody: async () => JSON.parse(String(init.body)),
      });
      expect(json).toHaveBeenCalledExactlyOnceWith(res, 200, expect.any(Object));
      return json.mock.calls[0]?.[2];
    };
    api.mockImplementation(send).mockImplementationOnce(async (path, init) => {
      await send(path, init);
      throw new Error("Response lost");
    });

    const state: { open: boolean; contextId: string; lease?: { id: string } } = {
      open: true, contextId: ref.botId, lease: leaseId ? { id: leaseId } : undefined,
    };
    const close = vi.fn(async () => {
      expect(control.snapshot(ref.botId).held).toBe(Boolean(leaseId));
      state.open = false;
      if (leaseId) control.releaseLease(ref.botId, leaseId);
    });
    vi.stubGlobal("window", { ogb: { desktopViewer: { currentState: async () => state, close } } });

    await expect(answerSignIn(ref, answer)).rejects.toThrow("Response lost");
    expect(state.open).toBe(true);
    expect(close).not.toHaveBeenCalled();
    if (leaseId) {
      state.lease = { id: "different-lease" };
      await answerSignIn(ref, answer);
      expect(close).not.toHaveBeenCalled();
      state.lease = { id: leaseId };
    }
    await answerSignIn(ref, answer);
    expect(close).toHaveBeenCalledExactlyOnceWith(ref.botId, leaseId);
    expect(state.open).toBe(false);
    expect(control.snapshot(ref.botId).held).toBe(false);
    expect(answerCardNode).toHaveBeenCalledTimes(1);
  });
});
