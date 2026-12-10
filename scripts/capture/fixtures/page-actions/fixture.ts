import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { RequestAuth } from "../../../../server/auth/request-auth.ts";
import { pageActionFingerprint } from "../../../../server/pages/page-action-consent.ts";
import { PageDataApprovals } from "../../../../server/pages/page-data-approvals.ts";
import { PageSources } from "../../../../server/pages/page-sources.ts";
import { PublishedPages } from "../../../../server/pages/published-pages.ts";
import { createPageDataRoutes } from "../../../../server/routes/page-data.ts";
import { PASS, type RouteContext } from "../../../../server/routes/table.ts";
import { pageActionsDemo, demoActions } from "../../../../src/gallery/page-actions/demo.ts";
import { pageActionsProduct } from "./product.ts";

export type DemoRule = "none" | "allow" | "ask" | "deny";

export function pageActionsFixture(publish = true) {
  const dataDir = mkdtempSync(join(tmpdir(), "sagax-page-demo-"));
  const pages = new PublishedPages(dataDir);
  const product = pageActionsProduct();
  const proposed = pages.propose({ ownerId: "person-a", title: "Suivi du service", kind: "html", content: pageActionsDemo(), botId: "demo-bot", threadId: "demo-thread" });
  if (!proposed.ok) throw new Error(proposed.error);
  const id = proposed.page.id;
  const activate = (consent: boolean, version = 1) => pages.publish(id, {
    version, access: "private", expiresAt: null, by: "person-a",
    ...(consent ? { actionFingerprint: pageActionFingerprint(pages.capabilities(id, version)?.actions ?? []) } : {}),
  });
  if (publish) activate(true);
  let rule: DemoRule = "none";
  let calls = 0;
  let turns = 0;
  const routes = createPageDataRoutes({
    pages,
    reader: (auth) => auth.kind === "session" && auth.session.principalId ? { principalId: auth.session.principalId, computerOwner: false } : null,
    botAct: (auth) => auth.kind === "session" && auth.session.ephemeral === true,
    approvals: new PageDataApprovals(null),
    sources: new PageSources(),
    model: { ask: async () => { turns++; throw new Error("Unexpected model call"); } },
    actions: {
      dataDir,
      session: async (principal, _bot, work) => {
        if (principal !== "person-a") throw new Error("Wrong connector identity");
        calls++;
        return work(product.session);
      },
      invalidate: () => undefined,
    },
    connectors: {
      principal: (viewer) => viewer.principalId ?? "",
      accounts: () => [],
      hub: () => { throw new Error("Unexpected generic connector call"); },
      verdict: (_viewer, input) => input.readOnly ? { rule: "none", by: null, acts: false } : { rule, by: rule === "none" ? null : "person", acts: false },
    },
  });

  const auth = (principalId: string, botAct: boolean) =>
    ({ kind: "session", via: "cookie", scopes: ["client"], session: { principalId, ephemeral: botAct } }) as unknown as RequestAuth;
  async function request(path: string, options: { method?: string; body?: unknown; person?: string; botAct?: boolean } = {}) {
    const url = new URL(path, "http://localhost");
    const output: { status: number; body: unknown } = { status: 404, body: { error: "Fixture route not found" } };
    const result = await routes({
      req: { headers: {} } as IncomingMessage,
      res: { setHeader: () => undefined } as unknown as ServerResponse,
      url,
      path: url.pathname,
      method: options.method ?? "GET",
      auth: auth(options.person ?? "person-a", options.botAct ?? false),
      readBody: (async () => options.body) as RouteContext["readBody"],
      json: ((_res, status, body) => { output.status = status; output.body = body; }) as RouteContext["json"],
    });
    return result === PASS ? null : output;
  }
  return {
    id, pages, product, activate, request, calls: () => calls, turns: () => turns,
    rule: (value: DemoRule) => { rule = value; },
    close: () => rmSync(dataDir, { recursive: true, force: true }),
  };
}

export const fixtureCapabilities = { data: [], viewer: false, open: false, files: [], actions: demoActions };
