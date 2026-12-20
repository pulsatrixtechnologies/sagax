// An app's own web manifest on the web (#6606, GET /api/pages/:id/manifest):
// it carries the app's name and its window address, it is read by a person who
// can open the app and by no one else, and the product's manifest
// (/manifest.webmanifest) keeps its id and its start_url.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import { json, readBody } from "../harness/http.ts";
import { PublishedPages } from "../pages/published-pages.ts";
import type { AppWebManifest } from "../../shared/app-web-manifest.ts";
import { createPublishedPageRoutes } from "./published-pages.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const now = 1_800_000_000_000;
const ORIGIN = "https://sagax.example.com";

type Answer = { status: number; body: Record<string, any> | null };

const session = (principalId?: string): RequestAuth => ({
  kind: "session", via: "cookie", scopes: ["client"],
  session: { id: `s-${principalId ?? "none"}`, ...(principalId ? { principalId } : {}) } as never,
} as RequestAuth);
const ada = session("pr_ada");
const bo = session("pr_bo");

function store() {
  const dir = mkdtempSync(join(tmpdir(), "sagax-app-manifest-"));
  dirs.push(dir);
  return new PublishedPages(dir, () => now);
}

/** A page of Ada's, published and linked, as an app is. */
function app(pages: PublishedPages, title = "Timesheet") {
  const proposed = pages.propose({ botId: "bot1", threadId: "t1", title, kind: "html", content: "<p>x</p>", ownerId: "pr_ada" });
  if (!proposed.ok) throw new Error(proposed.error);
  pages.publish(proposed.page.id, { version: 1, access: "link", expiresAt: null });
  return proposed.page.id;
}

function routes(pages: PublishedPages) {
  return createPublishedPageRoutes({
    pages,
    owner: (auth) => auth.kind === "session" ? auth.session.principalId : undefined,
    isPerson: (auth) => auth.kind === "session" && Boolean(auth.session.principalId),
    origin: () => ORIGIN,
    reachable: () => true,
    now: () => now,
  });
}

async function call(handler: ReturnType<typeof routes>, auth: RequestAuth, path: string): Promise<Answer> {
  const req = new IncomingMessage(new Socket());
  req.method = "GET";
  req.url = path;
  const res = new ServerResponse(req);
  const chunks: Buffer[] = [];
  const done = new Promise<Answer>((resolve) => {
    res.end = ((chunk?: unknown) => {
      if (chunk) chunks.push(Buffer.from(chunk as string));
      resolve({ status: res.statusCode, body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null });
      return res;
    }) as typeof res.end;
  });
  await handler({ req, res, url: new URL(`http://x${path}`), path: new URL(path, "http://x").pathname, method: "GET", auth, json, readBody });
  return done;
}

describe("an app's own web manifest (#6606)", () => {
  it("carries the app's name and its window address, for a person who can open it", async () => {
    const pages = store();
    const id = app(pages);
    const answer = await call(routes(pages), ada, `/api/pages/${id}/manifest`);
    expect(answer.status).toBe(200);
    const manifest = (answer.body!.manifest ?? answer.body) as AppWebManifest;
    expect(manifest.name).toBe("Timesheet");
    expect(manifest.start_url).toBe(`${ORIGIN}/artifact-window#bot=bot1&artifact=page%3A${id}`);
    expect(manifest.id).toBe(`/apps/${id}`);
    expect(manifest.display).toBe("standalone");
    expect(manifest.icons.map((icon) => icon.src)).toEqual(["/app-icon-192.png", "/app-icon-512.png"]);
  });

  it("is not read by a person who cannot open the app, nor of a page that is not there", async () => {
    const pages = store();
    const id = app(pages);
    expect((await call(routes(pages), bo, `/api/pages/${id}/manifest`)).status).toBe(403);
    expect((await call(routes(pages), bo, "/api/pages/none000000/manifest")).status).toBe(404);
    expect((await call(routes(pages), session(), `/api/pages/${id}/manifest`)).status).toBe(403);
  });

  it("leaves the product's manifest at its id and start_url", () => {
    const product = JSON.parse(readFileSync(fileURLToPath(new URL("../../public/manifest.webmanifest", import.meta.url)), "utf8")) as AppWebManifest;
    expect(product.id).toBe("/");
    expect(product.start_url).toBe("/");
    expect(product.name).not.toBe("");
  });

});
