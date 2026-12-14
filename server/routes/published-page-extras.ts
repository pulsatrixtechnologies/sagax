// The published page's own routes that are not about its sharing (lot R8,
// out of server/routes/published-pages.ts so that file stays under its size
// pin): the person's editor (source and export), their own edit, their
// comments, and the moderation of readers' comments.
import { applyDesignSystem, findDesignSystem } from "../../src/lib/design-systems.ts";
import { geistFace } from "../geist-face.ts";
import { pageDocument } from "../pages/published-pages-render.ts";
import { failed, pageErrorBody } from "../pages/published-pages-answers.ts";
import type { PageError, PageRecord } from "../pages/published-pages.ts";
import { PAGE_SOURCE_READ_BYTES, pageSourceRange } from "../pages/published-pages.ts";
import { pageMayEnter, pageAudienceOf, parsePageAudience } from "../../shared/page-audience.ts";
import { PAGE_KINDS, PAGE_LIMITS, parsePageTitle, type PageKind, type PageTheme } from "../../shared/published-pages.ts";
import { parsePageAnchor, parsePageInvites } from "../../shared/published-pages.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import { pageMayEdit, pageOwnedBy, type PageViewer } from "../pages/published-page-access.ts";
import type { PublishedPageRouteDeps } from "./published-page-types.ts";
import type { RouteHandler } from "./table.ts";

/** What a page's own route needs from the request: never the whole context. */
export type ExtrasContext = Pick<Parameters<RouteHandler>[0], "req" | "res" | "method" | "auth" | "json" | "readBody">;
/** The file name of an exported version: the title as a slug, and its number. */
export function exportFilename(title: string, version: number): string {
  const slug = title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `${slug || "page"}-v${version}.html`;
}

export type Extra = { route: "source" | "export" | "edit" | "comments" | "comment" | "uncomment" | "readerComments" | "readerApprove" | "readerRemove" | "share" | "place" | "invite"; match: RegExpExecArray };

/** The signed-in reader the page routes already use. One path for the editor
 * and for the writing session. */
export function pageViewerOf(deps: PublishedPageRouteDeps, auth: RequestAuth): Exclude<PageViewer, null> {
  const owner = deps.owner(auth);
  return deps.reader?.(auth) ?? (owner !== undefined
    ? { principalId: owner, computerOwner: false }
    : { computerOwner: true });
}

/** Lot R8: the person's editor (source and own edit), their comments, and
 * the moderation of readers' comments. The same rules as the routes above: a
 * person only, their own pages only, another person's page reads exactly
 * like a missing one. Listed editors (#1704) may read the source and save a
 * new version; share, invite and moderation stay with the page's person. */
