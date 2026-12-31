import { markdownLabel, markdownWords } from "../../shared/markdown-line.ts";
import { byRole, lineAuthorName } from "../../shared/outside-line.ts";
import { isResultLink } from "../tools/long-result.ts";
import { workspaceDir } from "../workspace/workspace.ts";
/**
 * Thread HTTP routes (#1388 wave 3 T1): post-gate /api/events, cw-actions,
 * read receipts (Seen by), scrollback/messages image/file, files listing,
 * export, reactions, and /api/threads/:id/events.
 *
 * Registered in ROUTES after the auth gate. Never imports server/index.ts.
 */
import { messageMediaSource } from "../media/message-media-link.ts";
import type { IncomingMessage, ServerResponse } from "node:http";

import { retryAttachmentDelivery } from "../bots/attachment-delivery.ts";
import { deliveredCopy } from "../bots/bot-attachment.ts";
import type { ApprovalViewer } from "../approvals/approval-audience.ts";
import type { ComputerFiles } from "../messages/computer-files.ts";
import {
  linkedPath,
  listMessageFolder,
  messageAttachmentName,
  messageFileDisposition,
  messageFileDownloadName,
  messageFolderEntryName,
  messageImageTargetAt,
  messageFileTarget,
  openMessageFile,
  openMessageFolderEntry,
  referencedFileName,
  statMessageFile,
} from "../messages/message-file.ts";
import type { RequestAuth } from "../auth/request-auth.ts";
import {
  personParticipant,
  roomReceiptMember,
} from "../messages/read-receipts.ts";
import { PUSH_TOKEN_HEADER, pushTokenFromHeader } from "../push/devices.ts";
import { openSseHeartbeat } from "../streams/sse-fanout.ts";
import type { BotRecord, GroupRecord, Message } from "../store.ts";
import { flushNativeLog } from "../drivers/native.ts";
import { productInsightsEnabled, type FeatureConfig } from "../config-features.ts";
import { recordInsightsDisplay, sendPendingInsightsNotice } from "../insights/activation-notice.ts";
import { readThreadEvents } from "../threads/thread-events.ts";
import {
  isBotCitation,
  listThreadFiles,
  writtenFilesForMessage,
  type ThreadFileRef,
} from "../threads/thread-files.ts";
import { THUMB_MAX_SOURCE_BYTES, thumbnailFor, thumbnailable } from "../media/thumbnail.ts";
import { screenVisibleToPrincipal } from "../sandbox/user-sandbox-routing.ts";
import {
  normalizeReactions,
  reactionEmoji,
  type ReactionActor,
} from "../../shared/reactions.ts";
import { PASS, type RouteContext, type RouteHandler } from "./table.ts";

export interface ThreadsHttpStore {
  readonly bots: readonly BotRecord[];
  readonly groups: readonly GroupRecord[];
  bot(id: string): BotRecord | null | undefined;
  botByThread(threadId: string): BotRecord | null | undefined;
  groupByThread(threadId: string): GroupRecord | null | undefined;
  tasks(botId: string): ReadonlyArray<{ threadId: string }>;
  taskByThread(botId: string, threadId: string): { threadId: string; title?: string } | null | undefined;
  groupTaskByThread(groupId: string, threadId: string): { threadId: string; title?: string } | null | undefined;
  messagesFor(threadId: string): readonly Message[];
  /** One message. When present, a download uses it instead of loading the transcript. */
  messageById?(threadId: string, messageId: string): Message | null | undefined;
  activeLeaf(threadId: string): string | null | undefined;
  activePath(threadId: string): readonly Message[];
  markRead(threadId: string, viewer: string, messageId: string): void;
  threadReads(threadId: string): Record<string, unknown>;
  reactToMessage(
    threadId: string,
    messageId: string,
    emoji: string,
    actor: ReactionActor,
    opts: { mode: string; legacyUser?: ReactionActor },
  ): { message: Message; added: boolean; full?: boolean } | null | undefined;
}

export interface ThreadsHttpSseClient {
  res: ServerResponse;
  admin: boolean;
  screens: boolean;
  backpressured: boolean;
  pushToken: unknown;
  viewer: unknown;
  seen: { bots: Set<string>; groups: Set<string> } | { bots: Set<string>; groups: Set<string> };
  close: () => void;
  abort: () => void;
  sessionId?: string;
  approvalUserId?: string;
  identity?: () => unknown;
  viewerId?: string;
  presence?: boolean;
}

