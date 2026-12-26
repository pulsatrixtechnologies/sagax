// @ts-nocheck
/** runInternal (#1388). Pure move from server/index.ts. */
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { flushOwnedFilesSync } from "../atomic.ts";
import { json, readBody } from "../harness/http.ts";
import { answeredInApp, goOnAnswered } from "../approvals/answered-in-app.ts";
import { BOTMAIL_CONFINED_SECRET_REFUSED, botmailConfinedInternalRefusal } from "../mail/bot-inbound-mail.ts";
import { closeMessageDb } from "../messages/message-db.ts";
import { confinedInternalAction, confinedInternalCall, reachesOut, reachOutAnswer, waitPassed } from "./unproven-action.ts";
import { ROUTINE_WITHHELD_REFUSED } from "../routines/routine-origin.ts";
import { reachablePeers } from "../peers/peer-roster.ts";
import { serveWork } from "../messages/work-source.ts";
import { PASS, dispatchRoutes } from "../routes/table.ts";
import { createInternalSignInRoutes } from "../routes/sign-in.ts";
import { COMPUTER_JOURNAL_PATH } from "../saved-steps/journal-tap.ts";
import { fillPluginBot } from "../../shared/bot-act.ts";
import { CONFIDENTIAL_PEER_REFUSED, confidentialInternalRefusal, mcpConfidentialVerdict } from "../threads/confidential-threads.ts";
import { COMPUTER_SELECT_TOOL } from "../computer/auto-computer.ts";
import { DESKTOP_BRIDGE_TOOLS } from "../desktop/desktop-bridge-tools.ts";
import { isLoopbackAddress } from "../people/personal-mcp-path.ts";
import { USER_SANDBOX_TOOLS } from "../sandbox/user-sandbox-tools.ts";
import { engineSettingsRefusal, passesSettingsDoor } from "./engine-settings-door.ts";
import { isToolListRequest, noteTurnServed, turnServedMount } from "../turns/turn-trace.ts";
import { callLineToolRefusal } from "../voice/call-line-check.ts";
export type Host = Record<string, any>;

const PROXIED_TOOL_LIST_PATHS = new Set([
  "/api/internal/desktop/mcp",
  "/api/internal/workplace/mcp",
  "/api/internal/sandbox/mcp",
]);

/** #6684: a kept engine lists tools in the gap after the previous turn's
 * capability was revoked and before this turn mints the next bearer. The
 * three catalogs are fixed, so the list still answers and the engine keeps
 * the tools. A call still needs the bearer. An older desktop's extra Apple
 * app tools, and a bot folder note on the environment list, stay on the
 * authorized route. */
async function toolListWithoutCapability(host: Host, req: IncomingMessage, method: string, path: string): Promise<{ tools: readonly unknown[] } | null> {
  const from = req.socket?.remoteAddress;
  if (method !== "POST" || !PROXIED_TOOL_LIST_PATHS.has(path) || typeof from !== "string" || !isLoopbackAddress(from)) return null;
  if (path === "/api/internal/sandbox/mcp") {
    if (!host.userSandboxAvailable?.()) return null;
  } else if (host.IDENTITY?.kind !== "perspicax") {
    return null;
  }
  let body: unknown;
  try {
    body = await readBody(req);
  } catch {
    return null;
  }
  if (!isToolListRequest(body)) return null;
  if (path === "/api/internal/workplace/mcp") return { tools: [COMPUTER_SELECT_TOOL] };
  if (path === "/api/internal/desktop/mcp") return { tools: DESKTOP_BRIDGE_TOOLS };
  return { tools: USER_SANDBOX_TOOLS };
}

/** POST /api/testing/org-library: a test relay of the organization library,
 * behind its test key. */