export async function pageExtras(deps: PublishedPageRouteDeps, ctx: ExtrasContext, extra: Extra) {
  const { req, res, auth, json, readBody } = ctx;
  const { route, match } = extra;
  const page = deps.pages.get(match[1]!);
  const owner = deps.owner(auth);
  // reader() is the signed-in person; on a one-person server there is no
  // principal id and the computer owner manages every page
  const viewer = pageViewerOf(deps, auth);
  const owned = Boolean(page && pageOwnedBy(page, viewer));
  const mayEdit = Boolean(page && pageMayEdit(page, viewer));
  const editorOnly = mayEdit && !owned && (route === "edit" || route === "source" || route === "export");
  if (!page || (!owned && !editorOnly) || (page.conversationOnly && deps.ownerActive?.(page) === false)) {
    return json(res, 404, { error: "This page does not exist.", code: "not_found" });
  }
  const by = viewer.principalId ?? owner;
  const clean = (text: string) => (deps.redact ? deps.redact(text) : text);
  const outcome = (result: PageRecord | PageError) => failed(result) ? json(res, result.status, { error: result.error, code: result.code }) : json(res, 200, { ok: true });
  if (route === "share") {
    const body = await readBody(req) as Record<string, unknown> | null;
    const parsed = parsePageAudience(body);
    if (!parsed.ok) return json(res, 400, { error: parsed.error, code: "bad_audience" });
    const result = deps.pages.share(page.id, parsed.value, by);
    if (failed(result)) return json(res, result.status, pageErrorBody(result));
    const origin = deps.origin(req);
    return json(res, 200, { page: deps.pages.summary(result, origin, deps.reachable(origin)) });
  }
  if (route === "invite") {
    // Share > Add people or groups: the person's own page, their own choice;
    // no admin. Who reads it still follows its access (pageReadable).
    const body = await readBody(req) as Record<string, unknown> | null;
    const invites = parsePageInvites(body, page.ownerId);
    if (!invites) return json(res, 400, { error: "Send { people: [principal ids], teams: [team ids] }.", code: "bad_invites" });
    const result = deps.pages.setInvites(page.id, invites, by);
    if (failed(result)) return json(res, result.status, pageErrorBody(result));
    const origin = deps.origin(req);
    return json(res, 200, { page: deps.pages.summary(result, origin, deps.reachable(origin)) });
  }
  if (route === "place") {
    const body = await readBody(req) as Record<string, unknown> | null;
    const into = body?.into;
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    if ((into !== "room" && into !== "group") || !/^[A-Za-z0-9_-]{1,80}$/.test(id)) {
      return json(res, 400, { error: "Send { into: room or group, id }.", code: "bad_place" });
    }
    const audience = pageAudienceOf(page.audience);
    if (!pageMayEnter(audience, { kind: into, id })) {
      const code = audience.kind === "person" ? "page_audience_person" : "page_audience_mismatch";
      const error = audience.kind === "person"
        ? "This page stays with its person. Choose a room or a group when you share it."
        : "This page is shared with a different room or group.";
      return json(res, 403, { error, code });
    }
    return json(res, 200, { ok: true, audience });
  }
  if (route === "source") {
    // #3488: size and SHA-256 always; ?offset=&limit= (UTF-8 bytes) reads
    // one slice, nextOffset the next one (null at the end)
    const query = new URL(req.url ?? "/", "http://local").searchParams;
    const range = pageSourceRange(query.get("offset"), query.get("limit"));
    if (!range) return json(res, 400, { error: `offset: a byte offset of 0 or more; limit: 1 to ${PAGE_SOURCE_READ_BYTES.max} bytes.`, code: "bad_range" });
    const read = deps.pages.source(page.id, Number(match[2]), range === "whole" ? undefined : range);
    if (!read) return json(res, 404, { error: "This version does not exist.", code: "no_version" });
    return json(res, 200, read);
  }
  if (route === "export") {
    // a self-contained file of one version (#2717): the same document a
    // reader gets, with its theme, Geist and, for a design, its canvas and
    // design system, so it opens and prints (one screen per sheet) anywhere
    const version = page.versions.find((entry) => entry.n === Number(match[2]));
    const content = version ? deps.pages.content(page.id, version.n) : null;
    if (!version || content === null) return json(res, 404, { error: "This version does not exist.", code: "no_version" });
    const asked = new URL(req.url ?? "/", "http://local").searchParams.get("theme");
    const theme: PageTheme = asked === "dark" ? "dark" : "light";
    const title = page.title ?? version.title;
    const html = pageDocument({ kind: version.kind, title, content }, { meta: true, theme, font: geistFace() });
    return json(res, 200, { filename: exportFilename(title, version.n), html });
  }
  if (route === "edit") {
    const body = await readBody(req) as Record<string, unknown> | null;
    const kind = body?.kind;
    if (!PAGE_KINDS.includes(kind as PageKind)) return json(res, 400, { error: "kind: html, markdown, presentation or design.", code: "bad_kind" });
    if (typeof body!.content !== "string" || !body!.content.trim()) return json(res, 400, { error: "content: the page's full text is required.", code: "bad_content" });
    let content: string = body!.content;
    // a design drawn again with the design system the person picked (#2717)
    if (kind === "design" && typeof body!.designSystem === "string") {
      const system = findDesignSystem(deps.pages.designSystems(page.ownerId), body!.designSystem);
      if (!system) return json(res, 400, { error: "designSystem: unknown design system.", code: "bad_design_system" });
      content = applyDesignSystem(content, system);
    }
    if (Buffer.byteLength(content) > PAGE_LIMITS.contentBytes) return json(res, 400, { error: `content: at most ${PAGE_LIMITS.contentBytes / 1024} KB.`, code: "too_large" });
    let title: string | undefined;
    if (body!.title !== undefined) {
      const parsed = parsePageTitle(body!.title);
      if (parsed === null) return json(res, 400, { error: `title: one line, 1 to ${PAGE_LIMITS.title} characters.`, code: "bad_title" });
      title = clean(parsed);
    }
    const input = { kind: kind as PageKind, content: clean(content), ...(title ? { title } : {}), ...(by ? { by } : {}) };
    // An open writing session is the text. A full save must not replace it.
    // With nobody connected, the save is the text and the live document is
    // dropped. The right to edit is checked again inside the queue, on the
    // record this turn reads: an editor removed while the body was read does
    // not commit over the text the removal just filed.
    const result = deps.sessions
      ? await deps.sessions.commitAlone(page.id, (_record) => deps.pages.edit(page.id, input), viewer)
      : deps.pages.edit(page.id, input);
    if (!result.ok) return json(res, result.status, { error: result.error, code: result.code });
    const origin = deps.origin(req);
    return json(res, 201, { page: deps.pages.summary(result.page, origin, deps.reachable(origin)), version: result.version.n });
  }
  if (route === "comments") return json(res, 200, { comments: deps.pages.comments(page.id) });
  if (route === "uncomment") return outcome(deps.pages.removeComment(page.id, match[2]!));
  if (route === "readerComments") return json(res, 200, { comments: deps.pages.readerComments(page.id), enabled: page.readerComments === true, allowed: deps.pages.policy().readerComments });
  if (route === "readerApprove") return outcome(deps.pages.approveReaderComment(page.id, match[2]!, by));
  if (route === "readerRemove") return outcome(deps.pages.removeReaderComment(page.id, match[2]!, by));
  // route === "comment"
  const body = await readBody(req) as Record<string, unknown> | null;
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text || text.length > PAGE_LIMITS.commentChars) return json(res, 400, { error: `text: 1 to ${PAGE_LIMITS.commentChars} characters.`, code: "bad_text" });
  const version = body!.version;
  if (version !== undefined && (typeof version !== "number" || !Number.isSafeInteger(version))) return json(res, 400, { error: "version: a version number, or leave it out.", code: "bad_version" });
  const anchor = body!.anchor === undefined ? undefined : parsePageAnchor(body!.anchor);
  if (anchor === null) return json(res, 400, { error: "anchor: { tag, text, path }, or leave it out.", code: "bad_anchor" });
  const result = deps.pages.addComment(page.id, {
    text: clean(text),
    ...(version !== undefined ? { version: version as number } : {}),
    ...(anchor ? { anchor: { ...anchor, text: clean(anchor.text), path: clean(anchor.path) } } : {}),
    ...(by ? { by } : {}),
  });
  return result.ok ? json(res, 201, { comment: result.comment }) : json(res, result.status, { error: result.error, code: result.code });
}
