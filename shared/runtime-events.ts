/** Canonical runtime-event shapes, as they ride the live wire and the
 * inspector log. Single home in shared/ so the server contracts, the client
 * store, and the inspector panel cannot drift; server/contracts.ts and
 * server/threads/thread-events.ts re-export these under their historical names. */
import type { AskQuestion } from "./ask-question.ts";
import type { WritingPhase } from "./writing-phases.ts";

export type DriverKind = string;
export type InstanceId = string;
export type ThreadId = string;
export type TurnId = string;

export interface ModelVariantOption {
  id: string;
  label: string;
}

export interface ModelVariantState {
  options: ModelVariantOption[];
  currentValue?: string;
}

// Subset of upstream's 49-member ProviderRuntimeEvent union — the ~12 types
// the recipe says to start with, sharing one base. `raw` carries the
// native protocol message when a consumer needs to see behind the
// normalization.
export interface RuntimeEventBase {
  eventId: string;
  provider: DriverKind;
  providerInstanceId?: InstanceId;
  threadId: ThreadId;
  createdAt: string;
  turnId?: TurnId;
  itemId?: string;
  requestId?: string;
  raw?: { source: string; payload: unknown };
  /** Text the provider's own client produced instead of the model (an API
   * error it reports as a reply). Rendered like any other item, but not a
   * sign that the model received or acted on the prompt. */
  synthetic?: boolean;
}

