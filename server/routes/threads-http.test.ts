// Characterization of the T1 threads-http routes moved out of server/index.ts
// (#1388): /api/events, cw-actions, read receipts, scrollback, files, export,
// reactions, threads/:id/events. Auth gate already ran; fake deps cover PASS,
// refusals, and happy paths.
import type { IncomingMessage, ServerResponse } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { PassThrough } from "node:stream";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";

import type { RequestAuth } from "../auth/request-auth.ts";
import { effectiveBotOwner } from "../bots/bot-owner.ts";
import { productInsightsActivationNotice } from "../insights/events-store.ts";
import { PERSON_PLACES, type ErasedPerson, type PersonStores } from "../people/account-erasure.ts";
import { PersonSettingsStore } from "../people/person-settings.ts";
import { channelViewerId } from "../rooms/channel-visibility.ts";
import { createActorPrincipalId } from "../index-leaves/actorPrincipalId.ts";
import { createBotFileGrant } from "../index-leaves/botFileGrant.ts";
import { VisibleSet, pathSubject } from "../bots/bot-visibility.ts";
import { activePath, threadFileRefs } from "../threads/thread-files.ts";
import { createThreadFileRefForPath } from "../index-leaves/threadFileRefForPath.ts";
import { createThreadFileRefForId } from "../index-leaves/threadFileRefForId.ts";
import { computerFilesFor, type ComputerFilesHost } from "../messages/computer-files.ts";
import type { OpenedMessageFile } from "../messages/message-file.ts";
import type { BotRecord, GroupRecord, Message } from "../store.ts";
import {
  createThreadsHttpRoutes,
  type ThreadsHttpRouteDeps,
  type ThreadsHttpStore,
} from "./threads-http.ts";
import { PASS, type RouteContext } from "./table.ts";

type Sent = { status: number; body: unknown };

const bot = {
  id: "b1",
  name: "Ada",
  threadId: "t1",
} as unknown as BotRecord;

const room = {
  id: "g1",
  name: "Ops",
  threadId: "t-g1",
  memberIds: ["b1"],
  humanIds: ["pr_member"],
  peopleDm: false,
  dm: false,
} as unknown as GroupRecord;

const textMessage = {
  id: "m1",
  role: "user",
  kind: "text",
  text: "hello",
  reactions: {},
} as unknown as Message;

const sessionMember: RequestAuth = {
  kind: "session",
  via: "cookie",
  scopes: ["client"],
  session: {
    id: "s1",
    label: "web",
    scopes: ["client"],
    createdAt: 0,
    expiresAt: 0,
    lastUsedAt: 0,
    principalId: "pr_member",
  } as never,
};

/** The server's own grant (server/index-leaves/botFileGrant.ts) on an
 * organization server: bot b1 belongs to "owner", who is also the operator at
 * the server's own computer; `threadPeople` names whose conversation a thread is. */
function fileGrant(settings: PersonSettingsStore, threadPeople: Record<string, string> = {}) {
  const actorPrincipalId = createActorPrincipalId(() => ({ channelViewerId, localPrincipalId: () => "owner" }));
  return createBotFileGrant(() => ({
    IDENTITY: { kind: "perspicax" },
    store: { bot: (id: string) => (id === "b1" ? { ownerUserId: "owner" } : null) },
    personSettings: settings,
    effectiveBotOwner: (record: { ownerUserId?: unknown }) => effectiveBotOwner(record, "owner"),
    actorPrincipalId,
    achievementThreadPerson: (threadId: string) => threadPeople[threadId] ?? null,
  }));
}

function storeStub(over: Partial<ThreadsHttpStore> = {}): ThreadsHttpStore {
  return {
    bots: [bot],
    groups: [room],
    bot: (id) => (id === "b1" ? bot : null),
    botByThread: (tid) => (tid === "t1" ? bot : null),
    groupByThread: (tid) => (tid === "t-g1" ? room : null),
    tasks: () => [{ threadId: "t1" }],
    taskByThread: () => ({ threadId: "t1", title: "Chat" }),
    groupTaskByThread: () => ({ threadId: "t-g1", title: "General" }),
    messagesFor: (tid) => (tid === "t1" || tid === "t-g1" ? [textMessage] : []),
    activeLeaf: () => "m1",
    activePath: () => [textMessage],
    markRead: () => undefined,
    threadReads: () => ({ "person:pr_member": { messageId: "m1" } }),
    reactToMessage: () => ({ message: textMessage, added: true }),
    ...over,
  };
}

