// [D-20261210-032] While public links are closed, propose_page and the bot act
// that sets who can see a page say so up front. While open, those results
// stay byte for byte what they were.
import type { ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";

import { callTool, type ToolCallContext } from "../drivers/agents-call.ts";
import type { HarnessClient } from "../drivers/agents-client.ts";
import { pageShareActText, PUBLIC_LINKS_CLOSED } from "./published-pages-answers.ts";
import { createInternalMemoryRoutes, type InternalMemoryDeps } from "../routes/internal-memory.ts";
import type { InternalRouteContext } from "../routes/internal-route.ts";

const OPEN = 'Proposed page pg_sample01, version 1. It is NOT published: the person reviews it on its card and decides whether to publish it and who can see it. Do not say it is online. To revise it, call propose_page again with page_id "pg_sample01".';
const ARGS = { title: "Quarterly figures", kind: "html", content: "<p>Hi</p>" };

function context(body: Record<string, unknown>): ToolCallContext {
  const apiResponse = vi.fn<HarnessClient["apiResponse"]>(async () => ({ ok: true, status: 201, body }));
  return {
    botId: "bot-scout", threadId: "thread-scout", depth: 0, coordinating: false, externalRuntime: false, sharedComputers: false,
    client: { api: async () => ({}), apiResponse },
  };
}

describe("the bot is told up front when public links are closed [D-20261210-032]", () => {
  it("propose_page carries the sentence only while closed, and is unchanged while open", async () => {
    const open = await callTool("propose_page", ARGS, context({ messageId: "m1", pageId: "pg_sample01", version: 1 }));
    const closed = await callTool("propose_page", ARGS, context({ messageId: "m1", pageId: "pg_sample01", version: 1, publicLinksOff: true }));
    expect(open.text).toBe(OPEN);
    expect(closed.text).toBe(`${PUBLIC_LINKS_CLOSED} ${OPEN}`);
    expect(open.text).not.toContain(PUBLIC_LINKS_CLOSED);
  });

  it("the card route sets the flag only while public links are closed", async () => {
    const post = async (linkSharing: boolean | undefined) => {
      const route = createInternalMemoryRoutes({
        confinedWrites: { carries: () => undefined, waits: () => false, ask: () => { throw new Error("an ordinary turn asks nothing"); } },
        bot: () => ({ id: "bot-1", name: "Ada", color: "blue" }),
        ownsThread: () => true,
        requireActive: () => undefined,
        isConfidentialThread: () => false,
        isPerspicax: () => false,
        botByThread: () => ({ id: "bot-1", name: "Ada", color: "blue" }),
        ...(linkSharing === undefined ? {} : { pagesLinkSharing: () => linkSharing }),
        proposePublishedPage: () => ({ ok: true, page: { id: "pg_sample01" }, version: { n: 1 } }),
        createCard: ({ proposePage }: Parameters<InternalMemoryDeps["createCard"]>[0]) => {
          const proposed = proposePage({ title: "Quarterly figures", kind: "html", content: "<p>Hi</p>" });
          if (!proposed.ok) return { ok: false as const, status: proposed.status, error: proposed.error };
          return {
            ok: true as const, messageId: "m1", pageId: proposed.pageId, version: proposed.version,
            ...(proposed.publicLinksOff ? { publicLinksOff: true as const } : {}),
          };
        },
      } as unknown as InternalMemoryDeps);
      const sent: Array<{ status: number; body: Record<string, unknown> }> = [];
      const ctx: InternalRouteContext = {
        res: {} as ServerResponse,
        path: "/api/internal/options-card",
        method: "POST",
        json: ((_res, status, body) => { sent.push({ status, body: body as Record<string, unknown> }); }) as InternalRouteContext["json"],
        capability: { botId: "bot-1", threadId: "t-1", generation: "g-1" },
        readBody: async () => ({ tool: "propose_page", ...ARGS }),
      };
      await route(ctx);
      return sent[0]!;
    };
    const closed = await post(false);
    expect(closed.status).toBe(201);
    expect(closed.body.publicLinksOff).toBe(true);
    const opened = await post(true);
    expect(opened.body.publicLinksOff).toBeUndefined();
    expect(JSON.stringify(opened.body)).toBe(JSON.stringify({ messageId: "m1", pageId: "pg_sample01", version: 1 }));
    const untouched = await post(undefined);
    expect(JSON.stringify(untouched.body)).toBe(JSON.stringify(opened.body));
  });

  it("the act that sets sharing carries the sentence only while closed", () => {
    const published = JSON.stringify({ page: { id: "pg_sample01", access: "org" } });
    const share = { method: "POST", path: "/api/pages/pg_sample01/publish", body: { version: 1, access: "org", expiresAt: null } };
    expect(pageShareActText(published, { ...share, linkSharing: false })).toBe(`${PUBLIC_LINKS_CLOSED} ${published}`);
    expect(pageShareActText(published, { ...share, linkSharing: true })).toBe(published);
    const moved = { method: "PATCH", path: "/api/pages/pg_sample01", body: { access: "private" } };
    expect(pageShareActText(published, { ...moved, linkSharing: false })).toContain(PUBLIC_LINKS_CLOSED);
    expect(pageShareActText(published, { ...moved, linkSharing: true })).toBe(published);
    // a rename is not that tool: the result stays as it was
    const renamed = JSON.stringify({ page: { id: "pg_sample01", title: "Later" } });
    expect(pageShareActText(renamed, { method: "PATCH", path: "/api/pages/pg_sample01", body: { title: "Later" }, linkSharing: false })).toBe(renamed);
    const refused = JSON.stringify({ error: "Your organization turned off public links for pages. Choose My organization instead.", code: "link_sharing_off" });
    expect(pageShareActText(refused, { method: "POST", path: "/api/pages/pg_sample01/publish", body: { access: "link" }, linkSharing: false }).startsWith(PUBLIC_LINKS_CLOSED)).toBe(true);
  });
});