export interface ThreadsHttpRouteDeps {
  store: ThreadsHttpStore | { [key: string]: any };
  identityKind: "solo" | "perspicax" | string;
  attachmentsDir: string;
  eventsDir: string;
  nativeDir: string;
  defaultPage: number;
  sseHeartbeatMs: number;
  streamId: string;
  dataDir: string;
  cfg: { features?: FeatureConfig; profile?: { name?: string } | null };
  actorPrincipalId(auth: RequestAuth): string;
  requestCwAction(auth: RequestAuth, threadId: string, body: unknown): Promise<{ status: number; body: unknown }>;
  threadReadsFor(threadId: string, viewerId: string | undefined): unknown;
  personSendsReadReceipts(personId: string): boolean;
  notePushRead(viewer: string, threadId: string): void;
  pageSize(raw: string | null): number | null | undefined;
  viewerForApproval(auth: RequestAuth): ApprovalViewer;
  messageWindow(threadId: string, messageId: string, limit: number, viewer: ApprovalViewer): object | null;
  messagePage(threadId: string, limit: number, before: string | null, viewer: ApprovalViewer): object;
  turnWorkplacePrincipal(threadId: string): string | undefined;
  messageFileRootsForThread(botId: string, threadId: string): string[];
  /** M-20261216-012: the bot workspaces whose projects/ a read of this
   * conversation's files by these readers leaves out (closedProjectsForThread,
   * server/index-leaves/messageFileRootsForThread.ts). */
  closedProjectsForThread(botId: string, threadId: string, readers: ReadonlyArray<string | undefined>): string[];
  threadFileRefForPath(threadId: string, path: string, messageId?: string): { id: string } | null | undefined;
  threadFileRefsFor(threadId: string): ThreadFileRef[];
  threadFileRoots(threadId: string, ref: unknown): string[];
  threadFileRefForId(threadId: string, id: string): { id: string; path: string; source?: string; name?: string; mime?: string; botId?: string } | null | undefined;
  /** D-20261130-003, D-20261202-010: may this request's person download a file
   * one of these bots cited in this conversation (a path in its reply, a file its
   * tool wrote)? The person that bot works for and the person the conversation
   * belongs to always may; another reader follows that bot's person's own "my
   * bots' files" switch, on until they turn it off (server/index-leaves/botFileGrant.ts).
   * A file the bot attached, or a person's own upload, is not a citation: its
   * message is the grant. Solo: one person, so every file is theirs. */
  botFileGrant(botId: string | undefined, auth: RequestAuth, threadId?: string): boolean;
  /** M-20261210-026: the reader's own computer, where a bot's file link is
   * also looked for beyond the conversation's folders (server/messages/computer-files.ts). */
  computerFiles?(auth: RequestAuth, threadId: string): ComputerFiles | null;
  threadFilePins: { ids(threadId: string): ReadonlySet<string> | Set<string> };
  streamOpenedHttpFile(req: IncomingMessage, res: ServerResponse, file: unknown, headers: Record<string, string>): void;
  projectMessages(threadId: string, messages: readonly Message[], viewer: ApprovalViewer): Message[];
  reactionPersonFor(auth: RequestAuth): ReactionActor | null;
  legacyReactionUser(): ReactionActor | undefined;
  // /api/events SSE fan-out
  viewerFor(auth: RequestAuth, path: string): { kind: string; [key: string]: unknown };
  visibleTo(viewer: unknown): { bot(id: string): boolean; group(id: string): boolean };
  presenceViewer(auth: RequestAuth): { ok: true; id: string; sessionId: string } | { ok: false };
  presence: { connect(id: string, sessionId: string): (() => void) | null; touch(id: string, sessionId: string): void };
  listedBotVisible(bot: BotRecord, viewerId: string | undefined): boolean;
  groupVisible(group: GroupRecord, viewerId: string | undefined): boolean;
  /** Same as handleRequest's viewerId (channelFilterViewerId). */
  viewerId(auth: RequestAuth): string | undefined;
  channelViewerId(auth: RequestAuth): string | undefined;
  localPrincipalId(): string | undefined;
  viewerIdentity(auth: RequestAuth): unknown;
  /** Who reads pages on this stream (server/pages/page-changed-audience.ts). */
  pageReaderFor?(auth: RequestAuth): unknown;
  sessions: { isLive(sessionId: string): boolean };
  sseClients: Set<any>;
  cursorSeq(raw: string | string[] | undefined): number | null;
  lastSeq(): number;
  audienceChangedAt(): number;
  replayBuffer: { covers(since: number, last: number): boolean; [Symbol.iterator](): Iterator<{ seq: number; kind: string; payload: unknown; frame: string | null; clientFrame: string | null }> };
  wants(client: any, kind: string): boolean;
  sseFrameFor(client: any, seq: number, payload: unknown, frame: string | null, clientFrame: string | null): string | null;
  /** Flush bus merge + SSE coalesce windows into the replay buffer before
   * honouring Last-Event-ID, so a reconnect does not lose in-flight deltas. */
  flushPendingStreamDeltas?: () => void;
}

function streamAccount(deps: ThreadsHttpRouteDeps, auth: RequestAuth) {
  if (auth.kind === "session") return deps.channelViewerId(auth) ?? "";
  if (auth.kind === "loopback" && auth.trust !== "service") return deps.localPrincipalId();
}

