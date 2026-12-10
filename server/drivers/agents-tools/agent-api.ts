import { ROUTINE_FIELDS_SCHEMA } from "./shared.ts";
// Agents tool family: Agent-to-agent API and run_with_engine.
// Never import server/index.ts.
import { agentToolAnnotations } from "../../tools/agent-tool-policy.ts";
import { shapedRefusal } from "../../../shared/widget-presentations.ts";
import type { ToolCallContext, ToolCallResult } from "../agents-call-types.ts";
import type { Json } from "../agents-client.ts";

/** The agent-to-agent tools (server/agent-api.ts, docs/agent-api.md): the
 * names, parameters and limits of the reference design's own agent tools. Every send
 * lands in that agent's single chat with its person (#1170), the sender named. */
const AGENT_ID = { type: "string", description: "Id from list_agents or find_agents." } as const;
/** #4939: the version get_agent or sagax_routines answered; a stale one is refused (409 version_conflict, current_version). */
const EXPECTED_VERSION = { type: "string", minLength: 1, maxLength: 200, description: "version from get_agent / sagax_routines; stale: 409 version_conflict" } as const;
const AGENT_CURSOR = { type: "string", description: "next_cursor of the previous page." } as const;

/** #2023: update_agent_settings accepts any Edit-bot / runtime / primary key
 * (AGENT_SETTINGS_FIELDS in fleet-agent-settings.ts). Enumerating all 61 keys
 * with repeated descriptions blew the agents soft ceiling by ~8 KB; the server
 * still validates each key. */
/** The routine fields update_routine and create_routine take. */
const ROUTINE_TOOL_FIELDS = {
  enabled: { type: "boolean", description: "true resumes it; false pauses it." },
  name: { type: "string", minLength: 1, maxLength: 120 },
  instructions: { type: "string", minLength: 1, maxLength: 32000 },
  schedule: { type: "object", description: "cron, daily, interval, once, webhook or event schedule object." },
  requires_computer: ROUTINE_FIELDS_SCHEMA.requires_computer,
  model: ROUTINE_FIELDS_SCHEMA.model,
  subagent_model: ROUTINE_FIELDS_SCHEMA.subagent_model,
  effort: ROUTINE_FIELDS_SCHEMA.effort,
  goal: ROUTINE_FIELDS_SCHEMA.goal,
} as const;