function baseDeps(over: Partial<ThreadsHttpRouteDeps> = {}): ThreadsHttpRouteDeps {
  return {
    store: storeStub(),
    identityKind: "solo",
    attachmentsDir: "/tmp/attachments-synthetic",
    eventsDir: "/tmp/events-synthetic",
    nativeDir: "/tmp/native-synthetic",
    defaultPage: 50,
    sseHeartbeatMs: 15_000,
    streamId: "stream1",
    dataDir: tmpdir(),
    cfg: { profile: { name: "Ann" } },
    actorPrincipalId: () => "pr_member",
    requestCwAction: vi.fn(async () => ({ status: 200, body: { ok: true } })),
    threadReadsFor: () => ({ "person:pr_member": { messageId: "m1" } }),
    personSendsReadReceipts: () => true,
    notePushRead: () => undefined,
    pageSize: () => 50,
    viewerForApproval: () => ({ id: "pr_member" } as never),
    messageWindow: () => ({ messages: [textMessage] }),
    messagePage: () => ({ messages: [textMessage] }),
    turnWorkplacePrincipal: () => undefined,
    messageFileRootsForThread: () => ["/tmp"],
    closedProjectsForThread: () => [],
    threadFileRefForPath: () => ({ id: "a".repeat(24) }),
    threadFileRefsFor: () => [],
    botFileGrant: () => true,
    threadFileRoots: () => ["/tmp"],
    threadFileRefForId: () => null,
    threadFilePins: { ids: () => new Set() },
    streamOpenedHttpFile: () => undefined,
    projectMessages: (_t, messages) => [...messages],
    reactionPersonFor: () => ({ id: "person:pr_member", kind: "person", name: "Ann" }),
    legacyReactionUser: () => undefined,
    viewerFor: () => ({ kind: "all" }),
    visibleTo: () => ({ bot: () => true, group: () => true }),
    presenceViewer: () => ({ ok: false }),
    presence: { connect: () => null, touch: () => undefined },
    listedBotVisible: () => true,
    groupVisible: () => true,
    viewerId: () => "pr_member",
    channelViewerId: () => "pr_member",
    localPrincipalId: () => "pr_member",
    viewerIdentity: () => ({ name: "Ann" }),
    sessions: { isLive: () => true },
    sseClients: new Set(),
    cursorSeq: () => null,
    lastSeq: () => 0,
    audienceChangedAt: () => 0,
    replayBuffer: {
      covers: () => false,
      [Symbol.iterator]: function* () {},
    },
    wants: () => true,
    sseFrameFor: () => null,
    ...over,
  };
}

function call(
  deps: ThreadsHttpRouteDeps,
  opts: {
    method?: string;
    path?: string;
    auth?: RequestAuth;
    body?: unknown;
    query?: string;
    headers?: Record<string, string>;
    res?: Partial<ServerResponse>;
    response?: ServerResponse;
  } = {},
) {
  const sent: Sent[] = [];
  const path = opts.path ?? "/api/threads/t1/read";
  const url = new URL(`http://x${path}${opts.query ? `?${opts.query}` : ""}`);
  const route = createThreadsHttpRoutes(deps);
  const res = opts.response ?? {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    setHeader: () => undefined,
    writeHead: () => undefined,
    write: () => true,
    end: () => undefined,
    on: () => undefined,
    ...opts.res,
  } as unknown as ServerResponse;
  return (async () => {
    const out = await route({
      req: { headers: opts.headers ?? {}, socket: { setTimeout: () => undefined }, on: () => undefined } as unknown as IncomingMessage,
      res,
      url,
      path: url.pathname,
      method: opts.method ?? "GET",
      auth: opts.auth ?? sessionMember,
      json: ((_r, status, body) => { sent.push({ status, body }); }) as RouteContext["json"],
      readBody: (async () => opts.body ?? {}) as RouteContext["readBody"],
    });
    return { out, sent: sent[0], res };
  })();
}