export function createThreadsHttpRoutes(deps: ThreadsHttpRouteDeps): RouteHandler {
  return async ({ req, res, url, path, method, auth, json, readBody }) => {
    if (method === "POST" && path === "/api/insights/notice-shown") {
      if (!productInsightsEnabled(deps.cfg)) return json(res, 404, { error: "not found" });
      const recorded = recordInsightsDisplay(deps.dataDir, streamAccount(deps, auth));
      if (recorded === undefined) return json(res, 403, { error: "account required" });
      if (recorded === "unsaved") return json(res, 503, { error: "The notice was seen, but this could not be saved." });
      return json(res, 200, { recorded });
    }
    const isThreadPath = path.startsWith("/api/threads/");
    const isEvents = path === "/api/events";
    if (!isThreadPath && !isEvents) return PASS;

    const {
      store,
      identityKind,
      eventsDir: EVENTS_DIR,
      nativeDir: NATIVE_DIR,
      defaultPage: DEFAULT_PAGE,
      cfg,
      actorPrincipalId,
      requestCwAction,
      threadReadsFor,
      personSendsReadReceipts,
      notePushRead,
      pageSize,
      viewerForApproval,
      messageWindow,
      messagePage,
      turnWorkplacePrincipal,
      threadFileRefsFor,
      threadFileRoots,
      threadFileRefForId,
      threadFilePins,
      streamOpenedHttpFile,
      projectMessages,
      reactionPersonFor,
      legacyReactionUser,
      viewerId: viewerIdOf,
    } = deps;

    // IDENTITY.kind used in original; bind locally
    const IDENTITY = { kind: identityKind };
    const pushHub = { noteRead: notePushRead };
    const turnWorkplaces = {
      get(threadId: string) {
        const principal = turnWorkplacePrincipal(threadId);
        return principal ? { decision: { principal } } : undefined;
      },
    };
    const viewerId = viewerIdOf(auth);

    let m: RegExpMatchArray | null = null;

    if (method === "GET" && path === "/api/events") {
      return handleThreadEventsSse(deps, { req, res, url, path, method, auth, json, readBody }, viewerId);
    }

    m = path.match(/^\/api\/threads\/([\w-]+)\/cw-actions$/);
    if (m && method === "POST") {
      const body = await readBody(req);
      if (!body || typeof body !== "object" || Array.isArray(body)) return json(res, 400, { error: "body must be a JSON object" });
      const asked = await requestCwAction(auth, m[1], body);
      return json(res, asked.status, asked.body);
    }

    // Read receipts (server/messages/read-receipts.ts): GET answers the positions
    // this person may see and which one is theirs; POST moves their own,
    // forward only, to a message their app showed them.
    m = path.match(/^\/api\/threads\/([\w-]+)\/read$/);
    if (m && (method === "GET" || method === "POST")) {
      const threadId = m[1];
      const group = store.groupByThread(threadId);
      if (!group && !store.botByThread(threadId)) return json(res, 404, { error: "no such conversation" });
      const viewer = personParticipant(actorPrincipalId(auth));
      if (method === "GET") return json(res, 200, { reads: threadReadsFor(threadId, viewer || undefined), self: viewer || null });
      const body = await readBody(req);
      const messageId = typeof body?.messageId === "string" ? body.messageId : "";
      if (!messageId) return json(res, 400, { error: "messageId is required" });
      if (!viewer) return json(res, 403, { error: "only a person leaves a read receipt" });
      // A room's receipts are its members' (a bot-to-bot channel has none).
      if (group && !group.peopleDm && (group.dm || (IDENTITY.kind === "perspicax" && !roomReceiptMember(group, viewer)))) {
        return json(res, 403, { error: "only a member of this conversation leaves a read receipt", code: "not_member" });
      }
      if (!store.messagesFor(threadId).some((message: any) => message.id === messageId)) return json(res, 404, { error: "no such message" });
      // Someone who sends no receipts leaves no position to show later.
      if (group?.peopleDm && !personSendsReadReceipts(viewer)) return json(res, 200, { read: null });
      store.markRead(threadId, viewer, messageId);
      pushHub.noteRead(viewer, threadId);
      return json(res, 200, { read: store.threadReads(threadId)[viewer] ?? null });
    }
    m = path.match(/^\/api\/threads\/([\w-]+)\/messages\/([\w-]+)\/attachment-retry$/);
    if (m && method === "POST") {
      const [, threadId, messageId] = m;
      const person = personParticipant(actorPrincipalId(auth));
      const exists = store.botByThread(threadId) || store.groupByThread(threadId);
      const window = person && exists ? messageWindow(threadId, messageId, 1, viewerForApproval(auth)) : null;
      const visible = Boolean((window as { messages?: Message[] } | null)?.messages?.some((row) => row.id === messageId && row.attachmentDelivery));
      if (!visible) return json(res, 404, { error: "no such message" });
      const retried = await retryAttachmentDelivery(threadId, messageId, person);
      if (!retried) return json(res, 409, { error: "attachment_retry_unavailable" });
      return json(res, 200, { ok: true });
    }

    // scrollback: the page before a message the client already holds
    m = path.match(/^\/api\/threads\/([\w-]+)\/messages$/);
    if (m && method === "GET") {
      const threadId = m[1];
      if (!store.botByThread(threadId) && !store.groupByThread(threadId)) {
        return json(res, 404, { error: "no such conversation" });
      }
      const limit = pageSize(url.searchParams.get("limit"));
      if (limit === null) return json(res, 400, { error: "limit must be a non-negative whole number" });
      const before = url.searchParams.get("before");
      const around = url.searchParams.get("around");
      const approvalViewer = viewerForApproval(auth);
      if (before && around) return json(res, 400, { error: "before and around cannot be combined" });
      if (around) {
        const window = messageWindow(threadId, around, limit ?? DEFAULT_PAGE, approvalViewer);
        if (!window) return json(res, 404, { error: "no such message" });
        return json(res, 200, { ...window, activeLeafId: store.activeLeaf(threadId) });
      }
      // An unknown cursor must not silently answer with the newest page —
      // the client would paginate in a circle and never reach the top.
      if (before && !store.messagesFor(threadId).some((msg: any) => msg.id === before)) {
        return json(res, 404, { error: "no such message" });
      }
      return json(res, 200, { ...messagePage(threadId, limit ?? DEFAULT_PAGE, before, approvalViewer), activeLeafId: store.activeLeaf(threadId) });
    }

    // the pixels of one screen message, fetched only when something shows it
    m = path.match(/^\/api\/threads\/([\w-]+)\/messages\/([\w-]+)\/image$/);
    if (m && method === "GET") {
      // Same guard as the page route above, and for the same reason twice
      // over: an unknown id should 404 deliberately rather than by accident,
      // and `messagesFor` materialises and caches a ThreadState for whatever
      // it is handed. Without this, a client asking for images on ids that
      // do not exist grows the thread map for as long as it keeps asking.
      if (!store.botByThread(m[1]) && !store.groupByThread(m[1])) {
        return json(res, 404, { error: "no such conversation" });
      }
      const message = oneThreadMessage(store, m[1], m[2]!);
      if (!message?.png) return json(res, 404, { error: "no image on that message" });
      // A shared room's screen belongs to the person whose turn it is, and
      // only while that turn still holds the workplace. A private 1:1 thread
      // is already per person, so its settled screen stays.
      if (message.kind === "screen" && store.groupByThread(m[1]) && !screenVisibleToPrincipal({
        organization: IDENTITY.kind === "perspicax",
        viewerId: auth.kind === "session" ? auth.session.principalId : undefined,
        workplacePrincipal: turnWorkplaces.get(m[1])?.decision.principal ?? undefined,
      })) {
        return json(res, 404, { error: "no image on that message" });
      }
      const bytes = Buffer.from(message.png, "base64");
      res.writeHead(200, {
        "content-type": message.mime ?? "image/png",
        "content-length": String(bytes.byteLength),
        // Never cached: a room's screen is shown only to the person whose
        // turn holds the workplace, and access to a thread can be withdrawn;
        // a browser cache would keep the image past both.
        "cache-control": "private, no-store",
      });
      res.end(bytes);
      return;
    }

    if (await handleThreadMessageFile(deps, { req, res, url, path, method, auth, json, readBody }) !== PASS) return;

    // The source of a media link in a message, asked when the person presses
    // Play (server/media/message-media-link.ts): the thread gate already ran
    // on this path, the stored message must carry the address.
    m = path.match(/^\/api\/threads\/([\w-]+)\/messages\/([\w-]+)\/media$/);
    if (m && method === "POST") {
      const threadId = m[1]!;
      if (!store.botByThread(threadId) && !store.groupByThread(threadId)) return json(res, 404, { error: "no such conversation" });
      const message = store.messagesFor(threadId).find((candidate: any) => candidate.id === m![2]);
      if (!message) return json(res, 404, { error: "no such message" });
      const body = await readBody(req);
      const answer = messageMediaSource(message, body && typeof body === "object" ? (body as { url?: unknown }).url : undefined, threadId);
      if (!answer.ok) return json(res, answer.status, { error: answer.error });
      return json(res, 200, { video: answer.video });
    }

    // The conversation's files for the bot panel's Files tab: every upload,
    // attachment, linked file and tool-written file on the visible branch,
    // newest first, with size and whether this server can serve it.
    m = path.match(/^\/api\/threads\/([\w-]+)\/files$/);
    if (m && method === "GET") {
      const threadId = m[1]!;
      const direct = store.botByThread(threadId);
      const group = direct ? null : store.groupByThread(threadId);
      if (!direct && !group) return json(res, 404, { error: "no such conversation" });
      // The bot's grant also applies to older citations beyond the recent file list.
      const solo = identityKind !== "perspicax";
      const authors = new Set<string>(group?.memberIds ?? []);
      if (!solo && group) {
        const messages = deps.projectMessages(threadId, store.activePath(threadId), deps.viewerForApproval(auth));
        for (const message of messages) {
          if (message.role === "bot" && message.from?.botId) authors.add(message.from.botId);
        }
      }
      if (direct) authors.add(direct.id);
      const granted = new Set([...authors].filter((id) => deps.botFileGrant(id, auth, threadId)));
      const citationAccess = { default: solo || Boolean(direct && granted.has(direct.id)), bots: [...granted] };
      res.setHeader("cache-control", "private, no-store");
      // A file another person's bot merely cited is theirs to open only if that
      // person shared it (D-20261130-003): it is not listed, so the chat draws the
      // path as plain text rather than a link that would answer 403.
      const listed = threadFileRefsFor(threadId).filter((ref) => !isBotCitation(ref) || solo || Boolean(ref.botId && granted.has(ref.botId)));
      const onComputer = citedFileHome(deps, auth, threadId);
      const files = await listThreadFiles(
        listed,
        (ref) => isResultLink(ref.path)
          ? statMessageFile(ref.path, ref.botId ? [workspaceDir(ref.botId)] : [], closedFor(deps, auth, threadId, ref.botId))
          : statMessageFile(ref.path, threadFileRoots(threadId, ref), { ...(isBotCitation(ref) ? onComputer : {}), ...closedFor(deps, auth, threadId, ref.botId) }),
      );
      const pinned = threadFilePins.ids(threadId);
      return json(res, 200, { citationAccess, files: files.map((file: any) => pinned.has(file.id) ? { ...file, pinned: true } : file) });
    }

    // One of those files by its opaque id. Downloads and opt-in image/audio/
    // video previews stream from the authorized handle and honor one byte
    // range, so a 1 GiB video can seek without becoming a server or browser
    // buffer. The listing entry is the grant and no host path enters the URL.
    m = path.match(/^\/api\/threads\/([\w-]+)\/files\/([a-f0-9]{24})$/);
    if (m && method === "GET") {
      const threadId = m[1]!;
      if (!store.botByThread(threadId) && !store.groupByThread(threadId)) {
        return json(res, 404, { error: "no such conversation" });
      }
      const ref = threadFileRefForId(threadId, m![2]!);
      if (!ref) return json(res, 404, { error: "no such file in this conversation" });
      // The listing entry is the grant, so the bot's person's switch (D-20261130-003)
      // is asked here too: an opaque id still opens the bytes on its own.
      if (isBotCitation(ref) && !deps.botFileGrant(ref.botId, auth, threadId)) {
        return json(res, 403, { error: "that bot's files are not shared with you" });
      }
      const preview = url.searchParams.get("preview") === "1";
      const thumb = url.searchParams.get("thumb") === "1";
      const file = isResultLink(ref.path)
        ? await openMessageFile(ref.path, ref.botId ? [workspaceDir(ref.botId)] : [], closedFor(deps, auth, threadId, ref.botId))
        : await openMessageFile(ref.path, threadFileRoots(threadId, ref), { ...(isBotCitation(ref) ? citedFileHome(deps, auth, threadId) : {}), ...closedFor(deps, auth, threadId, ref.botId) });
      if (ref.source === "attachment") file.mime = replyAttachmentMime(file.mime, ref.mime);
      if (thumb) {
        // Library row: a small square PNG, never the picture itself. Same
        // grant as the download (the listing entry and the roots above).
        try {
          if (!thumbnailable(file.mime) || file.bytes > THUMB_MAX_SOURCE_BYTES) {
            return json(res, 415, { error: "no thumbnail for this file" });
          }
          const stamp = (await file.handle.stat()).mtimeMs;
          const png = await thumbnailFor(`${threadId}:${ref.id}:${file.bytes}:${stamp}`, () => file.read(), file.mime);
          if (!png) return json(res, 415, { error: "no thumbnail for this file" });
          res.writeHead(200, {
            "content-type": "image/png",
            "content-length": String(png.length),
            "content-disposition": "inline",
            "cache-control": "private, no-store",
            "cdn-cache-control": "no-store",
            "cloudflare-cdn-cache-control": "no-store",
            pragma: "no-cache",
            vary: "Authorization",
            "x-content-type-options": "nosniff",
            "cross-origin-resource-policy": "same-origin",
            "referrer-policy": "no-referrer",
          });
          res.end(png);
      return;
        } finally {
          await file.handle.close().catch(() => undefined);
        }
      }
      const previewable = file.mime.startsWith("image/") || file.mime.startsWith("audio/") || file.mime.startsWith("video/");
      if (preview && !previewable) {
        await file.handle.close();
        return json(res, 415, { error: "this file format has no streaming preview" });
      }
      streamOpenedHttpFile(req, res, file, {
        "content-type": file.mime,
        "content-disposition": preview
          ? "inline"
          : messageFileDisposition(messageFileDownloadName(ref.source === "upload" || ref.source === "attachment" ? ref.name : undefined, file.name)),
        // previews too: access to the thread can be withdrawn
        "cache-control": "private, no-store",
        "cdn-cache-control": "no-store",
        "cloudflare-cdn-cache-control": "no-store",
        pragma: "no-cache",
        vary: "Authorization",
        "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-origin",
        "referrer-policy": "no-referrer",
      });
      return;
    }

    // ── transcript export (the visible branch, human-readable) ──────────
    m = path.match(/^\/api\/threads\/([\w-]+)\/export$/);
    if (m && method === "GET") {
      const threadId = m[1];
      const bot = store.botByThread(threadId);
      const group = bot ? undefined : store.groupByThread(threadId);
      if (!bot && !group) return json(res, 404, { error: "no such conversation" });
      const format = url.searchParams.get("format") ?? "markdown";
      if (format !== "markdown" && format !== "json") {
        return json(res, 400, { error: "format must be markdown or json" });
      }
      const title = bot
        ? (store.taskByThread(bot.id, threadId)?.title || bot.name)
        : (store.groupTaskByThread(group!.id, threadId)?.title || group!.name);
      const filename = (title.replace(/[^\w\- ]+/g, "").trim() || "conversation").slice(0, 60);
      const messages = projectMessages(threadId, store.activePath(threadId), viewerForApproval(auth));
      if (format === "json") {
        // pixels stripped — an export is for reading and archiving, and a
        // base64 desktop frame is neither
        const slim = messages.map(({ png: _png, mime: _mime, ...rest }) => rest);
        res.writeHead(200, {
          "content-type": "application/json",
          "content-disposition": `attachment; filename="${filename}.json"`,
        });
        res.end(JSON.stringify({ name: title, threadId, messages: slim }, null, 2));
      return;
      }
      const userName = cfg.profile?.name?.trim() || "User";
      const lines: string[] = [`# ${title}`, ""];
      for (const msg of messages) {
        const sentBy = msg.application ?? msg.sender?.name ?? userName;
        const who = byRole(msg, {
          user: () => msg.via === "api" ? `${sentBy} (via the local API)` : sentBy,
          bot: () => msg.from?.name ?? bot?.name ?? "Bot",
          outside: () => lineAuthorName(msg)!,
        });
        // A widget exports as its text fallback (shared/widget.ts widgetToText).
        if ((msg.kind === "text" || msg.kind === "widget") && msg.text) lines.push(`**${markdownLabel(who)}:**`, "", markdownWords(msg, msg.text), "");
        else if (msg.kind === "activity" && msg.tool) lines.push(`> ${msg.tool.name}`, "");
        else if (msg.kind === "screen") lines.push("> [screen capture]", "");
        else if (msg.kind === "options" && msg.card) {
          lines.push(`> ${msg.card.title}${msg.card.answered ? ` — answered: ${msg.card.answered}` : ""}`, "");
        }
      }
      res.writeHead(200, {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="${filename}.md"`,
      });
      res.end(lines.join("\n"));
      return;
    }

    // Emoji reactions (shared/reactions.ts, docs/messages-reactions.md): the
    // caller toggles their own on any text message of a thread they can
    // read, a 1:1 with a bot, a room or a conversation between people. Who
    // may reach the thread was decided above, as for reading it. The change
    // is a message patch: live to everyone who sees the thread, quiet (no
    // notification, no unread).
    m = path.match(/^\/api\/threads\/([\w-]+)\/messages\/([\w-]+)\/reactions$/);
    if (m && method === "POST") {
      const [, threadId, messageId] = m;
      if (!store.botByThread(threadId!) && !store.groupByThread(threadId!)) return json(res, 404, { error: "no such conversation" });
      const body = await readBody(req);
      const emoji = reactionEmoji(body?.emoji);
      if (!emoji) return json(res, 400, { error: "emoji must be one emoji", code: "reaction_emoji" });
      const target = store.messagesFor(threadId!).find((message: any) => message.id === messageId);
      if (!target) return json(res, 404, { error: "no such message" });
      if (target.kind !== "text") return json(res, 400, { error: "only a chat message takes reactions", code: "reaction_kind" });
      const actor = reactionPersonFor(auth);
      if (!actor) return json(res, 403, { error: "only a person reacts here", code: "reaction_actor" });
      const mode = body?.mode === "add" || body?.mode === "remove" ? body.mode : "toggle";
      const result = store.reactToMessage(threadId!, messageId!, emoji, actor, { mode, legacyUser: legacyReactionUser() });
      if (!result) return json(res, 404, { error: "no such message" });
      if (result.full) return json(res, 409, { error: "this message has too many different reactions", code: "reaction_full" });
      return json(res, 200, { message: result.message, added: result.added, reactions: normalizeReactions(result.message.reactions) });
    }

    m = path.match(/^\/api\/threads\/([\w-]+)\/events$/);
    if (m && method === "GET") {
      const threadId = m[1];
      const known =
        store.bots.some((b: any) => store.tasks(b.id).some((t: any) => t.threadId === threadId)) ||
        Boolean(store.groupByThread(threadId));
      if (!known) return json(res, 404, { error: "no such thread" });
      const rawLimit = url.searchParams.get("limit");
      const parsedLimit = rawLimit === null ? undefined : Number(rawLimit);
      if (parsedLimit !== undefined && (!Number.isInteger(parsedLimit) || parsedLimit <= 0)) {
        return json(res, 400, { error: "limit must be a positive whole number" });
      }
      const limit = parsedLimit;
      flushNativeLog(threadId);
      return json(res, 200, readThreadEvents({ eventsDir: EVENTS_DIR, nativeDir: NATIVE_DIR, threadId, limit }));
    }

        return PASS;
      };
    }


/** GET /api/events: the authenticated SSE fan-out. */
async function handleThreadEventsSse(deps: ThreadsHttpRouteDeps, ctx: RouteContext, viewerId: string | undefined): Promise<void> {
  const {
    store,
    sseHeartbeatMs: SSE_HEARTBEAT_MS,
    streamId: STREAM_ID,
    viewerFor,
    visibleTo,
    presenceViewer,
    presence,
    listedBotVisible,
    groupVisible,
    viewerIdentity,
    sessions,
    sseClients,
    cursorSeq,
    lastSeq,
    audienceChangedAt,
    replayBuffer,
    wants,
    sseFrameFor,
  } = deps;
  const { req, res, url, path, auth } = ctx;
  const viewer = viewerFor(auth, path);
  const visibleNow = visibleTo(viewer);
  // A person of the organization: this stream is one of their clients.
  const presenceOf = presenceViewer(auth);
  const presenceClose = presenceOf.ok ? presence.connect(presenceOf.id, presenceOf.sessionId) : null;
  const client: any = {
    res,
    admin: auth.scopes.includes("admin"),
    screens: url.searchParams.get("screens") !== "off",
    backpressured: false,
    pushToken: pushTokenFromHeader(req.headers[PUSH_TOKEN_HEADER]),
    viewer,
    // What this person's hydration (GET /api/bots, narrowed the same way) showed them.
    seen: viewer.kind === "all" ? { bots: new Set(), groups: new Set() } : {
      bots: new Set(store.bots.filter((bot: any) => visibleNow.bot(bot.id) && listedBotVisible(bot, viewerId)).map((bot: any) => bot.id)),
      groups: new Set(store.groups.filter((group: any) => visibleNow.group(group.id) && groupVisible(group, viewerId)).map((group: any) => group.id)),
    },
    // A comment keeps intermediaries from idling the connection, while a
    // data frame is visible to EventSource clients and resets their own
    // liveness watchdog. Heartbeats carry no id and never advance replay.
    // An expired session's stream ends at the next heartbeat.
    // Assigned just below: the lifecycle closes over this client.
    close: () => undefined,
    abort: () => undefined,
  };
  const lifecycle = openSseHeartbeat(res, {
    everyMs: SSE_HEARTBEAT_MS,
    live: () => !client.sessionId || sessions.isLive(client.sessionId),
    onBeat: () => { if (presenceOf.ok) presence.touch(presenceOf.id, presenceOf.sessionId); },
    onClose: () => {
      sseClients.delete(client);
      presenceClose?.();
    },
  });
  client.close = lifecycle;
  client.abort = () => lifecycle.abort();
  if (auth.kind === "session") client.sessionId = auth.session.id;
  client.approvalUserId = streamAccount(deps, auth);
  if (!(auth.kind === "loopback" && auth.trust === "service")) client.identity = () => viewerIdentity(auth);
  // the page.changed frames this stream hears: the page reading rules, for this reader
  client.pageReader = deps.pageReaderFor?.(auth) ?? null;
  if (viewerId) client.viewerId = viewerId;
  if (presenceOf.ok) client.presence = true;
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
    // Honoured by nginx-compatible reverse proxies; harmless elsewhere.
    // Remote clients need each frame now, not when a proxy buffer fills.
    "x-accel-buffering": "no",
  });

  // Resume, if the client offered a cursor we can honour. `?since=` is
  // for clients that read the stream by hand; Last-Event-ID is what a
  // browser EventSource sends by itself.
  // Once EventSource has received a numbered frame, its automatic
  // reconnect carries a newer Last-Event-ID even though the original
  // URL may still contain an older manual `since` cursor. Prefer the
  // valid browser cursor or the stale query would replay forever.
  // Flush merge windows first so pending content.delta text is in the
  // replay buffer before we judge coverage (#1971 lost-reply on reconnect).
  deps.flushPendingStreamDeltas?.();
  const since =
    cursorSeq(req.headers["last-event-id"]) ??
    cursorSeq(url.searchParams.get("since") ?? undefined);
  // The buffer only reaches so far back. If the client's cursor fell off
  // the end, saying so is the only honest answer — a partial replay
  // would leave a permanent hole in its state.
  const resumed =
    since !== null &&
    since <= lastSeq() &&
    replayBuffer.covers(since, lastSeq()) &&
    // A member whose cursor predates a bot's audience change gets a fresh
    // snapshot: a replay is judged by today's audience and could neither
    // withdraw what the change hid nor bring back whole what it showed.
    !(viewer.kind === "member" && audienceChangedAt() > 0 && since <= audienceChangedAt());
  res.write(
    `data: ${JSON.stringify({
      kind: "hello",
      cursor: `${STREAM_ID}:${lastSeq()}`,
      // false means "I could not give you what you missed — hydrate".
      // A client that offered no cursor gets false too, which is exactly
      // what a cold start should do.
      resumed,
    })}\n\n`,
  );
  if (resumed) {
    for (const buffered of replayBuffer) {
      if (buffered.seq <= since || !wants(client, buffered.kind)) continue;
      const frame = sseFrameFor(client, buffered.seq, buffered.payload, buffered.frame, buffered.clientFrame);
      if (frame) res.write(frame);
    }
  }

  // A stream that already failed (its close ran) never joins the fan-out.
  if (!res.writableEnded && !res.destroyed) {
    sseClients.add(client);
    // Older clients still get the live activation broadcast, never a replay on every open.
    if (url.searchParams.get("insightsNotice") === "1" && productInsightsEnabled(deps.cfg)) {
      sendPendingInsightsNotice(deps.dataDir, client);
    }
  }
  // Keep this long-lived response out of socket idle-timeout handling
  // without weakening timeouts for every other API request.
  req.socket.setTimeout(0);
  req.on("close", client.close);
  return;
}

/** The home a cited file may also be read from: this server's own, for the
 * person whose computer it is (a solo server); none otherwise. */
function citedFileHome(deps: ThreadsHttpRouteDeps, auth: RequestAuth, threadId: string): { home?: string } {
  const computer = deps.computerFiles?.(auth, threadId);
  return computer?.kind === "home" ? { home: computer.home } : {};
}

/** M-20261216-012: a bot's files read in this conversation for this person
 * leave a project's folder out where the conversation's verdict says so. */
function closedFor(deps: ThreadsHttpRouteDeps, auth: RequestAuth, threadId: string, botId: string | undefined): { closedProjects: string[] } {
  return { closedProjects: botId ? deps.closedProjectsForThread(botId, threadId, [deps.actorPrincipalId(auth)]) : [] };
}

// A stored extension can represent several types (audio and video WebM).
// Keep inferred parameters such as a text charset only for the same type.
function replyAttachmentMime(inferred: string, recorded?: string): string {
  // The image preview gate relies on the stored file extension. Reply
  // metadata must never turn another file into an image or change its format.
  if (inferred.startsWith("image/") || recorded?.startsWith("image/")) return inferred;
  return !recorded || inferred.startsWith(`${recorded};`) ? inferred : recorded;
}

function messageFileHeaders(mime: string, bytes: number, inline: boolean, name: string): Record<string, string> {
  return {
    "content-type": mime,
    "content-length": String(bytes),
    "content-disposition": inline ? "inline" : messageFileDisposition(name),
    // previews too: access to the thread can be withdrawn
    "cache-control": "private, no-store",
    "cdn-cache-control": "no-store",
    "cloudflare-cdn-cache-control": "no-store",
    pragma: "no-cache",
    vary: "Authorization",
    "x-content-type-options": "nosniff",
    ...(inline ? { "cross-origin-resource-policy": "same-origin", "referrer-policy": "no-referrer" } : {}),
  };
}

/** One stored message. A store that can read by id does not load the transcript. */
function oneThreadMessage(store: ThreadsHttpRouteDeps["store"], threadId: string, messageId: string): Message | undefined {
  if (store.messageById) return store.messageById(threadId, messageId) ?? undefined;
  return store.messagesFor(threadId).find((candidate: { id?: string }) => candidate.id === messageId);
}

async function handleThreadMessageFile(deps: ThreadsHttpRouteDeps, ctx: RouteContext): Promise<typeof PASS | void> {
  const {
    store,
    attachmentsDir: ATTACHMENTS_DIR,
    messageFileRootsForThread,
    threadFileRefForPath,
  } = deps;
  const { req, res, url, path, method, auth, json, readBody } = ctx;
  // Download one local file only when this exact stored message grants it:
  // a bot must render a Markdown link or carry a generated-image attachment,
  // while a user message must carry the standalone composer tag. The bot
  // branch derives conversation/workspace roots; the user branch is limited
  // to Sagax's private attachment directory. This is deliberately not
  // a general path reader.
  const m = path.match(/^\/api\/threads\/([\w-]+)\/messages\/([\w-]+)\/file$/);
  const streamsMessageImage = Boolean(
    m && method === "GET" && url.searchParams.get("preview") === "1",
  );
  if (m && (method === "POST" || streamsMessageImage)) {
    if (method === "POST" && !String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
      return json(res, 415, { error: "content-type must be application/json" });
    }
    const threadId = m[1]!;
    const directBot = store.botByThread(threadId);
    const group = directBot ? undefined : store.groupByThread(threadId);
    if (!directBot && !group) return json(res, 404, { error: "no such conversation" });

    const message = oneThreadMessage(store, threadId, m[2]!);
    if (!message) return json(res, 404, { error: "no such message" });
    const body = method === "POST" ? await readBody(req) : null;
    // A file the bot's own tool wrote is granted by that tool's activity
    // message, the same way a Markdown link is by its text message.
    const writtenGrant = method === "POST" && message.role === "bot" && typeof body.path === "string" &&
      writtenFilesForMessage(message).includes(body.path);
    if (!writtenGrant && (message.kind !== "text" || (!message.text && !message.attachments?.length))) {
      return json(res, 403, { error: "that message does not share this file" });
    }
    const messageText = message.text ?? "";
    const rawReference = streamsMessageImage ? url.searchParams.get("ref") : null;
    if (streamsMessageImage && (!rawReference || !/^\d+$/.test(rawReference))) {
      return json(res, 400, { error: "ref must identify a rendered image" });
    }
    const href = method === "POST"
      ? (typeof body.path === "string" ? body.path : "")
      : messageImageTargetAt(messageText, Number(rawReference));
    if (!href) return json(res, 400, { error: "path is required" });

    let roots: string[];
    // a bot's own folders: the conversation's verdict on a project's folder (M-20261216-012)
    let closed: { closedProjects: string[] } = { closedProjects: [] };
    let computer: ComputerFiles | null = null;
    let indexedHref = href;
    let servedHref = href;
    const privateResult = message.role === "bot" && isResultLink(href);
    const deliveredForReply = () => {
      if (privateResult) return null;
      const name = referencedFileName(href);
      if (!name) return null;
      // The parent walk needs the transcript. A point read of an old row has
      // no parentId until the full load assigns the chain.
      const history = store.messagesFor(threadId);
      const linked = message.parentId === undefined
        ? history.find((candidate: { id?: string }) => candidate.id === message.id) ?? message
        : message;
      return deliveredCopy(history, linked, name, href);
    };
    let downloadName: string | undefined;
    // A file the bot attached with attach_file lives in the private
    // attachment store; the message itself is the grant, exactly as a
    // user's attachment tag is for their own uploads.
    const botAttachment = message.role === "bot"
      ? message.attachments?.find((attachment: any) => attachment.path === href)
      : undefined;
    let recordedMime = botAttachment?.mime;
    if (message.role === "user") {
      downloadName = messageAttachmentName(messageText, href) ?? undefined;
      if (!downloadName) {
        return json(res, 403, { error: "that message does not share this file" });
      }
      roots = [ATTACHMENTS_DIR];
    } else if (botAttachment) {
      // Files and images alike: the stored message is the grant, so the
      // mobile clients can fetch an attached image through this route too.
      downloadName = botAttachment.kind === "file" ? botAttachment.name : undefined;
      roots = [ATTACHMENTS_DIR];
    } else {
      if (!writtenGrant) {
        const target = messageFileTarget(messageText, href);
        if (!target) return json(res, 403, { error: "that bot message does not link to this file" });
        indexedHref = target;
      }
      const senderId = directBot?.id ?? message.from?.botId;
      if (!senderId) return json(res, 403, { error: "the file's bot author could not be verified" });
      if (deps.botFileGrant(senderId, auth, threadId)) {
        closed = closedFor(deps, auth, threadId, senderId);
        if (privateResult) {
          roots = [workspaceDir(senderId)];
          if (body?.entry !== undefined) return json(res, 400, { error: "expected a file" });
        } else {
          roots = messageFileRootsForThread(senderId, threadId);
          computer = deps.computerFiles?.(auth, threadId) ?? null;
        }
      } else {
        // Only the explicitly delivered copy is shared when the citation itself is private.
        const copy = !writtenGrant && body?.entry === undefined ? deliveredForReply() : null;
        if (!copy) return json(res, 403, { error: "that bot's files are not shared with you" });
        servedHref = copy.path;
        downloadName = copy.name;
        recordedMime = copy.mime;
        roots = [ATTACHMENTS_DIR];
      }
    }

    // A link to a folder answers with its files; each one is then fetched
    // by plain name under the same message grant and file checks.
    const folderEntry = method === "POST" && body.entry !== undefined
      ? messageFolderEntryName(body.entry)
      : undefined;
    if (folderEntry === null) return json(res, 400, { error: "entry must be one file name" });
    const wantsLocation = method === "POST" && body?.location === true;
    if (wantsLocation && folderEntry !== undefined) {
      return json(res, 400, { error: "a folder entry has no streaming URL" });
    }
    const onComputer = { ...(computer?.kind === "home" ? { home: computer.home } : {}), ...closed };
    let file: Awaited<ReturnType<typeof openMessageFile>>;
    try {
      file = folderEntry
        ? await openMessageFolderEntry(href, folderEntry, roots, onComputer)
        : await openMessageFile(servedHref, roots, onComputer);
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      const status = (error as { status?: unknown } | null)?.status;
      if (wantsLocation && code === "directory") {
        return json(res, 400, { error: "the link points to a folder", code: "directory" });
      }
      // A reply's file outside the conversation's folders, or gone, that
      // its bot delivered with attach_file this turn: the stored copy is
      // what the reply shows and saves, as a chat link's would be.
      const copy = servedHref === href && message.role === "bot" && !botAttachment && !folderEntry && (code === "outside_workspace" || status === 404)
        ? deliveredForReply() : null;
      if (copy) {
        file = await openMessageFile(copy.path, [ATTACHMENTS_DIR]);
        downloadName = copy.name;
        recordedMime = copy.mime;
        servedHref = copy.path;
      } else if (computer?.kind === "desktop" && servedHref === href && !folderEntry && (code === "outside_workspace" || status === 404)) {
        // An organization server: the file is on the reader's own computer,
        // read there through their desktop app (M-20261210-026). It has no
        // streaming URL, so a client asking for one falls back to this POST.
        if (wantsLocation) return json(res, 409, { error: "this file is read from your computer", code: "streaming_location_unavailable" });
        const pulled = await computer.read(linkedPath(href));
        if (streamsMessageImage && !pulled.mime.startsWith("image/")) return json(res, 415, { error: "only images can be previewed here" });
        res.writeHead(200, messageFileHeaders(pulled.mime, pulled.bytes.length, streamsMessageImage, messageFileDownloadName(downloadName, pulled.name)));
        res.end(pulled.bytes);
        return;
      } else {
        // Only a client that asks for listings gets one; older clients keep the 400.
        if (privateResult || body?.listFolder !== true || folderEntry || code !== "directory") throw error;
        const listing = await listMessageFolder(href, roots, onComputer);
        res.setHeader("x-openmausbot-folder", "1");
        res.setHeader("cache-control", "private, no-store");
        return json(res, 200, listing);
      }
    }
    // The image-only guard reads the file's own mime: a stored attachment's
    // recorded mime must not vouch for a file that is not one (#9470).
    if ((streamsMessageImage || botAttachment?.kind === "image") && !file.mime.startsWith("image/")) {
      await file.handle.close();
      return json(res, 415, { error: "only images can be previewed here" });
    }
    if (!folderEntry) file.mime = replyAttachmentMime(file.mime, recordedMime);
    if (wantsLocation) {
      // HTML media and the browser download manager need a GET URL. Return
      // only the opaque file-list capability, never the host path from the
      // POST body. The GET rechecks current thread and person visibility.
      const ref = threadFileRefForPath(threadId, servedHref === href ? indexedHref : servedHref, servedHref === href ? message.id : undefined);
      if (!ref) {
        await file.handle.close();
        return json(res, 404, { error: "this file is not on the visible conversation branch" });
      }
      const downloadUrl = `/api/threads/${encodeURIComponent(threadId)}/files/${encodeURIComponent(ref.id)}`;
      const name = messageFileDownloadName(downloadName, file.name);
      const answer = { downloadUrl, previewUrl: `${downloadUrl}?preview=1`, name, mime: file.mime, bytes: file.bytes };
      await file.handle.close();
      return json(res, 200, answer);
    }
    res.writeHead(200, messageFileHeaders(file.mime, file.bytes, streamsMessageImage, messageFileDownloadName(downloadName, file.name)));
    if (file.bytes === 0) {
      await file.handle.close();
      res.end();
    return;
    }
    // The client may have gone while the file was opening: its "close"
    // already fired, so nothing would ever close the handle, and Node
    // fails the process when it collects an open FileHandle.
    if (res.destroyed) {
      await file.handle.close().catch(() => undefined);
      return;
    }
    const stream = file.stream();
    stream.on("error", () => res.destroy());
    res.on("close", () => stream.destroy());
    stream.pipe(res);
    return;
  }
  return PASS;
}