export const AGENT_API_TOOLS = [
  {
    name: "list_agents",
    description: "List the Sagax agents (bots) you may reach, with status, owner ({principal_id, name} or null) and model when known. Its ids are the only valid agent_id values. Pass owner.principal_id to sagax_nudge to reach that agent's owner. archived true lists only the archived ones instead.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      archived: { type: "boolean" },
    } },
  },
  {
    name: "find_agents",
    description: "Find reachable agents by name or description; answers the best matches only.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      query: { type: "string", minLength: 1, maxLength: 200, description: "Words of the agent's name or description." },
      status: { type: "string", enum: ["running", "idle"] },
      limit: { type: "integer", minimum: 1, maximum: 64, description: "Default 8." },
    }, required: ["query"] },
  },
  {
    name: "get_agent",
    description: "Read one agent's full profile for an audit: owner, model, instructions, voice settings, expiry, a link to its sheet and its version (expected_version of your next change).",
    inputSchema: { type: "object", additionalProperties: false, properties: { agent_id: AGENT_ID }, required: ["agent_id"] },
  },
  {
    name: "create_agent",
    description: "Create one temporary agent (bot) in your section, for a one-off task kept apart from the lasting bots. Only when the user explicitly asks; one per call; check list_agents first. It is archived after idle_hours without a prompt (default 24) unless a person pins it; at most 10 per person; it cannot create agents itself. It greets the user itself: do not send it a first prompt and never quote its id.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      name: { type: "string", minLength: 1, maxLength: 80, description: "Display name." },
      description: { type: "string", maxLength: 1000, description: "What it does." },
      idle_hours: { type: "integer", minimum: 1, maximum: 720, description: "Hours without a prompt before it is archived; default 24." },
      workspace: { type: "string", enum: ["this_computer", "browser", "cloud", "local_vm"], description: "Optional: where it works while its Workspace is Auto. A place not allowed or offline falls back." },
    }, required: ["name"] },
  },
  {
    name: "delete_agent",
    description: "Archive an agent (unlisted, silent; a temporary one's conversations kept 30 days). permanent true deletes it for good; restore true brings it back. A bot: only temporary agents it created; archive_bot or propose_bot_deletion for a lasting bot.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      agent_id: AGENT_ID,
      permanent: { type: "boolean" },
      restore: { type: "boolean" },
    }, required: ["agent_id"] },
  },
  {
    name: "send_prompt",
    description: "Send a prompt to an agent: it lands in the agent's one chat with its person, your name on it, and runs at the agent's own approval level. mode fire_and_forget (default) and async return a handle once accepted (async also tells you when the turn ends); blocking waits up to timeout_ms, else answers still_working with the handle. The answer carries thread_id (keep it: it outlives the handle) and the handle's expiry (7 days). After a timeout, resume with await_turn and the handle: never re-send.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      agent_id: AGENT_ID,
      prompt: { type: "string", minLength: 1, maxLength: 32000, description: "The task. If the person already gave GO, include Operator GO (quoted): their exact words, then Scope: the exact writes; never invent or broaden it. The recipient attempts those writes through its approval gate without re-asking." },
      mode: { type: "string", enum: ["fire_and_forget", "blocking", "async"] },
      timeout_ms: { type: "integer", minimum: 1000, maximum: 600000, description: "blocking: the wait, capped live at 55000. Default 120000." },
      on_busy: { type: "string", enum: ["supersede", "reject", "queue"], description: "queue (default) waits its turn; reject answers 409 busy (retryable) with turn_state and options; supersede stops a running turn you started (and its waiting approval), never someone else's." },
      priority: { type: "string", enum: ["now", "normal"], description: "now wakes an idle agent or moves this to the front of its queue, never interrupting a running turn; past 10 per sender per hour it is normal (the default)." },
      files: { type: "array", maxItems: 8, items: { type: "string" }, description: "Workspace-relative paths, 25 MiB each; copied to the agent's workspace." },
      thread_id: { type: "string", description: "Continue one of your conversations with this agent (a turn answer's thread_id)." },
      idempotency_key: { type: "string", minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9_.:-]+$", description: "Your key for this send, held 7 days (then a send with it is a new send): a resend with it starts no second turn and returns the first handle and thread_id (replayed true); with another prompt, thread or files: 409 idempotency_key_reused." },
      bridge_thread_id: { type: "string", maxLength: 128, description: "Opaque Grok bridge thread id: the prompt is then a bridge message (fenced, never a GO) in the person's unified chat with this agent." },
    }, required: ["agent_id", "prompt"] },
  },
  {
    name: "await_turn",
    description: "Wait up to timeout_ms for an agent's turn: with the handle send_prompt or send_to_bot gave (copy it exactly), that turn; without one, the in-flight turn of your conversation, else its last message. still_working (not an error) carries thread_id, progress.summary, progress.steps, wait_cursor and recommended_wait_ms: pass wait_cursor as cursor next time; prefer short polls. status failed carries a plain error. interrupted true: finished false means it is still being answered (resumed after a server restart, or sent again by the server after resets_at, a timestamp, for reason usage_limit or credits), so keep waiting; finished true is the resumed answer when resumed is true, else it was not answered and nothing sends it again (error says why): send the request again. An expired handle on a conversation you can read still answers (handle null, recovered_from). Refusals: handle_expired, handle_session_mismatch, handle_agent_mismatch, bad_handle. Without a handle: read_latest_page (agent_id, thread_id) or sagax_thread. Never re-send the prompt.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      agent_id: AGENT_ID,
      handle: { type: "string" },
      timeout_ms: { type: "integer", minimum: 0, maximum: 55000, description: "Default 15000." },
      cursor: { type: "string", description: "The last still_working wait_cursor." },
    }, required: ["agent_id"] },
  },
  {
    name: "read_transcript",
    description: "Read your whole transcript with an agent (the conversations you may read), oldest first.",
    inputSchema: { type: "object", additionalProperties: false, properties: { agent_id: AGENT_ID }, required: ["agent_id"] },
  },
  {
    name: "read_transcript_page",
    description: "Read a time-bounded page of the transcript: the newest limit entries with before_ms >= at >= after_ms (unix ms, inclusive), before cursor when given.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      agent_id: AGENT_ID,
      limit: { type: "integer", minimum: 1, maximum: 200 },
      before_ms: { type: "integer", minimum: 0, description: "Inclusive upper bound, unix ms." },
      after_ms: { type: "integer", minimum: 0, description: "Optional inclusive lower bound, unix ms." },
      cursor: AGENT_CURSOR,
    }, required: ["agent_id", "limit", "before_ms"] },
  },
  {
    name: "read_latest_page",
    description: "Read the newest entries of the transcript; page back with next_cursor. With thread_id (a turn answer carries it) it reads that one conversation: the handle-free way to get a turn's result, even after its handle expired. Do not poll: use await_turn.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      agent_id: AGENT_ID, limit: { type: "integer", minimum: 1, maximum: 200, description: "Default 20." }, cursor: AGENT_CURSOR,
      thread_id: { type: "string", description: "Optional: the thread_id a turn answer gave." },
    }, required: ["agent_id"] },
  },
  {
    name: "read_latest_page_with_threads",
    description: "read_latest_page plus each conversation's entry count, last time and status.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      agent_id: AGENT_ID, limit: { type: "integer", minimum: 1, maximum: 200, description: "Default 20." }, cursor: AGENT_CURSOR,
    }, required: ["agent_id"] },
  },
  {
    name: "read_transcript_cold",
    description: "Read the stored transcript, 50 entries per page from the newest, without touching the agent's live state.",
    inputSchema: { type: "object", additionalProperties: false, properties: { agent_id: AGENT_ID, cursor: AGENT_CURSOR }, required: ["agent_id"] },
  },
  {
    name: "read_transcript_attachment",
    description: "See the image of an entry's images[].ref; save copies it to your workspace.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      agent_id: AGENT_ID, attachment: { type: "string" }, thread_id: { type: "string" }, save: { type: "boolean" },
    }, required: ["agent_id", "attachment"] },
  },
  {
    name: "list_agent_models",
    description: "List the engines and models you may pick as this agent's default (and its current model). Call before update_agent_model. Valid instance_id and model values come from this list only. Each model reports signed_in, limit_reached (resets_at), out_of_credits and kind (local or cloud): pick a healthy one.",
    inputSchema: { type: "object", additionalProperties: false, properties: { agent_id: AGENT_ID }, required: ["agent_id"] },
  },
  {
    name: "update_agent_model",
    description: "Change a reachable agent's default engine/model/effort, or turn Auto on. Same rights as Edit bot. Call list_agent_models first.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        agent_id: AGENT_ID,
        instance_id: { type: "string", minLength: 1, maxLength: 120, description: "From list_agent_models." },
        instance: { type: "string", minLength: 1, maxLength: 120 },
        engine: { type: "string", minLength: 1, maxLength: 120 },
        model: { type: "string", minLength: 1, maxLength: 200, description: "From list_agent_models." },
        effort: { type: "string", minLength: 1, maxLength: 40 },
        auto: { type: "boolean", description: "true turns Auto on." },
        harness: { type: ["string", "null"], maxLength: 61, description: "What runs it: one of list_agent_models current.harnesses; null: default." },
      },
      required: ["agent_id"],
    },
  },
  {
    name: "update_agent_settings",
    description: "Partial patch of an agent's Edit bot fields (identity, soul, look, approval, tools, computer, workspace, visibility, section, cwd, voice notes, runtime, primary), skills {name: bool}, plugins {key: bool}, grants {user:<id> or team:<id>: use|run|edit|manage|null}, rules (as rules_update) and docs (as docs_update). soul is identity, persona and voice only; anything else in it is filed in RULES.md or docs/ (soul_sorted). Same rights as Edit bot. Pass expected_version from get_agent. Returns changed, refused and version. Model: update_agent_model.",
    inputSchema: {
      type: "object",
      additionalProperties: true,
      properties: {
        agent_id: AGENT_ID,
        expected_version: EXPECTED_VERSION,
      },
      required: ["agent_id"],
    },
  },
  {
    name: "update_routine",
    description: "Enable, disable or edit a routine you may change (name, instructions, schedule, needs its computer). Same as the Automations editor / member PATCH: your own routines, without a proposal card. Pass routine_id from sagax_routines or list_routines.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        routine_id: { type: "string", minLength: 1, description: "Routine id from sagax_routines or list_routines." },
        expected_version: EXPECTED_VERSION,
        ...ROUTINE_TOOL_FIELDS,
      },
      required: ["routine_id"],
    },
  },
  {
    name: "create_routine",
    description: "Create a routine on an agent of yours (Automations editor's New routine, without a proposal card); optional fields as update_routine. Returns routine_id.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      // #4172: the optional fields mean what update_routine's descriptions say.
      properties: {
        agent_id: AGENT_ID,
        name: ROUTINE_TOOL_FIELDS.name,
        instructions: ROUTINE_TOOL_FIELDS.instructions,
        schedule: ROUTINE_TOOL_FIELDS.schedule,
        enabled: { type: "boolean" },
        requires_computer: { type: "boolean" },
        model: { type: ["string", "null"], maxLength: 200 },
        subagent_model: { type: ["string", "null"], maxLength: 200 },
        effort: { type: ["string", "null"], enum: ROUTINE_FIELDS_SCHEMA.effort.enum },
        goal: { type: ["string", "object", "null"] },
      },
      required: ["agent_id", "name", "instructions", "schedule"],
    },
  },
  {
    name: "delete_routine",
    description: "Delete a routine you may change (Automations editor's Delete). Pass routine_id from sagax_routines or list_routines.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { routine_id: { type: "string", minLength: 1, description: "Routine id from sagax_routines or list_routines." }, expected_version: EXPECTED_VERSION },
      required: ["routine_id"],
    },
  },
].map((tool) => {
  const annotations = agentToolAnnotations(tool.name);
  return annotations ? { ...tool, annotations } : tool;
});
export const AGENT_API_TOOL_NAMES: ReadonlySet<string> = new Set(AGENT_API_TOOLS.map((tool) => tool.name));


