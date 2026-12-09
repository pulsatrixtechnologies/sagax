import type { Plugin } from "vite";
import { pageDocument } from "../../../../server/pages/published-pages-render.ts";
import { pageCsp } from "../../../../shared/published-pages.ts";
import { pageActionsDemo } from "../../../../src/gallery/page-actions/demo.ts";
import { pageActionsFixture, fixtureCapabilities, type DemoRule } from "./fixture.ts";

export function galleryPageActions(): Plugin {
  return {
    name: "gallery-page-actions",
    configureServer(server) {
      let fixture: ReturnType<typeof pageActionsFixture> | undefined;
      server.httpServer?.once("close", () => fixture?.close());
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        if (!url.pathname.startsWith("/gallery/page-actions/")) return next();
        fixture ??= pageActionsFixture();
        const route = url.pathname.slice("/gallery/page-actions".length);
        if (route === "/frame") {
          res.setHeader("content-security-policy", pageCsp("html"));
          res.setHeader("content-type", "text/html; charset=utf-8");
          res.end(pageDocument({ kind: "html", title: "Suivi du service", content: pageActionsDemo(url.searchParams.has("before")) }, {
            theme: url.searchParams.get("theme") === "dark" ? "dark" : "light",
            capabilities: fixtureCapabilities,
          }));
          return;
        }
        if (route === "/setup" && req.method === "POST") {
          fixture.close();
          fixture = pageActionsFixture(!url.searchParams.has("draft"));
          fixture.rule((url.searchParams.get("rule") ?? "none") as DemoRule);
          if (url.searchParams.has("drop")) fixture.product.dropResponse();
        }
        if (route === "/product" && req.method === "POST") {
          fixture.product.changeDirectly(42, "summary", "Imprimante remplacée par le soutien");
        }
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.setHeader("cache-control", "no-store");
        if (route.startsWith("/api/")) {
          const body = req.method === "POST" ? JSON.parse(await readStream(req)) : undefined;
          const answer = await fixture.request(route.replace("/api/pages/demo/", `/api/pages/${fixture.id}/`) + url.search, { method: req.method, body });
          res.statusCode = answer?.status ?? 404;
          res.end(JSON.stringify(answer?.body ?? null));
        } else {
          res.end(JSON.stringify({ writes: fixture.product.writes(), turns: fixture.turns() }));
        }
      });
    },
  };
}

async function readStream(req: AsyncIterable<unknown>): Promise<string> {
  let body = "";
  for await (const chunk of req) body += String(chunk);
  return body || "{}";
}