async function runTestingOrgLibrary(host: Host, req: IncomingMessage, res: ServerResponse) {
  const expected = Buffer.from(process.env.SAGAX_TEST_ORG_LIBRARY_KEY ?? "");
  const header = req.headers["x-openmausbot-test-org-library"];
  const actual = Buffer.from(Array.isArray(header) ? "" : String(header ?? ""));
  if (expected.length < 32 || actual.length !== expected.length || !timingSafeEqual(actual, expected) || !host.orgLibrary) {
    json(res, 404, { error: "not found" });
    return true;
  }
  const body = await readBody(req);
  const applied = host.orgLibrary.applyRelay(body?.library ?? null);
  await host.orgLibrary.settled();
  json(res, applied.ok ? 200 : 400, { ...applied, report: host.orgLibrary.lastReport() });
  return true;
}

/** POST /api/testing/internal-capability: mint a turn capability for a test,
 * behind its test key. */
async function runTestingInternalCapability(host: Host, req: IncomingMessage, res: ServerResponse) {
  const expected = process.env.SAGAX_TEST_INTERNAL_CAPABILITY_KEY ?? "";
  const testHeader = req.headers["x-sagax-test-capability"];
  const actual = Array.isArray(req.headers["x-openmausbot-test-capability"])
    ? ""
    : String(req.headers["x-openmausbot-test-capability"] ?? "");
  const expectedBytes = Buffer.from(expected);
  const actualBytes = Buffer.from(testHeader === undefined ? actual : typeof testHeader === "string" ? testHeader : "");
  if (
    !expected ||
    actualBytes.length !== expectedBytes.length ||
    !timingSafeEqual(actualBytes, expectedBytes)
  ) {
    json(res, 404, { error: "not found" });
    return true;
  }
  const parsed = z.object({
    botId: z.string().regex(/^[\w-]{1,128}$/),
    threadId: z.string().regex(/^[\w-]{1,128}$/),
    kind: z.enum(["agents", "connectors", "computer", "data"]).default("agents"),
    depth: z.number().int().min(0).max(host.MAX_COMMS_DEPTH).default(0),
    skillAuthoring: z.boolean().default(false),
    // a chat turn's capability, so a test can reach coordinate_bots
    roomCoordination: z.boolean().default(false),
    deliversSavedFiles: z.boolean().default(false),
    // the person whose request this turn is, as a real turn records it
    // (bot creation judges it, server/bots/bot-creation.ts)
    speakerPrincipalId: z.string().regex(/^[\w:.@-]{1,200}$/).optional()
  }).strict().safeParse(await readBody(req));
  if (!parsed.success || !host.store.bot(parsed.data.botId)) {
    json(res, 400, { error: "invalid test capability" });
    return true;
  }
  // A turn running in that thread lends the capability its own
  // generation and root: what the capability does belongs to that turn,
  // whose end settles it (a card it leaves parks that root). Otherwise
  // the capability stands in for a turn of that bot in that thread, so
  // the hand-offs it makes need what any turn's have: the turn's root,
  // begun as a person's turn there would begin it, and ended when a
  // newer generation revokes it (standInRoots).
  const live = host.activeInternalGenerationByThread.get(parsed.data.threadId);
  const liveRoot = live ? host.coordinator.node(live) : undefined;
  const generation = live && liveRoot && !host.ENDED.has(liveRoot.status) && !host.standInRoots.has(live)
    ? live : host.beginInternalCapabilityGeneration(parsed.data.threadId);
  if (generation !== live) {
    host.standInRoots.add(generation);
    const minted = host.store.bot(parsed.data.botId)!;
    const threadId = parsed.data.threadId;
    const owner = host.connectorThread(minted.id, threadId);
    const latestUser = [...host.store.activePath(threadId)].reverse().find((message) => message.role === "user" && message.kind === "text" && message.text);
    const opener = host.handoffOpener({ botId: minted.id, threadId }, threadId);
    host.coordinator.beginTurn({
      id: generation, address: { botId: minted.id, threadId, ...(owner?.group ? { groupId: owner.group.id } : {}) }, brief: latestUser?.text ?? "",
      level: owner?.group ? host.delegatedLevel.roomTurn(minted, threadId, undefined) : host.approvalModeForTurn(host.store.projectBotForTask(minted.id, threadId) ?? minted, false, threadId),
      ...(opener ? { opener } : {}), origin: host.requestWorkOrigin({ line: latestUser }), ...host.personForJoin(threadId),
    });
  }
  const { deliversSavedFiles, speakerPrincipalId, ...grants } = parsed.data;
  if (speakerPrincipalId) {
    host.turnSpeakers.set(parsed.data.threadId, { origin: "person", principalId: speakerPrincipalId });
    host.turnSpeakerPrincipals.set(parsed.data.threadId, speakerPrincipalId);
  }
  const token = host.mintInternalCapability({
    ...grants,
    ...(deliversSavedFiles ? { deliversSavedFiles } : {}),
    generation,
    createdBots: 0,
    openedThreads: 0
  });
  json(res, 201, { token });
  return true;
}