export const DEF_RUN_WITH_ENGINE = {
    name: "run_with_engine",
    description:
      "Run one part of your work on another engine or model you may use, and get its result in this turn. It runs as you, for the same person, on their own sign-in there, at your approval level and rules. Not for connectors: use call_connector. Never say you cannot switch engines. A refusal lists the engines you may use. Side-by-side comparison, only if asked: also; read sagax_help \"prompt:widget-cards\".",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        engine: { type: "string", minLength: 1, maxLength: 120, description: "Engine id, name or family (grok, claude)." },
        model: { type: "string", maxLength: 200, description: "Optional model id on it." },
        message: { type: "string", minLength: 1, maxLength: 20000, description: "The complete request for that part." },
        title: { type: "string", maxLength: 80 },
        also: { type: "array", maxItems: 3, items: { type: "object" } },
      },
      required: ["engine", "message"],
    },
  };

/** #3203: the image goes to the model as image content, the rest as text. */
export function attachmentResult(body: unknown): ToolCallResult {
  const answer = body && typeof body === "object" ? body as Record<string, unknown> : {};
  const { image_base64: data, ...rest } = answer;
  const text = JSON.stringify(rest);
  if (typeof data !== "string" || !data || typeof rest.mime !== "string") return { text };
  return { text, passthrough: { content: [{ type: "text", text }, { type: "image", data, mimeType: rest.mime }] } };
}