describe("createThreadsHttpRoutes", () => {
  it("delivers the existing notice on first connection per account until account erasure", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "insights-"));
    const confirm = async (id: string) => (await call(baseDeps({
      dataDir, channelViewerId: () => id, cfg: { features: { productInsights: true } },
    }), { path: "/api/insights/notice-shown", method: "POST" })).sent;
    const connect = async (id: string, enabled = true, capable = true) => {
      const deps = baseDeps({ dataDir, cfg: { features: { productInsights: enabled } }, channelViewerId: () => id });
      const frames: string[] = [];
      try {
        await call(deps, { path: capable ? "/api/events?insightsNotice=1" : "/api/events", res: {
          write: ((chunk: Buffer | string) => { frames.push(String(chunk)); return true; }) as ServerResponse["write"],
        } });
        return frames.slice(1).map((frame) => JSON.parse(frame.slice(6)));
      } finally {
        for (const client of deps.sseClients) client.close();
      }
    };
    const notice = [{ kind: "notify", insightsNotice: true, notification: productInsightsActivationNotice() }];
    try {
      expect(await connect("ada", false)).toEqual([]);
      expect(await connect("anon:device")).toEqual([]);
      expect(await connect("ada")).toEqual(notice);
      expect(await connect("ada")).toEqual(notice);
      const replies = await Promise.all([confirm("ada"), confirm("ada")]);
      expect(replies.map((reply) => reply.body)).toEqual([{ recorded: true }, { recorded: false }]);
      expect(await connect("ada")).toEqual([]);
      expect(await connect("sam", true, false)).toEqual([]);
      expect(await connect("sam", true, false)).toEqual([]);
      expect(await connect("sam")).toEqual(notice);
      expect((await confirm("sam")).status).toBe(200);
      const folder = PERSON_PLACES.find((place) => place.id === "principal-folder")!;
      await folder.erase({ id: "ada" } as ErasedPerson, { dataDir } as PersonStores);
      expect(await connect("ada")).toEqual(notice);
      expect(await connect("sam")).toEqual([]);

      // A marker that cannot be written: said as a failure, no repeat all the
      // same, and written at the first connection once the disk accepts it.
      const marker = join(dataDir, "principals", "kim", "insights-notice-seen");
      writeFileSync(join(dataDir, "principals", "kim"), "");
      expect(await connect("kim")).toEqual(notice);
      expect((await confirm("kim")).status).toBe(503);
      expect(await connect("kim")).toEqual([]);
      rmSync(join(dataDir, "principals", "kim"));
      expect(existsSync(marker)).toBe(false);
      expect(await connect("kim")).toEqual([]);
      expect(existsSync(marker)).toBe(true);
      // What is held for a failed write goes with the account too.
      writeFileSync(join(dataDir, "principals", "lee"), "");
      expect((await confirm("lee")).status).toBe(503);
      await folder.erase({ id: "lee" } as ErasedPerson, { dataDir } as PersonStores);
      expect(await connect("lee")).toEqual(notice);
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("flushes pending stream deltas before honouring Last-Event-ID (#1971)", async () => {
    const flushed: string[] = [];
    const deps = baseDeps({
      lastSeq: () => 1,
      cursorSeq: () => 0,
      replayBuffer: {
        covers: () => true,
        [Symbol.iterator]: function* () {
          yield { seq: 1, kind: "runtime", payload: { kind: "runtime" }, frame: "id: s:1\ndata: {}\n\n", clientFrame: null };
        },
      },
      sseFrameFor: () => "id: s:1\ndata: {}\n\n",
      flushPendingStreamDeltas: () => { flushed.push("flush"); },
    });
    const writes: string[] = [];
    const res = {
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      writeHead: () => res,
      write: (chunk: string) => { writes.push(String(chunk)); return true; },
      end: () => res,
      on: () => res,
      setHeader: () => res,
      once: () => res,
    };
    await call(deps, {
      path: "/api/events",
      headers: { "last-event-id": "s:0" },
      res: res as never,
    });
    expect(flushed).toEqual(["flush"]);
    expect(writes.some((w) => w.includes('"resumed":true'))).toBe(true);
    // Stop the SSE heartbeat started by the route.
    for (const client of deps.sseClients) client.close();
  });

  it("returns PASS for foreign paths", async () => {
    const deps = baseDeps();
    expect((await call(deps, { path: "/api/bots" })).out).toBe(PASS);
    expect((await call(deps, { path: "/api/search" })).out).toBe(PASS);
    expect((await call(deps, { path: "/api/bots/b1/messages", method: "POST" })).out).toBe(PASS);
    expect((await call(deps, { path: "/api/groups/g1/messages", method: "POST" })).out).toBe(PASS);
  });

  it("answers read receipts on the happy path", async () => {
    const result = await call(baseDeps(), { path: "/api/threads/t1/read" });
    expect(result.sent?.status).toBe(200);
    expect(result.sent?.body).toMatchObject({ self: "pr_member" });
  });

  it("refuses a read receipt from a non-person", async () => {
    const deps = baseDeps({ actorPrincipalId: () => "" });
    const result = await call(deps, {
      path: "/api/threads/t1/read",
      method: "POST",
      body: { messageId: "m1" },
    });
    expect(result.sent?.status).toBe(403);
  });

  it("lists scrollback messages", async () => {
    const result = await call(baseDeps(), { path: "/api/threads/t1/messages" });
    expect(result.sent?.status).toBe(200);
    expect(result.sent?.body).toMatchObject({ messages: [textMessage], activeLeafId: "m1" });
  });

  it("404s scrollback for an unknown thread", async () => {
    const result = await call(baseDeps(), { path: "/api/threads/unknown/messages" });
    expect(result.sent?.status).toBe(404);
  });

  it("toggles a reaction on the happy path", async () => {
    const result = await call(baseDeps(), {
      path: "/api/threads/t1/messages/m1/reactions",
      method: "POST",
      body: { emoji: "👍" },
    });
    expect(result.sent?.status).toBe(200);
    expect(result.sent?.body).toMatchObject({ added: true });
  });

  it("refuses a reaction from a non-person", async () => {
    const deps = baseDeps({ reactionPersonFor: () => null });
    const result = await call(deps, {
      path: "/api/threads/t1/messages/m1/reactions",
      method: "POST",
      body: { emoji: "👍" },
    });
    expect(result.sent?.status).toBe(403);
  });

  it("forwards cw-actions", async () => {
    const requestCwAction = vi.fn(async () => ({ status: 200, body: { ok: true, id: "cw1" } }));
    const result = await call(baseDeps({ requestCwAction }), {
      path: "/api/threads/t1/cw-actions",
      method: "POST",
      body: { action: "approve" },
    });
    expect(requestCwAction).toHaveBeenCalled();
    expect(result.sent?.status).toBe(200);
  });

  it("serves one image or file without loading the rest of the conversation", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-point-read-"));
    try {
      const note = join(dir, "note.txt");
      writeFileSync(note, "point read");
      const image = { id: "img", kind: "screen", png: Buffer.from("png-bytes").toString("base64"), mime: "image/png" } as Message;
      const file = {
        id: "u1",
        role: "user",
        kind: "text",
        text: `<attached-file path="${note}" name="note.txt" />`,
      } as Message;
      let scans = 0;
      const store = storeStub({
        messageById: (_threadId, messageId) => (messageId === "img" ? image : messageId === "u1" ? file : null),
        messagesFor: () => { scans += 1; return []; },
      });
      const deps = baseDeps({ store, attachmentsDir: dir });
      const writeHead = vi.fn();
      const end = vi.fn();
      const imageGot = await call(deps, { path: "/api/threads/t1/messages/img/image", res: { writeHead, end } });
      expect(imageGot.sent).toBeUndefined();
      expect(writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ "content-type": "image/png" }));
      expect(end).toHaveBeenCalled();
      const downloaded = await call(deps, {
        path: "/api/threads/t1/messages/u1/file",
        method: "POST",
        headers: { "content-type": "application/json" },
        body: { path: note, location: true },
      });
      expect(downloaded.sent?.status).toBe(200);
      expect(scans).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    ["chart.png", "application/pdf", "image/png"],
    ["notes.pdf", "image/png", "application/pdf"],
    ["clip.webm", "audio/webm", "audio/webm"],
    ["notes.txt", "text/plain", "text/plain; charset=utf-8"],
  ])("serves the resolved reply type for %s", async (name, mime, expected) => {
    const dir = mkdtempSync(join(tmpdir(), "reply-mime-"));
    try {
      const path = join(dir, name);
      writeFileSync(path, "fixture");
      const reply = { ...textMessage, role: "bot", attachments: [{ kind: "file", path, name, mime }] } as Message;
      const ref = threadFileRefs([reply])[0]!;
      let headers: Record<string, string> | undefined;
      let closed: Promise<void> | undefined;
      const deps = baseDeps({
        store: storeStub({ messageById: () => reply }),
        attachmentsDir: dir,
        threadFileRoots: () => [dir],
        threadFileRefForPath: () => ref,
        threadFileRefForId: () => ref,
        streamOpenedHttpFile: (_req, _res, file, sent) => {
          headers = sent;
          closed = (file as OpenedMessageFile).handle.close();
        },
      });
      const location = await call(deps, {
        path: `/api/threads/t1/messages/${reply.id}/file`, method: "POST",
        headers: { "content-type": "application/json" }, body: { path, location: true },
      });
      await call(deps, { path: `/api/threads/t1/files/${ref.id}` });
      await closed;
      expect(headers).toMatchObject({ "content-type": expected, "x-content-type-options": "nosniff" });
      expect(location.sent?.body).toMatchObject({ mime: expected });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("lists conversation files", async () => {
    const result = await call(baseDeps(), { path: "/api/threads/t1/files" });
    expect(result.sent?.status).toBe(200);
    expect(result.sent?.body).toMatchObject({ files: [] });
  });

  it("applies the bot owner's setting to the room list, location and downloaded bytes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-file-sharing-"));
    try {
      const settings = new PersonSettingsStore(dir);
      const path = join(dir, "report.pdf"), spaced = join(dir, "final report.pdf");
      const attached = join(dir, "delivered.pdf");
      for (const file of [path, spaced, attached]) writeFileSync(file, "fixture bytes");
      const from = { botId: "b1", name: "Ada", color: "green" };
      const notes: Message[] = [
        { id: "prose", text: "Ready: " + path },
        { id: "code", text: "`" + spaced + "`" },
        { id: "markdown", text: "[report](" + pathToFileURL(spaced).href + ")" },
        { id: "attached", text: "Attached.", attachments: [{ kind: "file", path: attached, name: "report.pdf", mime: "application/pdf" }] },
      ].map((note, at) => ({ role: "bot", kind: "text", from, at, ...note }) as Message);
      const store = storeStub({ messagesFor: () => notes, activePath: () => notes, activeLeaf: () => undefined });
      const threadFileRefsFor = () => threadFileRefs(notes);
      const host = () => ({ store, activePath, threadFileRefs, threadFileRefsFor });
      let streamed: Promise<Buffer> | undefined;
      const deps = baseDeps({
        store, identityKind: "perspicax", attachmentsDir: dir, threadFileRefsFor,
        threadFileRefForPath: createThreadFileRefForPath(host),
        threadFileRefForId: createThreadFileRefForId(host),
        botFileGrant: fileGrant(settings),
        messageFileRootsForThread: () => [dir], threadFileRoots: () => [dir],
        streamOpenedHttpFile: (_req, _res, file) => {
          const opened = file as OpenedMessageFile;
          streamed = opened.read().finally(() => opened.handle.close());
        },
      });
      const owner = { ...sessionMember, session: { ...sessionMember.session, principalId: "owner" } } as RequestAuth;
      const reader = sessionMember;
      const base = "/api/threads/t-g1";
      const list = (auth: RequestAuth) => call(deps, { path: base + "/files", auth });
      const location = (messageId: string, file: string, auth: RequestAuth) => call(deps, {
        path: base + "/messages/" + messageId + "/file", method: "POST", auth,
        headers: { "content-type": "application/json" }, body: { path: file, location: true },
      });
      const expectBytes = async (messageId: string, file: string, auth: RequestAuth) => {
        const found = await location(messageId, file, auth);
        expect(found.sent?.status).toBe(200);
        const { downloadUrl } = found.sent!.body as { downloadUrl: string };
        streamed = undefined;
        await call(deps, { path: downloadUrl, auth });
        expect(await streamed).toEqual(Buffer.from("fixture bytes"));
        return downloadUrl;
      };
      // D-20261202-010: on by default, so nothing changes for a reader at the update.
      const opened = (await list(reader)).sent?.body as { citationAccess: unknown; files: Array<{ messageId: string }> };
      expect(opened.citationAccess).toEqual({ default: false, bots: ["b1"] });
      expect(opened.files.map((ref) => ref.messageId).sort()).toEqual(["attached", "code", "markdown", "prose"]);
      await expectBytes("prose", path, reader);
      settings.setFeatures("owner", { shareBotFiles: false });
      // A reader's own sharing switch never grants another person's citations.
      settings.setFeatures("pr_member", { shareBotFiles: true });
      const hidden = await list(reader);
      expect(hidden.sent?.body).toMatchObject({ citationAccess: { default: false, bots: [] }, files: [{ source: "attachment" }] });
      expect((await list(owner)).sent?.body).toMatchObject({ citationAccess: { default: false, bots: ["b1"] } });
      const ownerUrl = await expectBytes("prose", path, owner);
      expect((await location("prose", path, reader)).sent?.status).toBe(403);
      expect((await call(deps, { path: ownerUrl, auth: reader })).sent?.status).toBe(403);
      await expectBytes("attached", attached, reader);

      settings.setFeatures("owner", { shareBotFiles: true });
      const shared = (await list(reader)).sent?.body as { citationAccess: unknown; files: Array<{ messageId: string }> };
      expect(shared.citationAccess).toEqual({ default: false, bots: ["b1"] });
      expect(shared.files.map((ref) => ref.messageId).sort()).toEqual(["attached", "code", "markdown", "prose"]);
      await expectBytes("prose", path, reader);
      await expectBytes("code", encodeURI(spaced), reader);
      const sharedUrl = await expectBytes("markdown", spaced, reader);
      const outsider = new VisibleSet([{ ...bot, visibility: "admins" }], [room], { kind: "member", personId: "outsider" });
      for (const url of [base + "/files", base + "/messages/markdown/file", sharedUrl]) {
        const subject = pathSubject(url);
        expect(subject).toEqual({ kind: "thread", id: room.threadId });
        expect(outsider.thread(room.threadId)).toBe(false);
      }

      settings.setFeatures("owner", { shareBotFiles: false });
      expect((await call(deps, { path: sharedUrl, auth: reader })).sent?.status).toBe(403);
      await expectBytes("code", spaced, owner);
      expect(settings.canReadBotCitation(null, "owner")).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rechecks image previews after revocation and serves only an explicitly attached copy", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-image-sharing-"));
    try {
      const workspace = join(dir, "workspace"), attachments = join(dir, "attachments");
      mkdirSync(workspace);
      mkdirSync(attachments);
      const privatePath = join(workspace, "private.png"), original = join(workspace, "chart.png");
      const saved = join(attachments, "saved.png");
      const workspaceBytes = Buffer.from("workspace image"), savedBytes = Buffer.from("delivered image");
      writeFileSync(privatePath, workspaceBytes);
      writeFileSync(original, workspaceBytes);
      writeFileSync(saved, savedBytes);
      const from = { botId: "b1", name: "Ada", color: "green" };
      const messages = [
        { id: "private", text: "![private](" + privatePath + ")" },
        { id: "attachment", text: "![chart](" + saved + ")", attachments: [{ kind: "image", path: saved, name: "saved.png", mime: "image/png", source: original }] },
        { id: "reply", parentId: "attachment", text: "![chart](" + original + ")" },
      ].map((row, at) => ({ role: "bot", kind: "text", from, at, ...row }) as Message);
      const settings = new PersonSettingsStore(dir);
      const roots = vi.fn(() => [workspace]);
      const deps = baseDeps({
        store: storeStub({ messagesFor: () => messages }), identityKind: "perspicax", attachmentsDir: attachments,
        botFileGrant: fileGrant(settings),
        messageFileRootsForThread: roots,
      });
      const preview = async (messageId: string, auth: RequestAuth) => {
        const response = Object.assign(new PassThrough(), { writeHead: vi.fn() });
        const got = await call(deps, {
          path: "/api/threads/t-g1/messages/" + messageId + "/file", query: "preview=1&ref=0", auth,
          response: response as unknown as ServerResponse,
        });
        if (got.sent) {
          response.destroy();
          return { status: got.sent.status };
        }
        const chunks: Buffer[] = [];
        for await (const chunk of response) chunks.push(Buffer.from(chunk));
        return { status: response.writeHead.mock.calls[0]?.[0], bytes: Buffer.concat(chunks) };
      };
      const owner = { ...sessionMember, session: { ...sessionMember.session, principalId: "owner" } } as RequestAuth;
      expect(await preview("private", owner)).toEqual({ status: 200, bytes: workspaceBytes });
      expect(await preview("private", sessionMember)).toEqual({ status: 200, bytes: workspaceBytes });
      settings.setFeatures("owner", { shareBotFiles: false });
      expect(await preview("private", sessionMember)).toEqual({ status: 403 });
      settings.setFeatures("owner", { shareBotFiles: true });
      expect(await preview("private", sessionMember)).toEqual({ status: 200, bytes: workspaceBytes });
      rmSync(original);
      expect(await preview("reply", sessionMember)).toEqual({ status: 200, bytes: savedBytes });
      settings.setFeatures("owner", { shareBotFiles: false });
      roots.mockClear();
      expect(await preview("private", sessionMember)).toEqual({ status: 403 });
      expect(await preview("attachment", sessionMember)).toEqual({ status: 200, bytes: savedBytes });
      expect(await preview("reply", sessionMember)).toEqual({ status: 200, bytes: savedBytes });
      expect(roots).not.toHaveBeenCalled();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("opens a bot's cited files for the person whose conversation it is and for the operator at the server's own computer, sharing off", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-own-thread-files-"));
    try {
      const settings = new PersonSettingsStore(dir);
      settings.setFeatures("owner", { shareBotFiles: false });
      const cited = join(dir, "plan.md"), gone = join(dir, "old.md");
      writeFileSync(cited, "fixture bytes");
      writeFileSync(gone, "fixture bytes");
      // t1: the member's own conversation with the owner's shared bot b1;
      // t-g1: a room where b1 and a bot since removed both cited a file.
      const direct = [{ id: "d1", role: "bot", kind: "text", at: 1, text: "Saved " + cited } as Message];
      const roomNotes = [
        { id: "r1", role: "bot", kind: "text", at: 1, text: "Saved " + cited, from: { botId: "b1", name: "Ada", color: "green" } },
        { id: "r2", role: "bot", kind: "text", at: 2, text: "Saved " + gone, from: { botId: "removed", name: "Old", color: "blue" } },
      ] as Message[];
      const messagesOf = (tid: string) => (tid === "t1" ? direct : tid === "t-g1" ? roomNotes : []);
      const store = storeStub({ messagesFor: messagesOf, activePath: messagesOf, activeLeaf: () => undefined });
      const threadFileRefsFor = (tid: string) => threadFileRefs(messagesOf(tid), tid === "t1" ? "b1" : undefined);
      const host = () => ({ store, activePath, threadFileRefs, threadFileRefsFor });
      const deps = baseDeps({
        store, identityKind: "perspicax", attachmentsDir: dir, threadFileRefsFor,
        threadFileRefForPath: createThreadFileRefForPath(host),
        threadFileRefForId: createThreadFileRefForId(host),
        botFileGrant: fileGrant(settings, { t1: "pr_member" }),
        messageFileRootsForThread: () => [dir], threadFileRoots: () => [dir],
      });
      const other = { ...sessionMember, session: { ...sessionMember.session, principalId: "pr_other" } } as RequestAuth;
      const operatorHere: RequestAuth = { kind: "loopback", scopes: ["admin", "client"] };
      const location = (tid: string, messageId: string, file: string, auth: RequestAuth) => call(deps, {
        path: "/api/threads/" + tid + "/messages/" + messageId + "/file", method: "POST", auth,
        headers: { "content-type": "application/json" }, body: { path: file, location: true },
      });
      // D-20261202-010: the member's own conversation, whatever the owner's switch
      expect((await call(deps, { path: "/api/threads/t1/files", auth: sessionMember })).sent?.body)
        .toMatchObject({ citationAccess: { default: true, bots: ["b1"] }, files: [{ messageId: "d1", source: "link" }] });
      const own = await location("t1", "d1", cited, sessionMember);
      expect(own.sent?.status).toBe(200);
      const { downloadUrl } = own.sent!.body as { downloadUrl: string };
      expect((await call(deps, { path: downloadUrl, auth: other })).sent?.status).toBe(403);
      expect((await location("t1", "d1", cited, other)).sent?.status).toBe(403);
      // the operator at the server's own computer is the owner, not nobody
      const room = (await call(deps, { path: "/api/threads/t-g1/files", auth: operatorHere })).sent?.body as { citationAccess: { bots: string[] } };
      expect(room.citationAccess.bots).toContain("b1");
      expect((await location("t-g1", "r1", cited, operatorHere)).sent?.status).toBe(200);
      expect((await location("t-g1", "r1", cited, other)).sent?.status).toBe(403);
      // a removed bot's citation stays readable by the room's readers
      expect((await location("t-g1", "r2", gone, other)).sent?.status).toBe(200);
      const listed = (await call(deps, { path: "/api/threads/t-g1/files", auth: other })).sent?.body as { files: Array<{ messageId: string }> };
      expect(listed.files.map((file) => file.messageId)).toEqual(["r2"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // M-20261216-012: a project's folder (projects/<id>/ of the bot's workspace)
  // is its person's. A chat link, a folder listing, the Files tab and a file
  // by id in another person's conversation follow the conversation's verdict.
  it("leaves a project's folder out of another person's conversation, by any spelling", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-project-link-"));
    try {
      const workspace = join(dir, "workspace");
      mkdirSync(join(workspace, "projects", "p-nimbus", "files"), { recursive: true });
      writeFileSync(join(workspace, "projects", "p-nimbus", "files", "brief.md"), "Nimbus brief");
      const links = ["projects/p-nimbus/files/brief.md", "Projects/p-nimbus/files/brief.md", "projectſ/p-nimbus/files/brief.md"];
      const notes = [
        { id: "d1", role: "bot", kind: "text", at: 1, text: links.map((link) => `[brief](${link})`).join(" ") + " and [the files](projects/p-nimbus/files/)" } as Message,
      ];
      const store = storeStub({ messagesFor: () => notes, activePath: () => notes, activeLeaf: () => undefined });
      const threadFileRefsFor = () => threadFileRefs(notes, "b1");
      const refs = () => ({ store, activePath, threadFileRefs, threadFileRefsFor });
      let shut = [workspace];
      const closedProjectsForThread = vi.fn(() => shut);
      let streamed: Promise<Buffer> | undefined;
      const deps = baseDeps({
        store, identityKind: "perspicax", attachmentsDir: join(dir, "attachments"), threadFileRefsFor,
        threadFileRefForPath: createThreadFileRefForPath(refs), threadFileRefForId: createThreadFileRefForId(refs),
        messageFileRootsForThread: () => [workspace], threadFileRoots: () => [workspace], closedProjectsForThread,
        streamOpenedHttpFile: (_req, _res, file) => {
          const opened = file as OpenedMessageFile;
          streamed = opened.read().finally(() => opened.handle.close());
        },
      });
      const post = (body: Record<string, unknown>) => call(deps, {
        path: "/api/threads/t1/messages/d1/file", method: "POST", auth: sessionMember,
        headers: { "content-type": "application/json" }, body,
      });
      for (const link of links) {
        await expect(post({ path: link }), link).rejects.toMatchObject({ status: 404 });
        await expect(post({ path: link, location: true }), link).rejects.toMatchObject({ status: 404 });
      }
      await expect(post({ path: "projects/p-nimbus/files/", listFolder: true })).rejects.toMatchObject({ status: 404 });
      await expect(post({ path: "projects/p-nimbus/files/", entry: "brief.md" })).rejects.toMatchObject({ status: 404 });
      const listed = (await call(deps, { path: "/api/threads/t1/files", auth: sessionMember })).sent?.body as { files: Array<{ id: string; available: boolean }> };
      expect(listed.files.length).toBeGreaterThan(0);
      expect(listed.files.every((file) => !file.available)).toBe(true);
      await expect(call(deps, { path: `/api/threads/t1/files/${listed.files[0]!.id}`, auth: sessionMember })).rejects.toMatchObject({ status: 404 });
      // the verdict is this conversation's, for this reader
      expect(closedProjectsForThread).toHaveBeenCalledWith("b1", "t1", ["pr_member"]);

      // the project person's own conversation opens it
      shut = [];
      const found = await post({ path: links[0], location: true });
      expect(found.sent?.status).toBe(200);
      await call(deps, { path: (found.sent!.body as { downloadUrl: string }).downloadUrl, auth: sessionMember });
      expect(await streamed).toEqual(Buffer.from("Nimbus brief"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // M-20261210-026: a bot wrote `~/Desktop/drawing.svg` on the person's own
  // computer; the link named a folder called `~` under the conversation's roots.
  it("opens a home folder link on the person's own computer, and for nobody else", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sagax-home-link-"));
    try {
      const home = join(dir, "home"), workspace = join(dir, "workspace");
      mkdirSync(join(home, "Desktop"), { recursive: true });
      mkdirSync(workspace);
      const drawing = Buffer.from("<svg/>");
      writeFileSync(join(home, "Desktop", "drawing.svg"), drawing);
      const notes = [{ id: "d1", role: "bot", kind: "text", at: 1, text: "Voilà : `~/Desktop/drawing.svg`. Double-clique pour l'ouvrir." } as Message];
      const store = storeStub({ messagesFor: () => notes, activePath: () => notes, activeLeaf: () => undefined });
      const threadFileRefsFor = () => threadFileRefs(notes, "b1");
      const refs = () => ({ store, activePath, threadFileRefs, threadFileRefsFor });
      const reader = (auth: RequestAuth) => (auth.kind === "session" ? auth.session.principalId ?? "" : "");
      const readOnDesktop = vi.fn(async (_person: string, operation: { action: string; path?: string }) =>
        operation.path === "~/Desktop/drawing.svg" ? { content: [{ type: "text", text: drawing.toString("base64") }] } : { content: [{ type: "text", text: "ENOENT" }], isError: true });
      const computer = (organization: boolean): ComputerFilesHost => ({
        organization, home: () => home, computerPerson: () => "pr_member",
        threadPerson: (tid) => (tid === "t1" ? "pr_member" : null),
        desktop: (person) => ({ id: "desk-" + person }), request: readOnDesktop as ComputerFilesHost["request"],
      });
      let streamed: Promise<Buffer> | undefined;
      const deps = (organization: boolean) => baseDeps({
        store, identityKind: organization ? "perspicax" : "solo", attachmentsDir: join(dir, "attachments"), threadFileRefsFor,
        threadFileRefForPath: createThreadFileRefForPath(refs), threadFileRefForId: createThreadFileRefForId(refs),
        messageFileRootsForThread: () => [workspace], threadFileRoots: () => [workspace],
        computerFiles: (auth, tid) => computerFilesFor(computer(organization), reader(auth), tid),
        streamOpenedHttpFile: (_req, _res, file) => {
          const opened = file as OpenedMessageFile;
          streamed = opened.read().finally(() => opened.handle.close());
        },
      });
      const other = { ...sessionMember, session: { ...sessionMember.session, principalId: "pr_other" } } as RequestAuth;
      const post = (routes: ThreadsHttpRouteDeps, auth: RequestAuth, location: boolean, res?: Partial<ServerResponse>) => call(routes, {
        path: "/api/threads/t1/messages/d1/file", method: "POST", auth, res,
        headers: { "content-type": "application/json" }, body: { path: "~/Desktop/drawing.svg", ...(location ? { location: true } : {}) },
      });

      // A solo server is the person's own computer: its home, for them.
      const solo = deps(false);
      const found = await post(solo, sessionMember, true);
      expect(found.sent?.status).toBe(200);
      await call(solo, { path: (found.sent!.body as { downloadUrl: string }).downloadUrl, auth: sessionMember });
      expect(await streamed).toEqual(drawing);
      expect((await call(solo, { path: "/api/threads/t1/files", auth: sessionMember })).sent?.body).toMatchObject({ files: [{ available: true, name: "drawing.svg" }] });
      // anyone else on that computer's server: not their home, not found
      await expect(post(solo, other, true)).rejects.toMatchObject({ status: 404 });
      expect((await call(solo, { path: "/api/threads/t1/files", auth: other })).sent?.body).toMatchObject({ files: [{ available: false }] });

      // An organization server reads it on the person's own computer.
      const org = deps(true);
      expect((await post(org, sessionMember, true)).sent).toMatchObject({ status: 409, body: { code: "streaming_location_unavailable" } });
      const writeHead = vi.fn(), end = vi.fn();
      await post(org, sessionMember, false, { writeHead, end });
      expect(writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ "content-length": String(drawing.length), "cache-control": "private, no-store" }));
      expect(end).toHaveBeenCalledWith(drawing);
      expect(readOnDesktop.mock.calls.map(([person]) => person)).toEqual(["pr_member"]);
      // two people: the same link read by someone else reads no one's computer
      await expect(post(org, other, false)).rejects.toMatchObject({ status: 404 });
      expect(readOnDesktop).toHaveBeenCalledTimes(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reads thread events for a known thread", async () => {
    const result = await call(baseDeps(), { path: "/api/threads/t1/events" });
    // readThreadEvents reads from disk; empty dirs yield an empty page shape or throw.
    // A missing log answers as an empty inspector page (status 200).
    expect(result.out).not.toBe(PASS);
    expect(result.sent?.status === 200 || result.sent === undefined).toBe(true);
  });

  it("the Markdown export names the application that wrote a line, never the person (#9826)", async () => {
    const written = { ...textMessage, sender: { id: "pr_member", name: "Ann" } };
    const lines = [{ ...written, application: "Osprey Desk", text: "from the application" }, { ...written, id: "m2", text: "from Ann" }] as unknown as Message[];
    let sentText = "";
    await call(baseDeps({ store: storeStub({ activePath: () => lines }), projectMessages: ((_id: string, rows: Message[]) => rows) as never }), {
      method: "GET", path: "/api/threads/t1/export", res: { end: ((text: string) => { sentText = text; }) as never },
    });
    expect(sentText).toContain("**Osprey Desk:**\n\nfrom the application");
    expect(sentText).toContain("**Ann:**\n\nfrom Ann");
  });
});
