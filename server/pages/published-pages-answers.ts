// The answers the published-page routes give when the organization's policy
// or the store refuses (server/routes/published-pages.ts). The public-links
// sentences live in pages-policy.ts and are re-exported here. One place, so
// a route file that holds many routes does not carry the same two sentences
// twice, and so the codes the app reads (pageErrorText) have one home.
import type { PageError } from "./published-pages.ts";
import { PUBLIC_LINKS_CLOSED } from "./pages-policy.ts";

export { LINK_SHARING_OFF, PAGES_LINK_MANAGED, PUBLIC_LINKS_CLOSED } from "./pages-policy.ts";

/** One page id under the pages API, or that id plus publish. The segments are
 * checked in code: a route-shaped pattern here would be listed as a route. */
function pageSharePath(requestPath: string): boolean {
  const parts = requestPath.split("/");
  if (parts[0] !== "" || parts[1] !== "api" || parts[2] !== "pages") return false;
  const id = parts[3];
  if (!id || !/^[\w-]+$/.test(id)) return false;
  return parts.length === 4 || (parts.length === 5 && parts[4] === "publish");
}

/** A bot act that publishes a page or changes who can see it. */
export function pageShareWrite(method: string, path: string, body: unknown): boolean {
  if (!pageSharePath(path)) return false;
  if (method.toUpperCase() === "POST" && path.endsWith("/publish")) return true;
  return method.toUpperCase() === "PATCH" && Boolean(body) && typeof body === "object" && !Array.isArray(body) && "access" in (body as object);
}

/** That act's tool result. Closed: the sentence first. Open, or any other
 * act: `text` unchanged, byte for byte. */
export function pageShareActText(text: string, input: { method: string; path: string; body?: unknown; linkSharing: boolean }): string {
  return input.linkSharing === false && pageShareWrite(input.method, input.path, input.body) ? `${PUBLIC_LINKS_CLOSED} ${text}` : text;
}

/** The organization does not allow reader comments on pages. */
export const READER_COMMENTS_OFF = { error: "Your organization does not allow reader comments on pages.", code: "reader_comments_off" };

/** Whether a store call refused. Pure. */
export function failed(result: unknown): result is PageError {
  return Boolean(result) && typeof result === "object" && (result as { ok?: unknown }).ok === false;
}
/** The body a refused store call answers, whatever its status. */
export function pageErrorBody(result: PageError): { error: string; code: string } {
  return { error: result.error, code: result.code };
}