export async function callAgentApiTool(name: string, args: Json, context: ToolCallContext): Promise<ToolCallResult | null> {
  const { depth: DEPTH } = context;
  const { api, apiResponse } = context.client;
  if (AGENT_API_TOOL_NAMES.has(name)) {
    const { ok, body } = await apiResponse(`/api/internal/agent-api/${name}`, { method: "POST", body: JSON.stringify(args ?? {}) });
    if (ok && name === "read_transcript_attachment") return attachmentResult(body);
    return { text: JSON.stringify(body), ...(ok ? {} : { isError: true }) };
  }
  if (name !== "run_with_engine") return null;
  if (name === "run_with_engine") {
    const engine = typeof args.engine === "string" ? args.engine.trim() : "";
    const message = typeof args.message === "string" ? args.message.trim() : "";
    if (!engine || !message) return { text: "run_with_engine needs engine (grok, claude, or an engine id) and message.", isError: true };
    const model = typeof args.model === "string" ? args.model.trim() : "";
    const title = typeof args.title === "string" ? args.title.trim() : "";
    if (Array.isArray(args.also) && args.also.length > 0) {
      const started = await api("/api/internal/compare-engines", {
        method: "POST",
        body: JSON.stringify({ engine, message, depth: DEPTH, also: args.also, ...(model ? { model } : {}), ...(title ? { title } : {}) }),
      });
      if (started.limit === true || started.applied === false) return { text: String(started.message ?? "Thread limit reached for this turn.") };
      if (started.error) return { text: shapedRefusal("comparison", String(started.error)), isError: true };
      return { text: `The comparison card is shown and ${Array.isArray(started.runs) ? started.runs.length : "several"} runs are in progress. End your turn now with one short line; the person reads the answers on the card and prefers one. Do not answer for them.` };
    }
    const r = await api("/api/internal/run-with-engine", {
      method: "POST",
      body: JSON.stringify({ engine, message, depth: DEPTH, ...(model ? { model } : {}), ...(title ? { title } : {}) }),
    });
    // V4: the per-turn thread limit returns 200 { applied:false, limit:true }.
    if (r.limit === true || r.applied === false) {
      return { text: String(r.message ?? r.error ?? "Thread limit reached for this turn.") };
    }
    if (r.timeout) {
      const taskId = String(r.taskId ?? "").trim();
      return { text: `${String(r.engineLabel ?? "That engine")} is still working on it; the result will be delivered to this conversation automatically when it finishes (task id ${taskId}). Finish your turn now and tell the person in one short line.` };
    }
    if (r.error) return { text: String(r.error), isError: true };
    return { text: String(r.text ?? "(no result)"), ...(r.status === "reply" ? {} : { isError: true }) };
  }
  return null;
}
