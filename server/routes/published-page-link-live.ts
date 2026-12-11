// A reading link follows its self-refreshing page live (D-20261211-002):
// whoever may read the link, signed in or not, sees its person's later
// refreshes without reloading, like the person's own open page. Before the
// auth gate, with the reading link's own checks (the same 404 as the
// wrapper for anything else), on that one page only:
//   GET /pages/live/<token>   the link's own stream (server/pages/page-live.ts):
//       event: page.changed { change: "data" }, never an id, never a person
//   GET /pages/data/<token>   { value, at } the page's stored last data, read
//       only (D-20261210-033, "Les dernières données"): what its frame gets
// The reader never runs the source and never reaches its person's tools: the
// stream says that something changed, the data route reads what is stored.
import type { IncomingMessage, ServerResponse } from "node:http";

import type { PageRecord } from "../pages/page-record-types.ts";
import type { PublicPageOptions } from "./published-page-types.ts";

const JSON_HEADERS = { "content-type": "application/json", "cache-control": "no-store", "content-security-policy": "default-src 'none'; frame-ancestors 'none'" };

/** Answer a reading link's stream or data. `page` is the page the link opens
 * for this reader with the wrapper's own checks, null otherwise. */
export function serveLinkFollow(options: Pick<PublicPageOptions, "sourceData" | "linkLive">, req: IncomingMessage, res: ServerResponse, method: string, what: "live" | "data", page: PageRecord | null): true {
  // only a page that refreshes itself has anything to follow
  if (!page?.selfRefresh || (what === "live" && !options.linkLive)) {
    res.writeHead(404, JSON_HEADERS);
    res.end(method === "HEAD" ? undefined : JSON.stringify({ error: "This page does not exist.", code: "not_found" }));
    return true;
  }
  if (what === "data") {
    const data = options.sourceData?.(page) ?? null;
    res.writeHead(200, JSON_HEADERS);
    res.end(method === "HEAD" ? undefined : JSON.stringify({ value: data?.value ?? null, at: data?.at ?? null }));
    return true;
  }
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no", connection: "keep-alive" });
  if (method === "HEAD") {
    res.end();
    return true;
  }
  res.write(": open\n\n");
  const leave = options.linkLive!(page.id, res);
  if (!leave) {
    res.end();
    return true;
  }
  req.on("close", leave);
  res.on("close", leave);
  return true;
}