export type RuntimeEvent = RuntimeEventBase &
  (
    | {
        type: "session.started"; sessionId: string | null; model?: string | null;
        /** the provider refused the turn's resumeCursor and this new session
         * was started from the turn's recoveryText */
        rebuilt?: boolean;
      }
    | { type: "session.model-variants"; model: string; variants: ModelVariantState }
    /** The engine runs this turn on `actual`, not the model that was picked
     * (`requested`): the person's own session does not offer the pick. Sent on
     * every turn it happens, and kept out of the thread; the model menu shows it. */
    | {
        type: "session.model-fallback"; requested: string; actual: string;
        /** #1154: the engine `actual` runs on, when it is not the pick's
         * (`providerInstanceId`): the person cannot pay for the pick's engine. */
        actualInstanceId?: InstanceId;
        /** #1154: the person the turn ran for, when the server chose the
         * model before the turn (a group: each person's own fallback). */
        principalId?: string;
      }
    | { type: "session.exited"; reason?: string }
    /** A model call took in input steered into the running turn (the
     * `steerId` the harness gave Adapter.steer). */
    | { type: "steer.received"; steerId: string }
    | { type: "turn.started" }
    /** The phases a bot declared for the piece of writing it is producing
     * (shared/writing-phases.ts); live only, never stored. */
    | { type: "writing.phases"; phases: WritingPhase[] }
    | {
        type: "turn.retrying";
        /** 1-based: the retry about to be launched (1 = first relaunch). */
        attempt: number;
        delayMs: number;
        /** Why this failure was judged retry-worthy (classifyError's reason). */
        reason: string;
      }
    | {
        type: "turn.completed";
        ok: boolean;
        stopReason?: string | null;
        /** The turn ended before its prompt went to the engine, so the session
         * holds nothing of it (#11653). Only a driver that can tell says so. */
        promptUnsent?: true;
        cost?: number | null;
        denials?: string[];
        /** With `stopReason: "tool_error"`: every call that failed was refused by the turn's own gate (the person's
         * no on a card, or a rule's) and the reply was sent beside it, so none of them ran. A routine run that ends
         * so completes with the refused step as its problem; the reply stands. */
        refusedAfterReply?: boolean;
        /** The local driver already re-asked for the announced action. */
        actionNudged?: true;
        /** A provider can reject a call before there is a tool row, or
         * report a length stop alongside otherwise successful text. */
        answerFailure?: "rejected" | "cut";
        /** THIS turn's token total, as the provider reports it at the end.
         * The one figure the harness accumulates — thread.token-usage.updated
         * is a live indicator whose meaning differs per driver (a per-call
         * delta, a thread total, a per-step figure) and must never be summed. */
        usage?: { input: number; output: number; cachedInput?: number };
        /** THIS turn's usage split by model, when the provider reports one
         * (Claude mixes models inside a turn: the main one plus sub-agents). */
        models?: TurnModelUsage[];
      }
    | {
        /** A resumable terminal: the turn exhausted its model/tool budget,
         * and a structured handoff was persisted. The harness may start a
         * `Continue:` thread automatically; an assigned turn's requester gets
         * the handoff with the stop instead (server/turns/turn-continuation.ts). */
        type: "cap.exhausted";
        /** Absolute path to the persisted handoff for the dead turn. */
        handoffPath: string;
        /** What stopped the turn without a final answer. */
        reason: "cap";
      }
    | {
        type: "turn.wait_started";
        /** The computer resource this turn queued behind (e.g. "computer:box:bx_…"). */
        resource: string;
        /** Where this turn sat in the resource's arrival-ordered waitlist when
         * the wait began (#1652). */
        position?: number;
        /** Who held the computer when the wait began, if the holder was known. */
        holder?: { name: string; task?: string };
      }
    | {
        type: "turn.wait_ended";
        resource: string;
        holder?: { name: string; task?: string };
        /** How long the turn actually waited. */
        waitedMs: number;
        /** acquired: the claim landed; stopped: the turn was stopped or
         * cancelled while waiting; parked: the wait ceiling settled the turn
         * for resume (#1651); gave_up: the pre-parking ceiling, kept so
         * recorded logs still replay. */
        outcome: "acquired" | "gave_up" | "parked" | "stopped";
      }
    | {
        type: "item.started";
        itemType: "tool" | "reasoning";
        title?: string;
        /** The shell command the call runs, on one redacted line of at most
         * 200 characters, for the chip and the Verify card. Absent for calls
         * that run no command (a Read, a fetch). */
        summary?: string;
        /** Bounded, redacted display preview; never raw tool arguments. */
        input?: string;
        /** Files this call writes (Write/Edit, a Codex file change, an ACP
         * edit), as the tool named them. Recorded on the activity message so
         * the conversation's Files tab can list them once the call succeeds. */
        files?: string[];
        /** #4527: the MCP tool this call runs, `<server>/<tool>`, written by
         * an engine whose title leaves the server out (Codex, the chat
         * engines), so its use is counted under the same id as on every
         * other engine (shared/searched-tool-call.ts stepToolId). */
        tool?: string;
        /** A call a sub-agent made: the item id of the call that started
         * that sub-agent (Claude's Agent tool), so its steps nest under it. */
        parentItemId?: string;
      }
    | { type: "item.updated"; itemType: "tool" | "reasoning"; tokens?: number | null; input?: string }
    | {
        type: "item.completed";
        itemType: "tool";
        ok: boolean;
        output?: string;
        /** The call's argument preview, when the engine sent its arguments after
         * the start (grok's use_tool, #3126): same shape as item.started's input. */
        input?: string;
        /** A short digest of those arguments, unredacted, for the loop guards: two calls
         * whose previews redact to the same text still count as distinct (#3126). */
        inputDigest?: string;
        /** A ConnectWise call's whole result (server/tools/tool-summary.ts
         * cwToolResult), read once for its widget. Never broadcast, never
         * written to the event log. */
        resultText?: string;
      }
    | { type: "item.completed"; itemType: "assistant_text"; text: string }
    /** Provider-generated raster bytes. This event is folded into the
     * private attachment store and is never forwarded to renderer SSE: a
     * multi-megabyte base64 result belongs in one durable message URL, not
     * duplicated through every connected window. `fromTool` marks a picture a
     * tool returned to the model as reading material (an image block in a tool
     * result): it is not attached to the reply (#4205). A picture the model
     * produced has no mark; one the bot chooses to show goes through
     * attach_file, make_image or send_meme, which attach it themselves. */
    | { type: "item.completed"; itemType: "assistant_image"; data: string; alt?: string; fromTool?: true }
    | { type: "content.delta"; streamKind: "assistant_text" | "reasoning_text"; delta: string }
    | {
        type: "request.opened";
        requestType: "permission" | "question";
        tool: string;
        summary: string;
        /** The MCP tool a permission ask is for, as the engine itself named
         * it, qualified with its server (`agents__list_bots`), when `tool`
         * does not already say so (an ACP agent reports a kind such as
         * "other", Codex the bare tool name). Never taken from the model's
         * arguments. The organization admin gate reads it
         * (server/people/member-tool-scope.ts). */
        mcpTool?: string;
        /** The itemId of the call row this permission ask holds (same scope: one turn), carried onto its card (heldItemId). */
        heldItemId?: string;
        /** Complete native shell input and its effective working directory.
         * Used for exact-command grants; never reconstructed from a display
         * summary, tool title, or argv. Absent when either value is unknown. */
        command?: { command: string; cwd: string };
        /** 2026-10-21 (parité R10, ligne 80): the app of this Mac a screen
         * action acts on, as the SERVER read it (server/computer/computer-app.ts),
         * set only by the bus's publish gate; the bus drops any value an
         * adapter put there. */
        screenApp?: { label: string; bundleId: string; team: string };
        /** Absolute paths a file tool's permission request touches (Claude's
         * Read, Write, Edit, ...: file_path, notebook_path, or path, which
         * defaults to the working folder), resolved against the turn's
         * working folder. Absent when the tool names no file. */
        paths?: string[];
        /** Absolute paths a read tool's ask reads (Claude Read/Grep/Glob/LS/
         * NotebookRead, or an ACP read call). A request that reads only the
         * bot's own files is answered without the person
         * (server/own-file-reads.ts). Like `command`, never broadcast. */
        reads?: string[];
        /** A read the engine runs with no ask at its own Ask level (its read
         * tools in its launch folder, a shell line that only reads there),
         * asked only because a phone call's turn asks for every built-in
         * (server/own-file-reads.ts launchFolderRead). Set by the Claude
         * driver on such a turn only. */
        launchFolderRead?: true;
        choices?: string[];
        /** A provider's structured ask (Claude's AskUserQuestion): the whole
         * set of questions, each with its own options, so the card can offer
         * them instead of an Allow/Deny a person cannot answer. */
        questions?: AskQuestion[];
        /** Where the ask came from: a harness tool call ("tool" — the
         * default, and what every event before this field implied), or a
         * block parsed out of model-authored final output ("output", only in
         * event logs the removed Computer engine wrote). Cards and logs can
         * badge the latter as agent-composed; untrusted-input rules apply
         * either way. */
        origin?: "tool" | "output";
        /** 2026-11-03: raised by Sagax itself for the bot's ask_choice where
         * the person is not watching (a routine run's task, an AI client's
         * hidden conversation). No engine holds this request: the answer
         * reaches the bot as the person's next message (the late answer), so
         * no level answers it here and nothing is sent to an adapter. */
        harnessAsk?: true;
        /** #4238: a harness ask raised quiet (a server card that must not
         * ring): the card shows and waits, nothing rings. */
        quietAsk?: true;
        /** #4490: the title a harness form or checklist was given (what is
         * asked and by which routine); absent, the card's usual title. */
        askTitle?: string;
        /** #2048: publish-target choice payload carried onto the question card. */
        pageTargetChoice?: import("./page-targets.ts").PageTargetChoiceCardData;
        approvalScope?: "local-computer";
        /** A form a connected server asks the person to fill in (MCP
         * elicitation). Only the person answers it: no mode (not even Full)
         * picks an option for them, and no note of Sagax's goes back in place
         * of their answer. It always shows as a card. */
        personOnly?: true;
        /** Provider asks to widen its configured sandbox. Only explicit Full
         * access may answer this automatically; Auto/remembered grants may not. */
        requiresExplicitApproval?: boolean;
        /** Every argument of the call, as a digest the driver takes of them whole (server/approvals/unproven-rule.ts
         * argumentsDigest): `input` is what a card may show of them, masked and cut. */
        inputDigest?: string;
        /** Raised by Sagax's own MCP approval gate (grok-approval-gate). Only a
         * person's explicit allow runs the call, so no mode (not even Full)
         * may answer it for them: it always shows as a card. */
        sagaxGate?: boolean;
        /** Whether the provider's own automatic reviewer was running when it
         * raised this request. Only providers that can tell set it: Claude
         * reports the effective permission mode in its init frame, and starts
         * in Manual without a word when Auto is unavailable for the model.
         * "inactive" means this ask is not a reviewer's verdict, so the app's
         * own safe-Auto rules may answer it; unset means nobody knows. */
        nativeReview?: "active" | "inactive";
        /** The provider can keep an allow for the rest of its session
         * ("Always allow this session"): Claude through its own suggested
         * permission rules, ACP agents through `allow_always` or the
         * driver's per-session memory. Unset when answers are one-shot. */
        allowSession?: boolean;
        /** A permission ask's full arguments as redacted JSON, for the
         * card's collapsed technical details (summary stays one line). */
        input?: string;
        /** An engine's own connector call (Grok's use_tool to a server Sagax
         * did not mount, server/drivers/acp/connector-ask.ts). */
        engineConnector?: boolean;
        /** That connector is one of the cloud connectors of the account the
         * turn runs on (Grok's managed gateway, the person's own grok.com
         * Outlook, Teams, calendar...): a read of it passes with no card at
         * any level (2026-10-30). */
        accountConnector?: boolean;
        /** The driver read this ask as outward-facing (a send, an engine
         * connector call that is not plainly a read): the outbound guard
         * holds it and no session-wide allow is offered (review of #943). */
        outbound?: boolean;
        /** #3346: a request the server holds itself, outside any engine
         * (server/harness/held-requests.ts), for a connector call it runs
         * with the turn's own principal. It is that person's own connector,
         * so the person answers its card, never an admin. Server only:
         * EventBus.attach drops it from adapter events. */
        connectorHub?: true;
      }
    | {
        type: "request.resolved";
        behavior: "allow" | "deny" | "answer";
        /** who decided: a person, auto mode, the ask's own timeout, the
         * harness (turn ended / settings changed), or nobody — the answerer
         * was already gone and the action never ran */
        source: "user" | "auto" | "timeout" | "system" | "unavailable" | "peer";
        approvalScope?: "local-computer";
      }
    | {
        type: "thread.token-usage.updated"; input: number; output: number; cachedInput?: number;
        /** What the model's window held on the most recent model call — the
         * whole prompt, cache reads included — and the window's size when the
         * driver knows it. The figure that predicts the next message's cost. */
        contextTokens?: number; contextWindow?: number;
      }
    // `setup: true` marks a failure the user fixes by installing or
    // configuring something, not by retrying — the UI offers setup instead.
    // `terminal: true` records failure of the complete turn, rather than a
    // transient error or a legacy provider's diagnostic during cancellation.
    // `claudeUpdate: true` narrows a setup failure to "this Claude Code is
    // too old for the model": the UI offers to run `claude update` for them.
    | { type: "runtime.error"; message: string; setup?: boolean; terminal?: boolean; claudeUpdate?: boolean;
      /** The engine went silent and the turn was stopped as stuck. */
      stalled?: boolean;
      /** A usage limit refused the turn: epoch ms when it resets, when the
       * engine said (server/usage/limit-failover-host.ts). */
      limitResetsAt?: number;
      /** The refusal binds this model only (its extra-usage credits, or its
       * own weekly window): the engine stays free for its other models. */
      limitScope?: "model";
      /** The refusal binds the whole engine (every model of it). */
      limit?: "engine" }
    /** #5014: the provider's limit headers for this account after a
     * response, as Claude Code reports them (`rate_limit_event`): the window,
     * its utilization (a share, 0-1), its reset (epoch seconds) and whether
     * it refuses. The account meter (server/usage/account-meter.ts) reads it;
     * nothing is shown. */
    | {
        type: "account.rate-limit";
        info: { status?: string; rateLimitType?: string; resetsAt?: number; utilization?: number };
      }
    /** Something the person should know that did not fail the turn — for
     * example, a saved model the engine no longer offers was replaced. */
    | {
        type: "runtime.notice";
        message: string;
        /** #4527: the engine went on in a fresh session within the turn
         * (server/context/context-renewal.ts): the conversation's next turn
         * starts a new session of the bot's tool keep. */
        contextRenewed?: true;
      }
  );

export type RuntimeEventListener = (event: RuntimeEvent) => void;

/** One model's share of a turn. `inputTokens` counts fresh input only; cache
 * reads and cache writes are their own fields. `costUsd` is the engine's own
 * figure for that model, null when it reported none. */
export interface TurnModelUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
  costUsd: number | null;
}
