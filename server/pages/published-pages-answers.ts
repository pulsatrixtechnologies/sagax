// The answers the published-page routes give when the organization's policy
// or the store refuses (server/routes/published-pages.ts). One place, so a
// route file that holds many routes does not carry the same two sentences
// twice, and so the codes the app reads (pageErrorText) have one home.
import type { PageError } from "./published-pages.ts";

/** The organization's public links are off: publishing to a link, or moving a
 * page to one, answers this. */
export const LINK_SHARING_OFF = { error: "Your organization turned off public links for pages. Choose My organization instead.", code: "link_sharing_off" };

/** [D-20261210-031] On an organization server the app's admin route refuses
 * to write public links. The console keeps writing them. Same sentence as
 * the read-only switch. */
export const PAGES_LINK_MANAGED = { error: "Managed in Perspicax", code: "managed_in_perspicax" };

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