/** POST /api/testing/held-request (#3346): open a request the server holds
 * for a connector call in the thread's running turn, behind the internal
 * capability test key, and answer once it is decided. The principal is the
 * turn's (its engine and its speaker), never the body's. */
async function runTestingHeldRequest(host: Host, req: IncomingMessage, res: ServerResponse) {
  const expected = Buffer.from(process.env.SAGAX_TEST_INTERNAL_CAPABILITY_KEY ?? "");
  const header = req.headers["x-openmausbot-test-capability"];
  const actual = Buffer.from(Array.isArray(header) ? "" : String(header ?? ""));
  if (expected.length < 32 || actual.length !== expected.length || !timingSafeEqual(actual, expected) || !host.heldRequests) {
    json(res, 404, { error: "not found" });
    return true;
  }
  const parsed = z.object({
    threadId: z.string().regex(/^[\w-]{1,128}$/),
    mcpTool: z.string().regex(/^[\w.-]{1,128}$/),
    summary: z.string().max(500).optional(),
    input: z.string().max(10_000).optional(),
    outbound: z.boolean().optional(),
    // #4081: decided as the engine's own ask (the sandbox bridge)
    asEngine: z.boolean().optional(),
    sameArgs: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  }).strict().safeParse(await readBody(req));
  if (!parsed.success) {
    json(res, 400, { error: "invalid held request" });
    return true;
  }
  const { threadId, ...call } = parsed.data;
  const engine = host.runningTurnEngines.get(threadId);
  if (!engine) {
    json(res, 409, { error: "no running turn" });
    return true;
  }
  const turnId = host.liveTurnByThread.get(threadId);
  const { requestId, decision } = host.heldRequests.open({
    threadId,
    ...(turnId ? { turnId } : {}),
    providerInstanceId: engine.instanceId,
    provider: engine.driverKind,
    ...call,
  });
  json(res, 200, { requestId, ...(await decision) });
  return true;
}

/** POST /api/testing/close-stores: closes this process's databases so a test
 * can rename or remove their files: Windows refuses that while a connection
 * still holds one, and the stores live here, in the server process, not in
 * the test worker that made the request. The next write reopens them. Behind
 * the internal capability test key, like the two testing routes above. */
async function runTestingCloseStores(_host: Host, req: IncomingMessage, res: ServerResponse) {
  const expected = Buffer.from(process.env.SAGAX_TEST_INTERNAL_CAPABILITY_KEY ?? "");
  const header = req.headers["x-openmausbot-test-capability"];
  const actual = Buffer.from(Array.isArray(header) ? "" : String(header ?? ""));
  if (expected.length < 32 || actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    json(res, 404, { error: "not found" });
    return true;
  }
  await readBody(req);
  closeMessageDb();
  // Last: the flush hands a deferred registry write to the connection, which
  // closes with it; nothing writes after this point (see closeImportedStores).
  flushOwnedFilesSync();
  json(res, 200, { closed: true });
  return true;
}

