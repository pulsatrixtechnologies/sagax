// The agents tools' only way to the harness: JSON over HTTP to the
// loopback-only /api/internal/* routes, carrying the capability token the
// harness minted for this turn (or the standing one of an external runtime).
// The harness authenticates and scopes every call; nothing here decides what
// a bot may do.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { AGENT_TOOL_CALL_HEADER, AGENT_TOOL_HEADER } from "../../shared/agent-tool-headers.ts";

import { APPROVAL_WAITING_CODE, APPROVAL_WAITING_STATUS } from "../../shared/approval-waiting.ts";

export type Json = Record<string, unknown>;

export interface HarnessClient {
  /** The route's JSON body. A refusal is thrown as an Error carrying the
   * route's own `error` sentence. */
  api(path: string, init?: RequestInit): Promise<Json>;
  /** Like api, but a refusal comes back as its body instead of an Error —
   * for the tools whose refusals carry more than a sentence. */
  apiResponse(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; body: Json }>;
}

/** What a confined turn asked to write or install waits for the person's yes (server/approvals/confined-writes.ts):
 * the tool answers these words, whatever it says of a write that was made. */
export class WaitsForPerson extends Error {}

export function createHarnessClient(baseUrl: string, token: string | (() => string)): HarnessClient {
  async function api(path: string, init?: RequestInit): Promise<Json> {
    const { ok, status, body } = await apiResponse(path, init);
    if (!ok) throw new Error(String(body.error ?? `HTTP ${status}`));
    return body;
  }

  // The request waits for a card in the app (shared/approval-waiting.ts): the same one is sent again until it is answered,
  // or until the turn that asked is over and its token with it.
  async function apiResponse(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; body: Json }> {
    for (;;) {
      const answer = await once(path, init);
      if (answer.status !== APPROVAL_WAITING_STATUS || answer.body.code !== APPROVAL_WAITING_CODE) return answer;
    }
  }

  async function once(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; body: Json }> {
    const res = await fetch(baseUrl + path, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(120_000),
      headers: { "content-type": "application/json", authorization: `Bearer ${typeof token === "function" ? token() : token}`, ...init?.headers },
    });
    const parsed: unknown = await res.json().catch(() => undefined);
    const valid = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed);
    if (res.ok && !valid) throw new Error(`Invalid harness response (HTTP ${res.status}). Expected a JSON object.`);
    const body = valid ? parsed as Json : {};
    if (res.status === 202 && body.code === "waits_for_person") throw new WaitsForPerson(String(body.text));
    return { ok: res.ok, status: res.status, body };
  }

  return { api, apiResponse };
}

/** The same client for one call of `tool`: each request names the tool it
 * serves and carries one id for the call, so the harness can show a phone
 * line what is about to run before the route runs. */
export function clientForTool(client: HarnessClient, tool: string, id: string = randomUUID()): HarnessClient {
  const named = (init?: RequestInit): RequestInit => ({
    ...init,
    headers: { ...Object.fromEntries(new Headers(init?.headers)), [AGENT_TOOL_HEADER]: tool, [AGENT_TOOL_CALL_HEADER]: id },
  });
  return { api: (path, init) => client.api(path, named(init)), apiResponse: (path, init) => client.apiResponse(path, named(init)) };
}

/** The client a spawned proxy was given:
 *   SAGAX_HARNESS_URL  base URL of the harness (http://127.0.0.1:8799)
 *   SAGAX_COMMS_TOKEN  the capability token for the internal endpoints
 *   SAGAX_COMMS_TOKEN_FILE  optional: where the current turn's token is */
export function harnessClientFromEnv(env: NodeJS.ProcessEnv): HarnessClient {
  return createHarnessClient(env.SAGAX_HARNESS_URL ?? "http://127.0.0.1:8799", commsToken(env));
}

/** The comms token, read fresh for each request when the process outlives
 * a turn (SAGAX_COMMS_TOKEN_FILE: a call's warm engine session, whose token
 * the harness rewrites every turn), else the one it was launched with. */
export function commsToken(env: NodeJS.ProcessEnv): () => string {
  const file = env.SAGAX_COMMS_TOKEN_FILE;
  const launched = env.SAGAX_COMMS_TOKEN ?? "";
  if (!file) return () => launched;
  return () => {
    try {
      return readFileSync(file, "utf8").trim() || launched;
    } catch {
      return launched;
    }
  };
}
