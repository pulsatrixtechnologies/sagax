// POST /api/internal/voice-call/chat-post (M-20261215-044): the call's tool
// writes its text into the conversation the call belongs to, as one normal
// bot message. The route writes on the capability's own thread only, and
// only while that thread is on a live call.
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";

import { PASS } from "../routes/table.ts";
import { createRunInternal } from "./run-internal.ts";

const CAPABILITY = { kind: "agents", botId: "b1", threadId: "t1", depth: 0, generation: 1 };

function hostWith(onCall: boolean) {
  const appended: Array<{ threadId: string; message: Record<string, unknown> }> = [];
  const host: Record<string, unknown> = {
    PORT: 0,
    harnessMcpHttpKind: () => null,
    authorizedInternalCapability: (header: string | undefined) => header === "Bearer d" ? CAPABILITY : undefined,
    store: { bot: (id: string) => ({ id, name: "Nimbus", color: "#000" }), bots: [], isConfidentialThread: () => false, groupByThread: () => undefined, appendMessage: (threadId: string, message: Record<string, unknown>) => { appended.push({ threadId, message }); return message; } },
    botmailConfined: () => false,
    EXTERNAL_RUNTIME_GENERATION: -1,
    externalRuntimeMayCall: () => true,
    DATA_INTERNAL_MCP_PATH: "/api/internal/data/mcp",
    CONFIDENTIAL_GATED_MCP_PATHS: new Set<string>(),
    internalCapabilityIsActive: () => true,
    internalAgentApiTool: () => null,
    cloudAgentInternalAction: () => null,
    readAndDraft: { refusesRoute: () => false },
    waitsBoot: { routes: async () => PASS },
    savedSteps: { journalRoutes: () => async () => PASS },
    dispatchInternalRoutes: async () => false,
    isInternalVoiceCallEnd: () => false,
    isInternalVoiceCallChatPost: () => true,
    voiceCalls: {
      active: (threadId: string) => onCall && threadId === CAPABILITY.threadId,
      requestEnd: () => null,
    },
  };
  return { host, appended };
}

async function post(host: Record<string, unknown>, body: unknown, url = "/api/internal/voice-call/chat-post") {
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { headers: { authorization: "Bearer d" }, method: "POST" });
  const reply: { status: number; body: string } = { status: 0, body: "" };
  const res = {
    headersSent: false, writableEnded: false,
    getHeader() { return undefined; }, setHeader() {}, once() { return this; }, on() { return this; },
    writeHead(status: number) { reply.status = status; this.headersSent = true; return this; },
    end(data?: string) { reply.body = data ?? ""; this.writableEnded = true; },
  };
  const target = new URL(`http://127.0.0.1${url}`);
  const error = await (createRunInternal(() => host) as (...given: unknown[]) => Promise<unknown>)(req, res, target, target.pathname, "POST", {}).then(() => undefined, (thrown: unknown) => thrown);
  if (reply.status === 0) {
    // The pipeline's own refusal of a claimed id: it carries its status and
    // is refused by the caller of createRunInternal in the app.
    const claimed = error as { status?: number; message?: string } | undefined;
    return { status: claimed?.status ?? 500, body: { error: claimed?.message } };
  }
  return { status: reply.status, body: reply.body ? JSON.parse(reply.body) : undefined };
}

const POSTED = { fromBotId: "b1", fromThreadId: "t1", text: "- one\n- two" };

describe("the call's chat-post internal route", () => {
  it("appends the text to the capability's thread as one bot message marked chatPost", async () => {
    const { host, appended } = hostWith(true);
    const answer = await post(host, POSTED);
    expect(answer.status).toBe(200);
    expect(appended).toEqual([
      { threadId: "t1", message: { role: "bot", kind: "text", text: "- one\n- two", chatPost: true } },
    ]);
  });

  it("refuses with 409 when this thread is not on a live call, writing nothing", async () => {
    const { host, appended } = hostWith(false);
    const answer = await post(host, POSTED);
    expect(answer.status).toBe(409);
    expect((answer.body as { error?: string })?.error).toContain("no live call");
    expect(appended).toEqual([]);
  });

  it("refuses a claimed thread that is not the capability's, writing nothing", async () => {
    const { host, appended } = hostWith(true);
    const answer = await post(host, { ...POSTED, fromThreadId: "t-elsewhere" });
    expect(answer.status).toBe(403);
    expect(appended).toEqual([]);
  });
});