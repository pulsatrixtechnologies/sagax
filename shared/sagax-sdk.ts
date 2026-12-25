// The Sagax SDK: what an outside application uses to act for a person within
// what they authorized (docs/application-sdk.md, #9826). It needs only fetch.

/** One of the person's agents, as far as an application needs it. */
export interface SagaxAgent { id: string; name: string; description?: string; status?: "running" | "idle"; [field: string]: unknown }

/** A refusal: `code` says why (`unknown_agent`, `application_scope`, `session_revoked`...). */
export class SagaxError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "SagaxError";
    this.status = status;
    this.code = code;
  }
}

export interface SagaxClientOptions {
  /** The Sagax server, e.g. `https://sagax.example.com`. */
  url: string;
  /** The credential returned once, when the person authorized the application. */
  token: string;
  fetch?: typeof fetch;
}

type Answer = Record<string, unknown>;

export function createSagaxClient(options: SagaxClientOptions) {
  const send = options.fetch ?? fetch;
  const call = async (tool: string, args: Answer, signal?: AbortSignal): Promise<Answer> => {
    const response = await send(new URL(`/api/app/agents/${tool}`, options.url), {
      method: "POST",
      headers: { authorization: `Bearer ${options.token}`, "content-type": "application/json" },
      body: JSON.stringify(args),
      // the credential never follows a redirect to another address
      redirect: "error",
      ...(signal ? { signal } : {}),
    });
    const body = await response.json().catch(() => ({})) as Answer;
    if (!response.ok) throw new SagaxError(response.status, String(body.code ?? "error"), String(body.message ?? body.error ?? `HTTP ${response.status}`));
    return body;
  };
  return {
    /** The agents of the space the person chose. */
    listAgents: async (signal?: AbortSignal) => (await call("list_agents", {}, signal)).agents as SagaxAgent[],
    getAgent: (agentId: string, signal?: AbortSignal) => call("get_agent", { agent_id: agentId }, signal),
    /** Send a prompt; the answer carries the `handle` awaitTurn takes. */
    sendPrompt: (agentId: string, prompt: string, more: Answer = {}, signal?: AbortSignal) => call("send_prompt", { ...more, agent_id: agentId, prompt }, signal),
    awaitTurn: (agentId: string, more: Answer = {}, signal?: AbortSignal) => call("await_turn", { ...more, agent_id: agentId }, signal),
    readLatest: (agentId: string, more: Answer = {}, signal?: AbortSignal) => call("read_latest_page", { ...more, agent_id: agentId }, signal),
  };
}