export function createRunInternal(getHost: () => Host): any {
async function runInternal(req: IncomingMessage, res: ServerResponse, url: URL, path: string, method: string, auth: RequestAuth) {
  const host = getHost();

  if (method === "POST" && path === "/api/testing/org-library") return runTestingOrgLibrary(host, req, res);
  if (method === "POST" && path === "/api/testing/internal-capability") return runTestingInternalCapability(host, req, res);
  if (method === "POST" && path === "/api/testing/held-request") return runTestingHeldRequest(host, req, res);
  if (method === "POST" && path === "/api/testing/close-stores") return runTestingCloseStores(host, req, res);
  // ── internal peer-agent comms (localhost + bot capability only) ───
  // The agents-proxy (spawned inside a bot's agent process) calls these to
  // discover peers and hand a message to one. Not part of the public API.
  if (path.startsWith("/api/internal/")) {
    // The harness's browser, cloud computer and Data servers over MCP
    // streamable HTTP (server/mcp/harness-mcp-http.ts): each frame goes to the
    // route below with its bearer, through every check that follows.
    const harnessHttpKind = host.harnessMcpHttpKind(path);
    if (harnessHttpKind) {
      // #3623: this route answers `initialize` itself, so the mount's first
      // request is noted here; its tool list reaches the route below.
      const httpCapability = host.authorizedInternalCapability(req.headers.authorization);
      const httpMount = httpCapability?.kind === harnessHttpKind ? turnServedMount(harnessHttpKind) : undefined;
      if (httpMount) noteTurnServed(httpCapability.threadId, httpMount, "in");
      await host.serveHarnessMcpHttp(req, res, harnessHttpKind, `http://127.0.0.1:${host.PORT}`);
      return true;
    }
    const internalCapability = host.authorizedInternalCapability(req.headers.authorization);
    if (!internalCapability) {
      const listed = await toolListWithoutCapability(host, req, method, path);
      if (listed) {
        json(res, 200, { result: listed });
        return true;
      }
      json(res, 401, { error: "unauthorized" });
      return true;
    }
    const internalSender = host.store.bot(internalCapability.botId);
    if (!internalSender) {
      json(res, 401, { error: "unauthorized" });
      return true;
    }
    // A confidential thread's turn writes nothing other people or threads
    // read: memory, logs, rules, docs, skills, routines
    // (server/threads/confidential-threads.ts).
    if (host.store.isConfidentialThread(internalCapability.threadId)) {
      const confidentialRefusal = confidentialInternalRefusal(path, method);
      if (confidentialRefusal) {
        json(res, 403, confidentialRefusal);
        return true;
      }
    }
    // A routine confirmed, changed or resumed out of the app runs without the
    // saved secrets, whatever starts it (server/routines/routine-origin.ts).
    if (host.botmailConfined.withheld?.(internalCapability.threadId) && botmailConfinedInternalRefusal(path, method)?.error === BOTMAIL_CONFINED_SECRET_REFUSED) {
      json(res, 403, { error: ROUTINE_WITHHELD_REFUSED, code: "routine_without_secrets" });
      return true;
    }
    // A confined mail-woken run cannot pass its confinement on to derived work, and a text's turn is asked instead: one
    // card in the app for each action (unproven-action.ts).
    const confined = confinedInternalCall(host, internalCapability, path, method);
    if (confined.refusal) {
      json(res, 403, confined.refusal);
      return true;
    }
    if (internalCapability.generation === host.EXTERNAL_RUNTIME_GENERATION && !host.externalRuntimeMayCall(method, path)) {
      json(res, 403, { error: "an external runtime can only list, ask, delegate to and coordinate its peers and read its delegations and assignments" });
      return true;
    }
    const requiredCapabilityKind = path === "/api/internal/hook"
      ? "hooks"
      : path === "/api/internal/browser/mcp"
      ? "browser"
      : path === host.DATA_INTERNAL_MCP_PATH
      ? "data"
      : path === "/api/internal/phone/claim"
      ? "phone"
      : path === "/api/internal/messages/mcp"
      ? "messages"
      : path === "/api/internal/sandbox/mcp"
      ? "sandbox"
      : path === "/api/internal/desktop/mcp"
      ? "desktop"
      : path === "/api/internal/workplace/mcp"
      ? "workplace"
      : path === "/api/internal/personal-mcp"
      ? "personal-mcp"
      : path === "/api/internal/perspicax/mcp"
      ? "perspicax"
      : path.startsWith("/api/internal/connectors/")
      ? "connectors"
      : path === "/api/internal/computer-control" || path === "/api/internal/computer/mcp" || path === COMPUTER_JOURNAL_PATH
        ? "computer"
        : "agents";
    if (internalCapability.kind !== requiredCapabilityKind) {
      json(res, 403, { error: "this internal capability cannot access that service" });
      return true;
    }
    // A turn that works for a phone call whose line is asked before an
    // operation: one of this server's own tools is shown to the line first.
    const lineRefusal = await callLineToolRefusal(host, internalCapability, req.headers);
    if (lineRefusal) { json(res, 403, lineRefusal); return true; }
    // #3623: while the engine's setup waits for its tool servers, the turn's
    // trace notes this mount's first request and its tool list answer
    // (toolsServed on the latency line). Mount and times only.
    const servedMount = turnServedMount(internalCapability.kind);
    if (servedMount) noteTurnServed(internalCapability.threadId, servedMount, "in");
    // A coordinated direct turn's ask_bot and delegate_bot are aliases of
    // coordinate_bots on the runtime (their routes' adapter); a routine or
    // webhook run thread's own direct call keeps the legacy ledger. A room
    // keeps the single teamwork path.
    if (internalCapability.roomCoordination && method === "POST" && ["/api/internal/ask-bot", "/api/internal/delegate-bot"].includes(path) &&
        host.store.groupByThread(internalCapability.threadId)) {
      json(res, 409, { error: "Use coordinate_bots for teamwork; it queues actual teammates and resumes you automatically." });
      return true;
    }
    // Query/body sender ids remain on the wire for proxy compatibility,
    // but the opaque bearer is the authority. Refuse disagreement instead
    // of letting a Full bot reuse its own token to impersonate a peer.
    for (const key of ["self", "fromBotId", "botId"] as const) {
      const claimed = url.searchParams.get(key);
      if (claimed !== null && claimed !== internalSender.id) {
        json(res, 403, { error: "the internal capability belongs to a different bot" });
        return true;
      }
    }
    const claimedThread = url.searchParams.get("fromThreadId");
    if (claimedThread !== null && claimedThread !== internalCapability.threadId) {
      json(res, 403, { error: "the internal capability belongs to a different conversation" });
      return true;
    }
    // read once: the confidential MCP gate below may read it before its route
    let internalBody: Promise<Record<string, unknown>> | undefined;
    const readInternalBody = () => (internalBody ??= readInternalBodyOnce());
    const readInternalBodyOnce = async () => {
      const body = await readBody(req);
      if (servedMount && isToolListRequest(body)) {
        res.once("finish", () => noteTurnServed(internalCapability.threadId, servedMount, "out"));
      }
      // The body may arrive slowly. Authorization at header time is not a
      // lease: if the owning turn settled while bytes were in flight, this
      // request must die before it reaches any side effect.
      if (!host.internalCapabilityIsActive(internalCapability)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
      if (body && typeof body === "object" && !Array.isArray(body)) {
        for (const key of ["fromBotId", "botId"] as const) {
          if (body[key] !== undefined && String(body[key]) !== internalSender.id) {
            throw Object.assign(new Error("the internal capability belongs to a different bot"), { status: 403 });
          }
        }
        for (const key of ["fromThreadId", "threadId"] as const) {
          if (body[key] !== undefined && String(body[key]) !== internalCapability.threadId) {
            throw Object.assign(new Error("the internal capability belongs to a different conversation"), { status: 403 });
          }
        }
      }
      return body;
    };
    const reaches = confined.confined && !confined.asksInApp && passesSettingsDoor(path, method) ? engineSettingsRefusal({ botId: internalSender.id, body: await readInternalBody(), readsOnly: host.isReadOnlyCommand }) : null;
    if (reaches) { json(res, reaches.status, reaches.body); return true; }
    if (confined.readsBody) {
      const answer = await confinedInternalAction(host, { ...confined, capability: internalCapability, headers: req.headers, path, method, body: await readInternalBody() ?? {} });
      if (answer === "allowed") goOnAnswered(internalCapability.threadId, res);
      else if (answer) { json(res, answer.status, answer.body); return true; }
    }
    if (reachesOut(path)) {
      const answer = await reachOutAnswer(host, { capability: internalCapability, headers: req.headers, path, method, body: await readInternalBody() ?? {} }, confined);
      if (answer === "allowed") goOnAnswered(internalCapability.threadId, res);
      else if (answer) { json(res, answer.status, answer.body); return true; }
    }
    // whose words the turn answers, for what its tools make here that acts later
    if (internalCapability.kind === "agents" && method !== "GET") serveWork(host.botmailConfined.writes?.(internalCapability.threadId), res);
    const requireActiveInternalCapability = () => {
      if (!host.internalCapabilityIsActive(internalCapability)) {
        throw Object.assign(new Error("the internal turn capability has expired"), { status: 401 });
      }
    };
    // A confidential thread's calls to other MCP servers: reads pass,
    // anything else waits for the owner's card with its exact arguments,
    // whatever the approval mode (server/threads/confidential-threads.ts).
    if (method === "POST" && host.CONFIDENTIAL_GATED_MCP_PATHS.has(path) && host.store.isConfidentialThread(internalCapability.threadId)) {
      const envelope = host.CONFIDENTIAL_GATED_MCP_PATHS.get(path);
      const raw: unknown = await readInternalBody();
      // a personal server's call arrives wrapped: { message: <JSON-RPC> }
      const frame: unknown = envelope === "message" && raw && typeof raw === "object" ? (raw as { message?: unknown }).message : raw;
      if (Array.isArray(frame)) {
        const answer = { jsonrpc: "2.0", id: null, error: { code: -32600, message: CONFIDENTIAL_PEER_REFUSED } };
        json(res, 200, envelope === "message" ? { message: answer } : answer);
        return true;
      }
      const call = frame && typeof frame === "object" && (frame as { method?: unknown }).method === "tools/call"
        ? (frame as { params?: { name?: unknown; arguments?: unknown } }).params : undefined;
      if (call && typeof call.name === "string") {
        const callArgs = call.arguments && typeof call.arguments === "object" && !Array.isArray(call.arguments) ? call.arguments as Record<string, unknown> : undefined;
        const refused = host.confidentialPerspicaxRefusal(internalCapability, call.name, callArgs, (tool) => mcpConfidentialVerdict(tool), path);
        if (refused) {
          const answer = { jsonrpc: "2.0", id: (frame as { id?: unknown }).id, result: { content: [{ type: "text", text: refused }], isError: true } };
          json(res, 200, envelope === "message" ? { message: answer } : envelope === "result" ? { result: answer.result } : answer);
          return true;
        }
      }
    }
    // The agent-to-agent API (server/agent-api.ts): the bot is the caller,
    // reaching the peers its team and allow-list let it reach.
    const agentApiTool = host.internalAgentApiTool(method, path);
    if (agentApiTool) {
      const body = await readInternalBody();
      if (!host.connectorThread(internalSender.id, internalCapability.threadId)) {
        json(res, 403, { error: "source conversation does not belong to sender" });
        return true;
      }
      const aborted = new AbortController();
      res.on("close", () => aborted.abort());
      const answer = await host.agentApi.call({
        kind: "bot",
        id: internalSender.id,
        name: internalSender.name,
        scopes: host.agentApiBotScopes(internalSender),
        via: "agents-mcp",
        sourceThreadId: internalCapability.threadId,
        depth: internalCapability.depth,
        // read once, as the bot asks: an approval card may hold the request while its conversation changes
        ...host.botmailConfined.setOff({ threadId: internalCapability.threadId, ...(confined.confined && !confined.asksInApp ? { confined: true } : {}) }),
        // the person the source turn speaks for: its completion turn speaks
        // for them too, so their Perspicax connectors stay mounted (production
        // 2026-10-12: unknown_speaker on the a2a wake). Never a routine's.
        ...(!host.turnRoutineLineage.has(internalCapability.threadId) && host.turnSpeakerPrincipals.get(internalCapability.threadId)
          ? { speakerPrincipalId: host.turnSpeakerPrincipals.get(internalCapability.threadId)! } : {})
      }, agentApiTool, body ?? {}, aborted.signal);
      json(res, answer.status, answer.body);
      return true;
    }
    const cloudAgentAction = host.cloudAgentInternalAction(method, path);
    if (cloudAgentAction) {
      const body = await readInternalBody();
      let principalId = host.turnSpeakerPrincipals.get(internalCapability.threadId);
      if (!principalId && host.IDENTITY.kind !== "perspicax") principalId = host.localPrincipalId();
      if (!principalId) {
        json(res, 403, { error: "Cloud agents need a signed-in person with provider credentials." });
        return true;
      }
      const answer = await host.handleCloudAgentInternal(
        cloudAgentAction,
        (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>,
        {
          manager: host.cloudAgentManager,
          principalId,
          botId: internalSender.id,
          threadId: internalCapability.threadId
        },
      );
      json(res, answer.isError ? 400 : 200, answer);
      return true;
    }
    if (host.readAndDraft.refusesRoute(internalSender, internalCapability.threadId, method, path)) {
      json(res, 403, { error: "This work reads and drafts only." });
      return true;
    }
    {
      const waitHandled = await host.waitsBoot.routes({
        method, path, res, json,
        botId: internalSender.id,
        threadId: internalCapability.threadId,
        readBody: readInternalBody,
        sourceRefusal: () => {
          const source = host.connectorThread(internalSender.id, internalCapability.threadId);
          const origin = host.turnOrigin(internalCapability);
          // what a text asked is theirs once they allowed it in the app, and so is a wait that only tells
          const theirs = answeredInApp(internalCapability.threadId) || waitPassed(confined, path);
          return host.waitSourceRefusal({
            owned: source !== null,
            room: Boolean(source?.group),
            depth: internalCapability.depth,
            handedOff: Boolean(internalCapability.roomHandoffId),
            routineRun: Boolean(host.activeRoutineRunForThread(internalCapability.threadId)),
            outsideDriven: (origin.kind === "outside" && !theirs) || Boolean(internalCapability.externalRuntime),
            personStarted: origin.kind === "user" || theirs,
            guest: host.cloudGuestDriven(internalCapability.threadId)
          });
        },
        hostRefusal: () => {
          const plan = host.turnSurfacePlan(internalSender, undefined, internalCapability.threadId).computer;
          const place = plan === "local" || plan === "vm" || plan === "cloud" ? plan : null;
          return host.hostWaitRefusal({ cloudHome: false, hosted: host.HOSTED_WORKSPACE, guest: host.cloudGuestDriven(internalCapability.threadId), place });
        },
        guest: () => host.cloudGuestDriven(internalCapability.threadId),
        peer: (name) => host.findWaitPeer(reachablePeers(host.store.bots, internalSender), internalSender.id, name)
      });
      if (waitHandled !== PASS) return true;
    }
    if (path === "/api/internal/act" && method === "POST") {
      const body = await readInternalBody();
      const acting = host.store.projectBotForTask(internalSender.id, internalCapability.threadId) ?? internalSender;
      const result = await host.botActs().handle({
        facts: host.actTurnFacts(internalCapability.threadId, internalCapability.generation),
        raw: fillPluginBot(body, internalSender.id),
        threadId: internalCapability.threadId,
        botId: internalSender.id,
        botName: acting.name,
        botColor: acting.color,
        mode: host.approvalModeForTurn(acting, false, internalCapability.threadId)
      });
      json(res, result.status, result.body);
      return true;
    }
    if (await dispatchRoutes([host.savedSteps.journalRoutes({ capability: internalCapability, readBody: readInternalBody })], { req, res, url, path, method, auth, json, readBody })) return true;
    if (await dispatchRoutes([createInternalSignInRoutes({
      readBody: readInternalBody,
      request: (site, reason) => host.requestSignIn(internalSender, internalCapability.threadId, site, reason),
    })], { req, res, url, path, method, auth, json, readBody })) return true;
    // The cloud computer's tools (harness-mcp-proxy computer): the turn's
    // capability names its Boat, and the Boat credential stays here. A
    // capability minted before the Boat existed (boxId null) acts on the
    // one its first call's claim created or woke (mountBotBoat).
    if (method === "POST" && path === host.DATA_INTERNAL_MCP_PATH) {
      const body = await readInternalBody();
      const unavailable = host.dataEngine.unavailable();
      if (unavailable !== null) {
        json(res, 503, { error: `Data tools are unavailable: ${unavailable}` });
        return true;
      }
      const scopeKey = host.dataScopeForTurn(internalSender, internalCapability.threadId);
      if (scopeKey === null) {
        json(res, 403, { error: "This thread's Data belongs to another person." });
        return true;
      }
      const abort = new AbortController();
      res.once("close", () => { if (!res.writableEnded) abort.abort(); });
      requireActiveInternalCapability();
      let result;
      try {
        // #3539: the database (and DuckDB's native library) opens at the
        // first tools/call, never for the tools/list every turn sends.
        result = await host.dataRpc(body, {
          openDatabase: () => host.dataEngine.forBot(scopeKey), sheet: host.dataSheets.for(scopeKey),
          compileChart: host.compileChart, validateVegaLite: host.validateVegaLite, renderer: host.chartRenderer,
          exportRoots: () => host.dataExportRoots(internalSender, scopeKey),
          confinedRoots: () => host.dataConfinedRoots(scopeKey),
          downloadDir: () => host.dataDownloadDir(scopeKey),
          signal: abort.signal, assertActive: requireActiveInternalCapability,
          onShow: (card) => {
            // The receipt names the tool that ran; the card's title lives in
            // dataResult, where no consumer mistakes it for a status or error.
            host.store.appendMessage(internalCapability.threadId, {
              role: "bot", kind: "activity", tool: { name: "data_show", ok: true },
              dataResult: { botId: internalSender.id, cardId: card.id, title: card.title, kind: card.kind, sql: card.sql },
              ...(host.store.groupByThread(internalCapability.threadId)
                ? { from: { botId: internalSender.id, name: internalSender.name, color: internalSender.color } } : {})
            });
          }
        });
      } catch (error) {
        if (error instanceof host.DataFailure) {
          json(res, 503, { error: error.message });
          return true;
        }
        throw error;
      }
      json(res, 200, { result });
      return true;
    }
    if (await host.dispatchInternalRoutes(host.INTERNAL_ROUTES, { res, path, method, json, capability: internalCapability, readBody: readInternalBody, url, headers: req.headers,
      reachOut: (body) => reachOutAnswer(host, { capability: internalCapability, headers: req.headers, path, method, body }, confined) })) return true;
    // #1388 I1: browser..computer-control moved to internal-environments
    // #1388 I5: ask-bot..create-room moved to internal-bot-chat / internal-rooms
    if (host.isInternalVoiceCallEnd(method, path)) {
      await readInternalBody();
      const ending = host.voiceCalls.requestEnd(internalCapability.threadId);
      if (!ending) {
        json(res, 409, { error: "There is no live phone call on this conversation. Do not call end_call." });
        return true;
      }
      // The goodbye is still being written. The session, the warm process
      // and the other devices wait until this turn finishes.
      json(res, 200, { ending: true, callId: ending.callId });
      return true;
    }
    if (host.isInternalVoiceCallChatPost(method, path)) {
      // M-20261215-044: the call's post_to_chat. The text lands on the
      // capability's own thread only (its claimed thread was checked above),
      // and only while that thread is on a live call: the refusal names the
      // tool, so a turn that is not a call never sees a partial post.
      const body = await readInternalBody();
      const text = body && typeof body.text === "string" ? body.text.trim() : "";
      const none = "There is no live call on this conversation. Do not call post_to_chat.";
      if (!text) { json(res, 400, { error: "post_to_chat needs text." }); return true; }
      if (!host.voiceCalls.active(internalCapability.threadId)) { json(res, 409, { error: none }); return true; }
      const sender = internalSender;
      host.store.appendMessage(internalCapability.threadId, {
        role: "bot", kind: "text", text, chatPost: true,
        ...(host.store.groupByThread(internalCapability.threadId)
          ? { from: { botId: sender.id, name: sender.name, color: sender.color } } : {}),
      });
      json(res, 200, { posted: true });
      return true;
    }
    // ── computer control: proxies read the hold, bots plead for help ──
    json(res, 404, { error: "unknown internal endpoint" });
    return true;
  }
  return false;

}
  return runInternal;
}
