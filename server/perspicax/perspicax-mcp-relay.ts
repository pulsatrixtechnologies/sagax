// Relay of one JSON-RPC frame from a bridge to Perspicax.
// Pure move out of server/perspicax/perspicax-mcp.ts (#5799). The class keeps
// the same answers; PerspicaxMcp.relay delegates here.
import { wholeToolList } from "../mcp/whole-tool-list.ts";
import { perspicaxReplayable, roleRecoveryFrame, perspicaxReadOnlyToolsOf, perspicaxSessionLost, withNote, blockWith, successfulToolAnswer, toolError, dryRunCall, type PerspicaxRelayAnswer, type SentFrame, type ReopenedSession, type PerspicaxToolAnswer, toolNameOf, type Json, telephonyBlock, isObject, rewriteResponseId, rpcError } from "./mcp-relay-protocol.ts";
import { boardListRead, listSizeOf, holidayRead, missingPermission, routineRoleWriteStop, WRITE_STOP_NEXT } from "./mcp-role-policy.ts";
import { resolutionProposal, closeServedNames, readToolPages, resolveServedTool } from "../mcp/mcp-tool-resolve.ts";
import { unknownToolText, withCloseNames, twilioToolsOf, parseMcpBody, withFailureWords, withElicitation } from "./perspicax-mcp-helpers.ts";
import { guardToolCall } from "../mcp/mcp-permissions.ts";
import { voiceToolCall } from "../telephony-guard.ts";
import { placeArgsFromVoiceCall } from "../../shared/outbound-call.ts";
import type { PerspicaxMcpLink } from "./perspicax-mcp-link.ts";
import { PERSPICAX_READ_ONLY_TOOLS } from "../drivers/acp/grok-read-only-tools.ts";
import { journalCatalog, relayMemoryJournal } from "./memory-journal.ts";
import { executionKey, WriteOnce } from "../write-once.ts";
import { identityFailureReason, identityLapsed, identityValue } from "./perspicax-identity.ts";
import { productKeyStateOf, withToolNote } from "./product-key-state.ts";
import { parseRecordsMeta, withoutRecordLinksIn } from "../../shared/record-cards.ts";
import { describedProducts, filterNamingAnswer, flowReachOf, listedToolNames, offFamilyTools, offProductOfCall, offProductOfFamilyCall, offProductOfDescribeAnswer, productOffText, sweepArgsWithoutOff, withoutOffTools, type BotProductsView } from "./bot-products-filter.ts";
import { ME_ROLE, cwPermissionFor, roleRefusalOf, type CwPermission, type ToolRole } from "../../shared/perspicax-roles.ts";
import { IdentityGate } from "./identity-gate.ts";
import { REMOTE_SUPPORT_OPEN_UNAVAILABLE, VOICE_CALL_REDIRECTED, VOICE_CALL_UNAVAILABLE, PERSPICAX_TOKEN_MIN_LIFE_MS, PERSPICAX_ACCESS_ENDED, PERSPICAX_SESSION_RESET, PERSPICAX_WRITE_REPLAYED, perspicaxWriteOnceTool } from "./perspicax-mcp-rules.ts";
import type { Entry, PerspicaxMcpOptions, PerspicaxRoleEvent, ApiNamesEntry } from "./perspicax-mcp.ts";

const VENDOR_TOOL = /^(cw_|sentinelone_|twilio_|x360recover_|bookstack_|voice_|connectwise_)/;

function vendorWriteTool(name: string): boolean {
  return VENDOR_TOOL.test(name) || name === "flow_action";
}

export const key = (threadId: string, generation: string) => `${threadId}\u0000${generation}\u0000perspicax`;

export const initKey = (threadId: string) => threadId;

/** #4359: the most family names one bot keeps mapped to their products. */
const API_PRODUCTS_MAX = 2000;

export interface PerspicaxRelayHost {
  apiNames: Map<string, ApiNamesEntry>;
  callTool(input: { threadId: string; generation: string; botId: string; name: string; args: Json; legacyName?: string; mapping?: boolean }): Promise<PerspicaxToolAnswer>;
  clearToolCatalog(entry: Entry): void;
  currentRole(entry: Entry): string;
  emitRole(entry: Entry, kind: PerspicaxRoleEvent["kind"], tool: string, role: ToolRole, extra?: Partial<PerspicaxRoleEvent>): void;
  end(entry: Entry): void;
  ensureHeldRoles(entry: Entry): Promise<void>;
  entries: Map<string, Entry>;
  entryMounted(entry: Entry): boolean;
  gateOf(entry: Entry): IdentityGate;
  identityRpc(entry: Entry, method: string, params?: Json): Promise<unknown>;
  identityRpcSent(entry: Entry, method: string, params?: Json): Promise<unknown>;
  initParams: Map<string, Json>;
  log: (line: string) => void;
  noteListing(entry: Entry, value: Json): void;
  noteRoleMember(entry: Entry, value: Json): void;
  now: () => number;
  onRoutineRole(entry: Entry): Promise<boolean>;
  options: PerspicaxMcpOptions;
  refreshApiNames(input: { threadId: string; generation: string; botId: string }, options?: { force?: boolean }): Promise<void>;
  refusedBy(entry: Entry, slug: string): string;
  rememberInit(entry: Entry, params: Json): void;
  renew(entry: Entry): Promise<boolean>;
  reopen(link: PerspicaxMcpLink, entry: Entry): Promise<ReopenedSession | null>;
  restoreProfileChoice(link: PerspicaxMcpLink, entry: Entry): Promise<boolean>;
  roleView(entry: Entry, slug: string): { slug: string; name: string };
  send(link: PerspicaxMcpLink, entry: Entry, frame: Json, note?: { unsent?: boolean }, identityInternal?: boolean): Promise<SentFrame>;
  sendForRoutine(link: PerspicaxMcpLink, entry: Entry, frame: Json): Promise<SentFrame>;
  setIdentity(entry: Entry, slug: string | undefined): void;
  triedFor(entry: Entry, path: string): Set<string>;
  turnEntry(threadId: string, generation: string, botId: string): Entry | undefined;
  turnPrincipal(threadId: string, generation: string, botId: string): string | undefined;
  writes: WriteOnce<PerspicaxRelayAnswer>;
}

/** The frame relay. PerspicaxMcp keeps the private fields and reaches them through the host. */
export class PerspicaxRelayActions {
  private readonly host: PerspicaxRelayHost;

  constructor(host: PerspicaxRelayHost) {
    this.host = host;
  }


  /** Relay one JSON-RPC frame from a bridge to Perspicax /mcp. `judged`:
   * the call comes from callTool, whose native tool the agents proxy already
   * put through the permission check, so it is not judged (nor audited) twice. */
  async relay(input: { threadId: string; generation: string; botId: string; frame: unknown; judged?: boolean; mapping?: boolean }): Promise<PerspicaxRelayAnswer> {
    const gate = isObject(input.frame) ? input.frame.sagaxToolResolution : undefined;
    if (gate !== undefined && isObject(input.frame)) {
      const frame = { ...input.frame };
      delete frame.sagaxToolResolution;
      input = { ...input, frame };
    }
    const answer = await this.relayOnce(input);
    if (gate === false) return answer;
    const asked = toolNameOf(input.frame);
    // Sagax's own calls (judged) and its mapping reads name exact tools: never resolved
    if (!asked || input.judged || input.mapping || !isObject(input.frame) || input.frame.method !== "tools/call" || input.frame.id === undefined) return answer;
    if (answer.status !== 200 || unknownToolText(answer.body, asked) === undefined) return answer;
    return this.afterUnknownTool(input, asked, answer, gate);
  }

  /** #4837: the server does not serve `asked`. Nothing ran, so one more try is
   * safe for any tool. Read the whole catalog again (every page); an exact
   * name now served is sent once more as it is; another name it resolves to
   * (folded, namespaced, unique suffix) is judged first by every layer that
   * judged the asked one (judgeResolved: confidential, misuse and safety
   * review; then relayOnce: products off, permissions, approvals) and sent
   * once. A failed retry, like a name that fits nothing, lists the close
   * served names. A catalog that cannot be read whole decides nothing. */
  private async afterUnknownTool(input: { threadId: string; generation: string; botId: string; frame: unknown; mapping?: boolean }, asked: string, answer: PerspicaxRelayAnswer, gate: unknown): Promise<PerspicaxRelayAnswer> {
    const entry = this.host.turnEntry(input.threadId, input.generation, input.botId);
    if (!entry || !await this.host.gateOf(entry).shared(() => this.refreshCatalog(entry)) || this.host.turnEntry(input.threadId, input.generation, input.botId) !== entry) return answer;
    const served = [...(entry.servedTools ?? [])];
    const close = closeServedNames(asked, served);
    const found = resolveServedTool(asked, served);
    if (found.kind === "none") return { ...answer, body: withCloseNames(answer.body, close) };
    const frame = input.frame as Json;
    if (typeof gate === "string" && found.name !== asked) {
      return { status: 200, body: { jsonrpc: "2.0", id: frame.id, result: resolutionProposal(gate, found.name, close) } };
    }
    const renamed = found.name === asked ? input : { ...input, frame: { ...frame, params: { ...(frame.params as Json), name: found.name } } };
    if (found.name !== asked) {
      let refusal: string | null = null;
      try { refusal = await this.host.options.judgeResolved?.({ threadId: input.threadId, generation: input.generation, botId: input.botId, principalId: entry.principalId, asked, resolved: found.name, frame: renamed.frame }) ?? null; }
      catch { refusal = "Not sent: the resolved tool could not be checked."; }
      if (refusal) return { status: 200, body: { jsonrpc: "2.0", id: frame.id, result: { content: [{ type: "text", text: refusal }], isError: true } } };
    }
    const again = await this.relayOnce(renamed);
    return again.status === 200 ? { ...again, body: withCloseNames(again.body, close) } : again;
  }

  /** The whole served catalog of this connection, read page by page; false
   * (the catalog forgotten) when a page fails or a cursor repeats. */
  private async refreshCatalog(entry: Entry): Promise<boolean> {
    const bodies: unknown[] = [];
    try {
      const names = await readToolPages(async (cursor) => {
        const body = await this.host.identityRpcSent(entry, "tools/list", cursor ? { cursor } : undefined);
        const result = isObject(body) && isObject(body.result) ? body.result : null;
        if (!result || !Array.isArray(result.tools)) throw new Error("invalid tools/list answer");
        bodies.push(body);
        return { names: result.tools.filter((tool): tool is Json => isObject(tool) && typeof tool.name === "string").map(tool => String(tool.name)), nextCursor: result.nextCursor };
      });
      entry.servedTools = new Set(names);
      entry.readOnlyTools = new Set(bodies.flatMap((body) => perspicaxReadOnlyToolsOf(body)).slice(0, 2000));
      entry.twilioTools = new Set(bodies.flatMap((body) => twilioToolsOf(body)).slice(0, 500));
      entry.toolsListBody = bodies.length === 1 ? bodies[0] : undefined;
      return true;
    } catch {
      this.host.clearToolCatalog(entry);
      return false;
    }
  }

  private async relayOnce(input: { threadId: string; generation: string; botId: string; frame: unknown; judged?: boolean; mapping?: boolean }): Promise<PerspicaxRelayAnswer> {
    // #4359: a product off for this bot is never called, whatever the path
    // (`mapping`: the filter's own api_list and api_describe, never filtered)
    const frame = isObject(input.frame) ? input.frame : null;
    const products = input.mapping || (frame?.method !== "tools/list" && frame?.method !== "tools/call") ? null : await this.botProductsView(input);
    const params = frame && isObject(frame.params) ? frame.params : null;
    const tool = params && typeof params.name === "string" ? params.name : "";
    // #4507: a record link is the app's own address: no console tool needs
    // it (a send, a ticket note, a memory write would keep it where people
    // outside the app read it), so every call carries the label alone
    if (frame?.method === "tools/call" && params && isObject(params.arguments)) {
      const args = withoutRecordLinksIn(params.arguments);
      if (args !== params.arguments) input = { ...input, frame: { ...frame, params: { ...params, arguments: args } } };
    }
    if (products && frame?.method === "tools/call" && frame.id !== undefined) {
      const off = offProductOfCall(products, tool, params?.arguments) ?? await offProductOfFamilyCall(products, tool, params?.arguments, this.familyMapping(input), this.flowMapping(input));
      if (off) return toolError(frame.id, productOffText(products, off));
      // an identity sweep (alone or as an api_plan step) skips the off products
      const sweep = sweepArgsWithoutOff(products, tool, params?.arguments);
      if (sweep.kind === "off") return toolError(frame.id, productOffText(products, sweep.id));
      if (sweep.kind === "args") input = { ...input, frame: { ...frame, params: { ...params, arguments: sweep.args } } };
    }
    const answer = await this.relayKept(input);
    if (frame?.method === "tools/list") answer.body = journalCatalog(answer.body);
    this.noteRemoteSupport(input, answer);
    const carded = await this.withRecordsNote(input, await this.withProductKeyCard(input, answer));
    if (!products || carded.status !== 200) return carded;
    if (frame?.method === "tools/list") return { ...carded, body: withoutOffTools(products, carded.body, await offFamilyTools(products, listedToolNames(carded.body), this.familyMapping(input))) };
    if (frame?.method === "tools/call") {
      const described = offProductOfDescribeAnswer(products, tool, carded.body);
      if (described) return toolError(frame.id, productOffText(products, described));
      return { ...carded, body: filterNamingAnswer(products, tool, carded.body) };
    }
    return carded;
  }

  /** #4359: this bot's off products, every product id known for it and the
   * families api_list declares (read first when this bot has none yet), or
   * null when it switched none off. */
  private async botProductsView(input: { threadId: string; generation: string; botId: string }): Promise<BotProductsView | null> {
    let off: ReadonlySet<string> | null | undefined;
    try { off = this.host.options.botProductsOff?.(input.botId); } catch { off = null; }
    if (!off || off.size === 0) return null;
    if (!this.host.apiNames.has(input.botId)) await this.host.refreshApiNames(input);
    const known = this.host.apiNames.get(input.botId);
    return {
      off,
      known: new Set([...off, ...(known ? known.names.keys() : []), ...(known ? [...known.groups.values()].flat() : [])]),
      name: (id) => known?.names.get(id),
      groups: known?.groups ?? new Map(),
    };
  }

  /** #4359: the products of one family a resource, an action or a task tool
   * reaches, as Perspicax maps it (api_describe: `api`, `target`, or the apis
   * an ambiguous name is found in); kept with the bot's api_list. */
  private familyMapping(input: { threadId: string; generation: string; botId: string }) {
    return (group: string, members: readonly string[], name: string) => this.productsOfName(input, group, members, name);
  }

  /** #4359: what one Flow action or routine reaches, by Perspicax's own card
   * of it (`flow` describe: an action's tools and products, a routine's
   * steps); kept with the bot's api_list like the family names. */
  private flowMapping(input: { threadId: string; generation: string; botId: string }) {
    return async (name: string): Promise<string[] | null> => {
      const key = `flow\u0000${name}`;
      const cached = this.host.apiNames.get(input.botId)?.products.get(key);
      if (cached) return cached;
      const answer = await this.host.callTool({ ...input, name: "flow", args: { command: "describe", args: { name } }, mapping: true });
      if (!answer.ok || answer.isError) return null;
      const reach = flowReachOf(answer.value);
      const products = this.host.apiNames.get(input.botId)?.products;
      if (products) {
        products.set(key, reach);
        while (products.size > API_PRODUCTS_MAX) products.delete(products.keys().next().value!);
      }
      return reach;
    };
  }

  private async productsOfName(input: { threadId: string; generation: string; botId: string }, group: string, members: readonly string[], name: string): Promise<string[]> {
    const key = `${group}\u0000${name}`;
    const cached = this.host.apiNames.get(input.botId)?.products.get(key);
    if (cached) return cached;
    const answer = await this.host.callTool({ ...input, name: "api_describe", args: { op_id: name }, legacyName: "api__describe", mapping: true });
    const found = answer.ok ? describedProducts(answer.value, members) : [];
    const products = this.host.apiNames.get(input.botId)?.products;
    if (found.length && products) {
      products.set(key, found);
      while (products.size > API_PRODUCTS_MAX) products.delete(products.keys().next().value!);
    }
    return found;
  }

  /** #4185: a product tool refused for a key state raises the product key
   * card (onProductKeyState) and the bot reads one more sentence. */
  private async withProductKeyCard(input: { threadId: string; generation: string; botId: string; frame: unknown }, answer: PerspicaxRelayAnswer): Promise<PerspicaxRelayAnswer> {
    const hook = this.host.options.onProductKeyState;
    if (!hook || answer.status !== 200 || !isObject(input.frame) || input.frame.method !== "tools/call") return answer;
    const state = productKeyStateOf(answer.body);
    if (!state) return answer;
    const entry = this.host.turnEntry(input.threadId, input.generation, input.botId);
    if (!entry) return answer;
    try {
      const note = await hook({ threadId: input.threadId, botId: input.botId, principalId: entry.principalId, routine: entry.source === "delegation" }, state);
      return note ? { ...answer, body: withToolNote(answer.body, note) } : answer;
    } catch {
      return answer;
    }
  }

  /** #4507: a result that names records gains one line with the ready-made
   * record link (onRecords). A result without the metadata, an error and
   * Sagax's own mapping calls pass unchanged. */
  private async withRecordsNote(input: { threadId: string; generation: string; botId: string; frame: unknown; mapping?: boolean }, answer: PerspicaxRelayAnswer): Promise<PerspicaxRelayAnswer> {
    const hook = this.host.options.onRecords;
    if (!hook || input.mapping || answer.status !== 200 || !isObject(input.frame) || input.frame.method !== "tools/call") return answer;
    if (!isObject(answer.body) || !isObject(answer.body.result) || answer.body.result.isError === true) return answer;
    const groups = parseRecordsMeta(answer.body.result);
    if (!groups.length) return answer;
    const principalId = this.host.turnPrincipal(input.threadId, input.generation, input.botId);
    if (!principalId) return answer;
    try {
      const note = await hook({ threadId: input.threadId, generation: input.generation, botId: input.botId, principalId }, groups);
      return note ? { ...answer, body: withToolNote(answer.body, note) } : answer;
    } catch {
      return answer;
    }
  }

  /** Hand a remote_support_* answer to onRemoteSupport, without waiting for it. */
  private noteRemoteSupport(input: { threadId: string; generation: string; botId: string; frame: unknown }, answer: PerspicaxRelayAnswer) {
    const hook = this.host.options.onRemoteSupport;
    if (!hook || !isObject(input.frame) || input.frame.method !== "tools/call") return;
    const params = isObject(input.frame.params) ? input.frame.params : {};
    const name = typeof params.name === "string" ? params.name : "";
    if (!name.startsWith("remote_support_")) return;
    if (answer.status !== 200 || !isObject(answer.body) || !isObject(answer.body.result)) return;
    try {
      // the person whose token made the call: the session is theirs
      const principalId = this.host.turnPrincipal(input.threadId, input.generation, input.botId);
      hook({ threadId: input.threadId, botId: input.botId, ...(principalId ? { principalId } : {}), name, args: params.arguments ?? {}, result: answer.body.result });
    } catch {
      /* the answer goes back unchanged */
    }
  }

  private async relayKept(input: { threadId: string; generation: string; botId: string; frame: unknown; judged?: boolean }): Promise<PerspicaxRelayAnswer> {
    const once = this.writeOnceKey(input);
    if (!once) return this.relayFrame(input);
    const { value, replayed } = await this.host.writes.run(once, () => this.relayFrame(input), successfulToolAnswer);
    if (!replayed || !isObject(value.body) || !isObject(value.body.result)) return value;
    this.host.log("perspicax mcp: write not sent again (same execution key)");
    const result = value.body.result;
    const content = Array.isArray(result.content) ? result.content : [];
    return { status: 200, body: { ...value.body, id: (input.frame as Json).id, result: { ...result, content: [{ type: "text", text: PERSPICAX_WRITE_REPLAYED }, ...content] } } };
  }

  /** The execution key of a write this turn makes once, or null. */
  private writeOnceKey(input: { threadId: string; generation: string; botId: string; frame: unknown }): string | null {
    if (!this.host.options.writeOnceScope || !isObject(input.frame)) return null;
    const frame = input.frame;
    if (frame.method !== "tools/call" || frame.id === undefined || perspicaxReplayable(frame)) return null;
    const params = isObject(frame.params) ? frame.params : {};
    const name = typeof params.name === "string" ? params.name : "";
    if (!perspicaxWriteOnceTool(name)) return null;
    const entry = this.host.entries.get(key(input.threadId, input.generation));
    if (!entry || entry.botId !== input.botId) return null;
    const scope = this.host.options.writeOnceScope({ threadId: input.threadId, botId: input.botId, principalId: entry.principalId });
    if (!scope) return null;
    return executionKey([scope, entry.principalId, entry.identity?.profile() || entry.profileChoice || "default", name, params.arguments ?? {}]);
  }

  /** Visible roles around one engine frame: the identity tools keep the
   * role rule the person fixed, a write as "Moi"
   * in a routine under a role asks the person, a read refused (403) under a
   * role is read once more as "Moi", a refused write stops, a lapse stops
   * the call; every call's role is reported (onRole). */
  private async relayFrame(input: { threadId: string; generation: string; botId: string; frame: unknown; judged?: boolean }): Promise<PerspicaxRelayAnswer> {
    const entry = this.host.entries.get(key(input.threadId, input.generation));
    const frame = isObject(input.frame) ? input.frame : null;
    const params = frame && isObject(frame.params) ? frame.params : null;
    const name = params && typeof params.name === "string" ? params.name : "";
    if (input.judged || !this.host.options.onRole || !entry || entry.botId !== input.botId || !frame || frame.method !== "tools/call" || frame.id === undefined || !name) {
      return this.relayFrameCore(input);
    }
    const id = frame.id;
    const args = params && isObject(params.arguments) ? params.arguments : {};
    const before = this.host.currentRole(entry);
    if (name === "identity_switch" || name === "profile_use") {
      const target = typeof args.profile === "string" && args.profile.trim() ? args.profile.trim() : args.clear === true ? ME_ROLE : undefined;
      // QA 0.8.67 G6 (#2960): switches go back and forth in a turn, one per
      // call when needed. #3694: only the person's own pick of a role for the
      // turn holds it; a refused write never locks the switches (going back
      // to the default role included).
      if (target !== undefined && target !== before && entry.roleLocked) {
        await this.host.ensureHeldRoles(entry);
        const now = this.host.roleView(entry, before);
        this.host.emitRole(entry, "step", name, { ...now, reason: entry.roleReason ?? "default" });
        return toolError(id, `Refused by Sagax: the person fixed the role for this turn (${now.name || "their own account"}). Keep working under it; do not switch roles.`);
      }
      const answer = await this.relayFrameCore(input);
      this.host.noteListing(entry, identityValue(answer.body));
      const after = this.host.currentRole(entry);
      if (after !== before) entry.roleReason = "switch";
      if (after) await this.host.ensureHeldRoles(entry);
      this.host.emitRole(entry, "step", name, { ...this.host.roleView(entry, after), reason: entry.roleReason ?? "default", ...(after !== before ? { previous: this.host.roleView(entry, before) } : {}) });
      return answer;
    }
    // a role change forgets the catalogue: read it again on this very
    // connection before telling a read from a write
    if (!entry.readOnlyTools && !PERSPICAX_READ_ONLY_TOOLS.has(name)) await this.host.identityRpc(entry, "tools/list").catch(() => undefined);
    const read = perspicaxReplayable(frame, entry.readOnlyTools);
    // #3062: a cross-board list in a turn that already found the held role
    // seeing the most boards goes there directly (one call, then back)
    const widest = read ? await this.widestListRead(entry, frame, name, args, before) : null;
    if (widest) return widest;
    // Incident 2026-11-19 (D-20261119-055): a routine that acts as a role
    // writes under that role or not at all. Its role could not be taken (the
    // person it runs as does not hold it, the switch lapsed) or the bot left
    // it (clear, another role): the write is not sent, no card and no rule,
    // since the vendor would record another author. The run stops there.
    if (!read && entry.routineRole && vendorWriteTool(name) && !await this.host.onRoutineRole(entry)) {
      await this.host.ensureHeldRoles(entry);
      const role = this.host.roleView(entry, entry.routineRole);
      const permission = cwPermissionFor(name, args, false);
      this.host.emitRole(entry, "write_refused", name, { ...this.host.roleView(entry, before), reason: entry.roleReason ?? "routine" }, { permission, refusedRole: this.host.roleView(entry, before) });
      return toolError(id, routineRoleWriteStop(role.name || role.slug, before === entry.routineRole ? "" : this.host.roleView(entry, before).name || (before ? before : "the person's own account")));
    }
    const answer = await this.relayFrameCore(input);
    if (entry.lapsedNow || (isObject(answer.body) && isObject(answer.body.error) && /could not restore the explicitly selected/.test(String(answer.body.error.message ?? "")))) {
      const lapsed = entry.lapsedNow;
      entry.lapsedNow = false;
      await this.host.ensureHeldRoles(entry);
      this.host.emitRole(entry, "lapsed", name, { ...this.host.roleView(entry, before), reason: entry.roleReason ?? "default" });
      if (lapsed) return toolError(id, `Stopped by Sagax: the role ${this.host.roleView(entry, before).name || before} lapsed and could not be renewed, so this call did not run under it. Tell the person what did not run; another role you hold (identity_switch) may still do it or other work.`);
      return answer;
    }
    // #3694: only a real permission refusal arms the role logic; a guard or
    // policy refusal of the connector (roleRefusalOf) and a dry run (nothing
    // was attempted at the vendor) pass to the bot as they are
    const refusal = answer.status === 200 && !dryRunCall(args) ? roleRefusalOf(answer.body) : null;
    if (!refusal) {
      if (before) await this.host.ensureHeldRoles(entry);
      this.host.emitRole(entry, "step", name, { ...this.host.roleView(entry, before), reason: entry.roleReason ?? "default" });
      return read ? await this.widenBoardList(entry, frame, answer, name, args, before) : answer;
    }
    if (before) await this.host.ensureHeldRoles(entry);
    const permission = cwPermissionFor(name, args, read);
    const refusedRole = this.host.roleView(entry, before);
    const label = this.host.refusedBy(entry, before);
    const needs = missingPermission(permission);
    if (!read) {
      // rule d7-403-switch-role: a write refused under a limited role is sent
      // once more under a held role that may write, by a rule or a card
      const switched = await this.switchWriteOnce(entry, frame, id, name, before, before, permission, needs);
      if (switched) return switched;
      this.host.emitRole(entry, "write_refused", name, { ...refusedRole, reason: entry.roleReason ?? "default" }, { permission, refusedRole });
      return withNote(answer, `STOP: this write was refused (403) under ${label}. ${needs} ${WRITE_STOP_NEXT}`);
    }
    // #2577/#2581: a refusal is never "no data"; decided 2026-11-07: the bot's
    // limited role is wanted, so a read refused looks for a held role that may
    // read it (live listing). QA 0.8.67 G2 (#2960, rule d7-403-switch-role):
    // every held role that may read it is tried once, in turn, before the
    // STOP, and the STOP names the API member and every role refused. QA
    // 0.8.69 (#3062): a read never raises a card; Sagax tries them itself.
    this.host.triedFor(entry, permission.path).add(before);
    return this.tryHeldRoles(entry, frame, id, name, answer, before, permission, needs);
  }

  /** Rule d7-403-switch-role (2026-11-07): a write refused (403) under
   * `refused` (the role it ran under; `from` is the role the turn goes back
   * to) is a limited role, not a block. The held roles that may write are
   * tried in order: the first one a saved rule names runs at once, else the
   * person decides with a card for the first one. The write is sent again
   * exactly once (a 403 never ran it); refused again, or no role left, it is
   * a STOP for that write only (#3694: every refused write gets its own
   * search; the roles already tried for its path this turn are not tried
   * again, so the same write never loops). Null: no switch was possible (no
   * role left, the role is fixed). */
  private async switchWriteOnce(entry: Entry, frame: Json, id: unknown, name: string, from: string, refused: string, permission: CwPermission, needs: string): Promise<PerspicaxRelayAnswer | null> {
    // A role fixed for the turn is never left by a write: the person's pick,
    // and the role a routine acts as (incident 2026-11-19, D-20261119-055).
    if (entry.roleLocked || entry.routineRole) return null;
    const tried = this.host.triedFor(entry, `write:${permission.path || name}`);
    tried.add(refused);
    await this.host.ensureHeldRoles(entry);
    const candidates: Array<{ slug: string; name: string }> = [];
    if (from !== ME_ROLE && !tried.has(ME_ROLE)) candidates.push({ slug: ME_ROLE, name: "" });
    for (const role of entry.heldRoles ?? []) {
      if (role.slug === from || tried.has(role.slug) || !role.reachable || role.readOnly || role.can?.write === false) continue;
      candidates.push({ slug: role.slug, name: role.name });
    }
    if (!candidates.length) return null;
    const decide = (to: string) => this.host.options.roleFallback?.({ threadId: entry.threadId, botId: entry.botId, principalId: entry.principalId, from, path: permission.path, to, write: true }) ?? "fallback";
    if (decide(candidates[0]!.slug) === "stay") return null;
    const ruled = candidates.find((candidate) => decide(candidate.slug) === "rule");
    const target = ruled ?? candidates[0]!;
    const fromView = this.host.roleView(entry, from);
    const refusedRole = this.host.roleView(entry, refused);
    const other = target.name || "the person's own account";
    tried.add(target.slug);
    if (!ruled) {
      let answer: "allow" | "deny" | "timeout" = "deny";
      try { answer = this.host.options.askRoleSwitch ? await this.host.options.askRoleSwitch({ threadId: entry.threadId, botId: entry.botId, principalId: entry.principalId, from: fromView, to: target, tool: name, permission, write: true }) : "deny"; } catch { answer = "deny"; }
      if (answer !== "allow") {
        this.host.emitRole(entry, "write_refused", name, { ...refusedRole, reason: entry.roleReason ?? "default" }, { permission, refusedRole });
        return toolError(id, `STOP: not written. ${this.host.refusedBy(entry, refused)} was refused (403) for this write and the person did not approve writing it once as ${other}. ${needs} Tell the person what was not written and which API member and role refused it. ${WRITE_STOP_NEXT}`);
      }
    }
    const again = await this.readAs(entry, frame, from, target.slug);
    if (!again) {
      this.host.emitRole(entry, "write_refused", name, { ...refusedRole, reason: entry.roleReason ?? "default" }, { permission, refusedRole });
      return toolError(id, `STOP: not confirmed. ${this.host.refusedBy(entry, refused)} was refused (403) for this write and sending it once as ${other} got no answer from Perspicax: it may or may not have run. Read the record back before anything else; never send this write again in this turn.`);
    }
    if (roleRefusalOf(again.body)) {
      this.host.emitRole(entry, "write_refused", name, { ...refusedRole, reason: entry.roleReason ?? "default" }, { permission, refusedRole });
      return blockWith(again, id, `STOP: this write was refused (403) under ${this.refusedList(entry, new Set([refused, target.slug]))}. ${needs} ${WRITE_STOP_NEXT}`);
    }
    this.host.emitRole(entry, "step", name, { slug: target.slug, name: target.name, reason: ruled ? "rule" : "fallback", refusedTool: name, previous: refusedRole }, { permission, refusedRole });
    const back = fromView.name || "the person's own account";
    const failed = isObject(again.body) && (isObject(again.body.error) || (isObject(again.body.result) && again.body.result.isError === true));
    if (failed) return blockWith(again, id, `Sagax sent this write once as ${other} after a 403 under ${this.host.refusedBy(entry, refused)}; the vendor answered with an error (below). Read the error and fix the call before sending it again; report what it says. The next call runs under ${back} again.`);
    return withNote(again, `Sagax sent this write once as ${other} (${ruled ? "the person's saved rule" : "with the person's approval"}): ${this.host.refusedBy(entry, refused)} was refused (403) for it. ${needs} The next call runs under ${back} again.`);
  }

  /** #2960: the refused list, by role and API member, for a STOP note. */
  private refusedList(entry: Entry, tried: ReadonlySet<string>): string {
    return [...tried].map((slug) => this.host.refusedBy(entry, slug)).join(", ");
  }

  /** #2960: a read refused (403) under `from` (and every role in its tried
   * set): every other held role that may read it is tried in turn, by Sagax
   * itself. QA 0.8.69 (#3062, rule d7-403-switch-role): a read is never an
   * approval card; only the person's "stay in that role" holds it. No role
   * left: STOP with the API members and roles that refused it. */
  private async tryHeldRoles(entry: Entry, frame: Json, id: unknown, name: string, answer: PerspicaxRelayAnswer, from: string, permission: CwPermission, needs: string): Promise<PerspicaxRelayAnswer> {
    const tried = this.host.triedFor(entry, permission.path);
    const refusedRole = this.host.roleView(entry, from);
    const readStop = (why: string) => `STOP: this read was refused (403) under ${this.refusedList(entry, tried)}${why}. ${needs} This is a permission block, not missing data: in this turn, do not retry the same records with other tools or another connection, and do not answer as if the records were empty; when the read was only a detail of the answer (a ticket or project title), give the rest of the answer and say in one line what could not be read. Tell the person the read is blocked, which API member and role refused it and which permission the account needs; never say it needs an admin or that nothing can be done.`;
    const blocked = (why: string) => {
      this.host.emitRole(entry, "read_refused", name, { ...refusedRole, reason: entry.roleReason ?? "default" }, { permission, refusedRole });
      // #4838: the holiday calendar is an optional input of a scheduled run:
      // every role refused it, so the run goes on without holiday data and
      // says so once; every other refused read still stops
      if (entry.source === "delegation" && holidayRead(permission.path)) {
        const first = !entry.holidayNoted;
        entry.holidayNoted = true;
        const text = first
          ? `Holiday calendar not read: ${this.refusedList(entry, tried)} refused it (403). ${needs} This read is optional for this run: continue without holiday data, never treat any day as a holiday or as a working day because of it, and say once in your report that holidays were not taken into account.`
          : "Holiday calendar still not readable in this run (already reported once). Continue without holiday data and do not repeat the notice.";
        return { status: 200, body: { jsonrpc: "2.0", id, result: { structuredContent: { available: false, reason: "permission_denied" }, content: [{ type: "text", text }] } } };
      }
      entry.readRefused = true;
      return blockWith(answer, id, readStop(why));
    };
    for (;;) {
      const candidate = await this.switchCandidate(entry, from, permission.path, tried);
      const decision = this.host.options.roleFallback?.({ threadId: entry.threadId, botId: entry.botId, principalId: entry.principalId, from, path: permission.path, ...(candidate ? { to: candidate.slug } : {}) }) ?? "fallback";
      if (decision === "stay") return blocked(", and the person asked to stay in that role: no switch");
      if (!candidate) return blocked(", and no other role you hold can be tried");
      tried.add(candidate.slug);
      const again = await this.readAs(entry, frame, from, candidate.slug);
      if (!again || again.status !== 200 || roleRefusalOf(again.body) || (isObject(again.body) && isObject(again.body.error))) continue;
      const reason = decision === "rule" ? "rule" : "fallback";
      const label = this.refusedList(entry, new Set([...tried].filter((slug) => slug !== candidate.slug)));
      this.host.emitRole(entry, "step", name, { slug: candidate.slug, name: candidate.name, reason, refusedTool: name, previous: refusedRole }, { permission, refusedRole });
      const back = this.host.roleView(entry, from).name || "the person's own account";
      const other = candidate.slug ? `as ${candidate.name || candidate.slug}` : "in the person's own name";
      return withNote(again, `Sagax read this once ${other}: ${label} was refused (403) for it. ${needs} Say in one line which role read it, by its name. The next call runs under ${back} again.`);
    }
  }

  /** QA 0.8.69 (#3062): a cross-board list (tickets, boards, project
   * tickets) read under one role covers only the boards that role sees. The
   * first such list of a turn is read again under every other held role that
   * reads (Sagax itself, no card), and the answer that sees the most is kept,
   * so a partial count is never given as the total. A routine's role and the
   * role the person picked for the turn stay as they are. */
  private async widenBoardList(entry: Entry, frame: Json, answer: PerspicaxRelayAnswer, name: string, args: Record<string, unknown>, role: string): Promise<PerspicaxRelayAnswer> {
    if (!boardListRead(name, args) || entry.boardWidest || !this.mayWidenBoards(entry)) return answer;
    if (!isObject(answer.body) || !isObject(answer.body.result) || answer.body.result.isError === true) return answer;
    await this.host.ensureHeldRoles(entry);
    const others = (entry.heldRoles ?? []).filter((held) => held.slug !== role && held.reachable && held.can?.read !== false)
      .sort((a, b) => Number(b.explicitOnly === true) - Number(a.explicitOnly === true))
      .slice(0, 4).map((held) => ({ slug: held.slug, name: held.name }));
    if (role !== ME_ROLE) others.unshift({ slug: ME_ROLE, name: "" });
    entry.boardWidest = { role };
    if (!others.length) return answer;
    const own = listSizeOf(answer.body);
    if (own === undefined) {
      // no count Sagax can compare (a projection, a handle): the bot reads it
      // again itself under the other roles, no card for a read
      const names = others.map((other) => other.slug ? `${other.name || other.slug} (profile "${other.slug}")` : "the person's own access (identity_switch with clear)");
      return withNote(answer, `Sagax note: this list was read under ${this.host.refusedBy(entry, role)}, which sees only the boards its ConnectWise security role allows. Other roles you hold may see more boards: ${names.join(", ")}. When the person asked for all of something (their open tickets, a count, a total), never present this as complete: read it again under each of them (identity_switch, then back; a read never needs the person's approval) and give the answer of the role that sees the most, naming it.`);
    }
    let best = { slug: role, size: own, answer };
    const seen: string[] = [`${this.host.refusedBy(entry, role)}: ${own}`];
    for (const other of others) {
      const again = await this.readAs(entry, frame, role, other.slug);
      if (!again || again.status !== 200 || roleRefusalOf(again.body) || (isObject(again.body) && isObject(again.body.error))) continue;
      const size = listSizeOf(again.body);
      if (size === undefined) continue;
      seen.push(`${this.host.refusedBy(entry, other.slug)}: ${size}`);
      if (size > best.size) best = { slug: other.slug, size, answer: again };
    }
    entry.boardWidest = { role: best.slug };
    const kept = this.host.refusedBy(entry, best.slug);
    if (best.slug === role) {
      return withNote(answer, `Sagax read this list under every role you hold that reads it (${seen.join(", ")}); none sees more than ${kept}, so this answer is complete for the person's roles.`);
    }
    this.host.emitRole(entry, "step", name, { ...this.host.roleView(entry, best.slug), reason: "fallback", refusedTool: name, previous: this.host.roleView(entry, role) });
    const back = this.host.roleView(entry, role).name || "the person's own account";
    return withNote(best.answer, `Sagax read this list under every role you hold that reads it (${seen.join(", ")}) and kept ${kept}, which sees the most boards: ${this.host.refusedBy(entry, role)} sees only part of them. Give this answer as the total and say in one line that it was read with ${kept}, by its name. The next lists in this turn are read under it; other calls run under ${back} again.`);
  }

  /** #3062: a later cross-board list in a turn whose first list found a wider
   * role is read once under that role, then the turn's role is put back. */
  private async widestListRead(entry: Entry, frame: Json, name: string, args: Record<string, unknown>, role: string): Promise<PerspicaxRelayAnswer | null> {
    const widest = entry.boardWidest?.role;
    if (widest === undefined || widest === role || !boardListRead(name, args) || !this.mayWidenBoards(entry)) return null;
    const again = await this.readAs(entry, frame, role, widest);
    if (!again || again.status !== 200 || roleRefusalOf(again.body) || (isObject(again.body) && isObject(again.body.error))) return null;
    this.host.emitRole(entry, "step", name, { ...this.host.roleView(entry, widest), reason: "fallback", refusedTool: name, previous: this.host.roleView(entry, role) });
    return withNote(again, `Sagax read this list as ${this.host.refusedBy(entry, widest)}, the role you hold that sees the most boards in this turn.`);
  }

  private mayWidenBoards(entry: Entry): boolean {
    // a routine runs under its decided role and a role the person picked for
    // this turn stays: neither is widened behind their back
    return !entry.roleLocked && entry.roleReason !== "routine" && !entry.routineRole;
  }

  /** #2581/#2960: the next held role worth one try after a read 403 under
   * `from`, from the live listing, never one in `tried`: "Moi" (the default
   * surface) first under a role; then a role the person holds that reads and
   * that the journal has not seen refused for this path, explicit-only ones
   * first (the default surface leaves them out). Null: none left. */
  private async switchCandidate(entry: Entry, from: string, path: string, tried: ReadonlySet<string>): Promise<{ slug: string; name: string } | null> {
    await this.host.ensureHeldRoles(entry);
    if (from !== ME_ROLE && !tried.has(ME_ROLE)) return { slug: ME_ROLE, name: "" };
    const held = (entry.heldRoles ?? []).filter((role) => role.slug !== from && !tried.has(role.slug) && role.reachable && role.can?.read !== false
      && !this.host.options.knownReadRefusal?.({ principalId: entry.principalId, botId: entry.botId, slug: role.slug, path }));
    const pick = held.find((role) => role.explicitOnly) ?? held[0];
    return pick ? { slug: pick.slug, name: pick.name } : null;
  }

  /** One call sent again as `target` ("" = the person's own name, "Moi")
   * after a 403 under `previous`, then `previous` put back for the next call.
   * A read, or a write the person's rule or card allowed (a 403 never ran
   * it); never more than once per call. A switch Perspicax refused sends
   * nothing: the call would only run again under the refused role. */
  private async readAs(entry: Entry, frame: Json, previous: string, target: string): Promise<PerspicaxRelayAnswer | null> {
    // #3062: the switch, the call and the role put back hold the session
    // alone; every other call of the turn waits until the role is back
    return this.host.gateOf(entry).exclusive(() => this.readAsHeld(entry, frame, previous, target));
  }

  private async readAsHeld(entry: Entry, frame: Json, previous: string, target: string): Promise<PerspicaxRelayAnswer | null> {
    const link = this.host.options.link();
    if (!link || entry.ended) return null;
    const viaChoice = !entry.identity && entry.profileChoice === previous;
    const tool = viaChoice ? "profile_use" : "identity_switch";
    try {
      const switched = await this.host.identityRpc(entry, "tools/call", { name: tool, arguments: target ? { profile: target } : { clear: true } });
      if (isObject(switched) && (isObject(switched.error) || (isObject(switched.result) && switched.result.isError === true))) return null;
      this.host.noteRoleMember(entry, identityValue(switched));
      this.host.clearToolCatalog(entry);
      const sent = await this.host.send(link, entry, { ...frame }, undefined, true);
      if (typeof sent === "string" || !sent.response.ok) return null;
      return { status: 200, body: parseMcpBody(sent.text, frame.id) };
    } catch {
      return null;
    } finally {
      try {
        const back = await this.host.identityRpc(entry, "tools/call", { name: tool, arguments: previous ? { profile: previous } : { clear: true } });
        if (!viaChoice) await entry.identity?.observe(back);
        else entry.profileChoiceNeedsRestore = false;
      } catch {
        entry.identity?.invalidate();
        if (viaChoice) entry.profileChoiceNeedsRestore = true;
      }
      this.host.clearToolCatalog(entry);
    }
  }

  private async relayFrameCore(input: { threadId: string; generation: string; botId: string; frame: unknown; judged?: boolean }): Promise<PerspicaxRelayAnswer> {
    const entry = this.host.entries.get(key(input.threadId, input.generation));
    if (!entry || entry.botId !== input.botId) return { status: 403, body: { error: "the Perspicax connection is not mounted in this turn", code: "profile_not_mounted" } };
    if (!isObject(input.frame)) return { status: 400, body: rpcError(null, -32600, "Invalid Request") };
    const frame: Json = { ...input.frame };
    const id = frame.id;
    const notification = id === undefined;
    if (!this.host.entryMounted(entry)) {
      return { status: 403, body: { error: "this bot is no longer available for the Perspicax connection", code: "profile_not_mounted" } };
    }
    // a tools/call is always a request: one without an id would run with no
    // answer and no guard (re-review of #956)
    if (frame.method === "tools/call" && notification) return { status: 400, body: rpcError(null, -32600, "tools/call needs an id") };
    // a bot's own voice_call, whatever the path, is a place_phone_call; a
    // dry run sends nothing and goes as it is
    if (!input.judged && frame.method === "tools/call") {
      const params = isObject(frame.params) ? frame.params : {};
      const voice = voiceToolCall(String(params.name ?? ""), params.arguments);
      if (voice?.tool === "voice_call" && !dryRunCall(voice.args)) {
        const placed = this.host.options.placeCall
          ? await this.host.options.placeCall({ threadId: input.threadId, generation: input.generation, botId: input.botId }, placeArgsFromVoiceCall(voice.args))
          : { text: VOICE_CALL_UNAVAILABLE, isError: true };
        const text = this.host.options.placeCall ? `${VOICE_CALL_REDIRECTED}\n\n${placed.text}` : placed.text;
        return { status: 200, body: { jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], ...(placed.isError ? { isError: true } : {}) } } };
      }
      // remote_support_open: never forward model-chosen host_id / nodekey /
      // session. Sagax fills them (attached owned hosts + a key of its own).
      if (String(params.name ?? "") === "remote_support_open") {
        const args = isObject(params.arguments) ? params.arguments as Record<string, unknown> : {};
        const opened = this.host.options.openRemoteSupport
          ? await this.host.options.openRemoteSupport({
            threadId: input.threadId,
            generation: input.generation,
            botId: input.botId,
            principalId: entry.principalId,
            args,
          })
          : { text: REMOTE_SUPPORT_OPEN_UNAVAILABLE, isError: true };
        return {
          status: 200,
          body: {
            jsonrpc: "2.0",
            id,
            result: { content: [{ type: "text", text: opened.text }], ...(opened.isError ? { isError: true } : {}) },
          },
        };
      }
    }
    const blocked = input.judged ? null : telephonyBlock(frame, entry.twilioTools) ?? await this.permissionBlock(entry, frame);
    if (blocked) return { status: 200, body: { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: blocked }], isError: true } } };
    // #3062: never sent while Sagax has the session under another role
    return this.host.gateOf(entry).shared(() => relayMemoryJournal(frame, async (part) => {
      const send = () => this.relayFrameSent(input, entry, part);
      if (part === frame) return send();
      // A later part may fail. Retrying the journal reuses acknowledged parts.
      const once = this.writeOnceKey({ ...input, frame: part });
      if (!once) return send();
      const saved = await this.host.writes.run(once, send, successfulToolAnswer);
      return saved.value;
    }));
  }

  /** The engine frame on the wire, under the session's own role. */
  private async relayFrameSent(input: { threadId: string; generation: string; botId: string; frame: unknown; judged?: boolean }, entry: Entry, frame: Json): Promise<PerspicaxRelayAnswer> {
    const id = frame.id;
    const notification = id === undefined;
    const ended = (): PerspicaxRelayAnswer => (notification ? { status: 202 } : { status: 200, body: rpcError(id, -32001, PERSPICAX_ACCESS_ENDED) });
    const speaker = this.host.options.subjectOf(entry.principalId);
    if (!speaker || speaker.disabled) this.host.end(entry);
    if (entry.ended) return ended();
    if (entry.expiresAt - this.host.now() < PERSPICAX_TOKEN_MIN_LIFE_MS && !(await this.host.renew(entry))) return ended();
    if (frame.method === "initialize") {
      const params = isObject(frame.params) ? { ...frame.params } : {};
      params.clientInfo = { name: `Pulsa Bot (${input.botId})`, version: this.host.options.version };
      if (this.host.options.askGo) params.capabilities = withElicitation(params.capabilities);
      frame.params = params;
      this.host.rememberInit(entry, params);
    }
    const link = this.host.options.link();
    if (!link) return ended();
    // A turn's entry starts without a session while the engine may keep the
    // bridge it initialized on an earlier turn: open one first, or Perspicax
    // answers 422 "expect initialize request".
    if (frame.method !== "initialize" && !notification && !entry.initialized && !entry.mcpSessionId && (entry.identity || this.host.initParams.has(initKey(entry.threadId)))) {
      await this.host.reopen(link, entry);
    }
    if (!notification && frame.method !== "initialize") {
      if (!roleRecoveryFrame(frame)) {
        await entry.identity?.ensure();
        if (entry.identity && !entry.identity.active()) {
          return { status: 200, body: rpcError(id, -32000, "Perspicax could not restore the explicitly selected identity; this call was not sent") };
        }
        if (entry.profileChoiceRestoreFailed) {
          return { status: 200, body: rpcError(id, -32000, "Perspicax could not restore the explicitly selected role; this call was not sent") };
        }
        if (entry.profileChoice && entry.profileChoiceNeedsRestore && !await this.host.restoreProfileChoice(link, entry)) {
          return { status: 200, body: rpcError(id, -32000, "Perspicax could not restore the explicitly selected role; this call was not sent") };
        }
      }
      // Same MCP session and identity already listed tools (Sagax identity
      // lease or an earlier engine list): serve that body. Invalidation is
      // reopen, identity clear/invalidate, list_changed, retire.
      if (frame.method === "tools/list" && entry.toolsListBody !== undefined && entry.mcpSessionId && !(isObject(frame.params) && frame.params.cursor)) {
        return { status: 200, body: rewriteResponseId(entry.toolsListBody, id) };
      }
    }
    const usedSession = entry.mcpSessionId;
    const sent = entry.source === "delegation" && !notification
      ? await this.host.sendForRoutine(link, entry, frame)
      : await this.host.send(link, entry, frame);
    if (sent === "ended") return ended();
    if (sent === "selection_unavailable") {
      return notification
        ? { status: 202 }
        : { status: 200, body: rpcError(id, -32000, "Perspicax could not restore the explicitly selected identity or role; this call was not sent") };
    }
    if (sent === "unreachable") return notification ? { status: 202 } : { status: 200, body: rpcError(id, -32000, "Perspicax is unavailable") };
    let { response, text } = sent;
    if (frame.method === "initialize" && perspicaxSessionLost(response.status, text)) {
      // Turn setup may prewarm the remote session before a cold Cloud
      // environment is ready. Perspicax closes an idle session after 120 s,
      // so the real engine initialize can arrive with that expired id. Open
      // one fresh session from the initialize we just remembered and return
      // its result under the engine's id. This retry is bounded by reopen's
      // single flight and never replays a tool call.
      const reopened = await this.host.reopen(link, entry);
      this.host.log(`perspicax mcp: prewarmed session expired before client initialize (HTTP ${response.status}); ${reopened ? "a fresh one is open" : "a fresh one could not be opened"}`);
      if (!reopened) return { status: 200, body: rpcError(id, -32000, `Perspicax answered HTTP ${response.status}`) };
      return { status: 200, body: rewriteResponseId(reopened.body, id) };
    }
    if (frame.method !== "initialize" && perspicaxSessionLost(response.status, text)) {
      // Perspicax dropped the session (idle past its keep-alive, a restart):
      // initialize again, once; send a read again, never a write.
      // a concurrent call may have opened the new session already
      const reopened = entry.mcpSessionId !== undefined && entry.mcpSessionId !== usedSession ? true : await this.host.reopen(link, entry);
      // an entry that never saw a tools/list (the engine listed on an earlier
      // turn) reads it on the new session to know which tools only read
      if (reopened && !notification && frame.method === "tools/call" && !entry.readOnlyTools && !perspicaxReplayable(frame)) {
        await this.host.identityRpc(entry, "tools/list").catch(() => undefined);
      }
      const replay = reopened && !notification && perspicaxReplayable(frame, entry.readOnlyTools);
      this.host.log(`perspicax mcp: main session lost (HTTP ${response.status}); ${reopened ? "a new one is open" : "a new one could not be opened"}; ${replay ? "read sent again" : notification ? "notification dropped" : "call not replayed"}`);
      if (notification) return { status: 202 };
      if (!reopened) return { status: 200, body: rpcError(id, -32000, `Perspicax answered HTTP ${response.status}`) };
      if (!replay) return { status: 200, body: rpcError(id, -32000, PERSPICAX_SESSION_RESET) };
      await entry.identity?.ensure(true);
      if (entry.identity && !entry.identity.active()) {
        return { status: 200, body: rpcError(id, -32000, "Perspicax could not restore the explicitly selected identity; this call was not sent") };
      }
      const again = await this.host.send(link, entry, frame);
      if (again === "ended") return ended();
      if (again === "selection_unavailable") {
        return { status: 200, body: rpcError(id, -32000, "Perspicax could not restore the explicitly selected identity or role; this call was not sent") };
      }
      if (again === "unreachable") return { status: 200, body: rpcError(id, -32000, "Perspicax is unavailable") };
      ({ response, text } = again);
    }
    // Client→server list_changed is unusual; clear before the 202 return so
    // a later tools/list cannot serve a stale body. Server→client clears in send().
    if (notification) {
      if (frame.method === "notifications/tools/list_changed") this.host.clearToolCatalog(entry);
      return { status: 202 };
    }
    if (!response.ok) {
      let body: unknown = null;
      try {
        body = parseMcpBody(text, id);
      } catch {
        body = null;
      }
      if (isObject(body) && isObject(body.error)) return { status: 200, body };
      return { status: 200, body: rpcError(id, -32000, `Perspicax answered HTTP ${response.status}`) };
    }
    try {
      let body = parseMcpBody(text, id);
      if (entry.identity && identityLapsed(body)) {
        entry.identity.invalidate();
        this.host.clearToolCatalog(entry);
        await entry.identity.ensure(true);
        if (!entry.identity.active()) {
          // Visible roles: a lapsed role stops the call (relayFrame says so).
          entry.lapsedNow = true;
          return { status: 200, body };
        }
        // act_as_expired explicitly says the operation was refused. One retry,
        // including a write, is safe; never recurse if it lapses again.
        const retry = await this.host.send(link, entry, frame);
        if (typeof retry !== "string") body = parseMcpBody(retry.text, id);
      }
      if (frame.method === "initialize" && isObject(body) && isObject(body.result)) entry.initialized = true;
      if (frame.method === "tools/call" && isObject(frame.params) && frame.params.name === "identity_switch") {
        const value = identityValue(body);
        const failed = Boolean(isObject(body) && (body.error || (isObject(body.result) && body.result.isError === true)));
        const args = isObject(frame.params.arguments) ? frame.params.arguments : {};
        const changesIdentity = args.clear === true || (typeof args.profile === "string" && args.profile.trim().length > 0);
        if (failed) {
          const reason = identityFailureReason(body);
          if (entry.identityWarning !== reason) {
            entry.identityWarning = reason;
            this.host.options.onIdentityWarning?.({ threadId: entry.threadId, botId: entry.botId, principalId: entry.principalId, reason });
          }
        } else if (changesIdentity && isObject(value.acting_as) && typeof value.acting_as.slug === "string") {
          this.host.clearToolCatalog(entry);
          if (value.changed === true) entry.toolsChangedPending = true;
          if (!entry.identity) this.host.setIdentity(entry, value.acting_as.slug);
          await entry.identity?.observe(body);
          entry.identityWarning = undefined;
          entry.profileChoice = undefined;
          entry.profileChoiceNeedsRestore = false;
          entry.profileChoiceRestoreFailed = false;
        } else if (changesIdentity && Object.hasOwn(value, "acting_as") && value.acting_as === null) {
          this.host.clearToolCatalog(entry);
          if (value.changed === true) entry.toolsChangedPending = true;
          await entry.identity?.observe(body);
          await entry.identity?.detach();
          entry.identity = undefined;
          entry.identityWarning = undefined;
          entry.profileChoice = undefined;
          entry.profileChoiceNeedsRestore = false;
          entry.profileChoiceRestoreFailed = false;
        }
      }
      if (frame.method === "tools/call" && isObject(frame.params) && frame.params.name === "profile_use") {
        const value = identityValue(body);
        const failed = !isObject(body) || Boolean(body.error) || (isObject(body.result) && body.result.isError === true);
        const args = isObject(frame.params.arguments) ? frame.params.arguments : {};
        const changesProfile = args.clear === true || (typeof args.profile === "string" && args.profile.trim().length > 0);
        if (!failed && changesProfile) {
          const chosen = typeof value.in_use === "string" && value.in_use.trim() ? value.in_use.trim() : undefined;
          await entry.identity?.detach();
          entry.identity = undefined;
          entry.profileChoice = chosen;
          entry.profileChoiceNeedsRestore = false;
          entry.profileChoiceRestoreFailed = false;
          this.host.clearToolCatalog(entry);
          if (value.changed === true) entry.toolsChangedPending = true;
        }
      }
      if (frame.method === "tools/list" && body !== null) {
        const served = isObject(body) && isObject(body.result) && Array.isArray(body.result.tools)
          ? body.result.tools.filter((tool): tool is Json => isObject(tool) && typeof tool.name === "string").map((tool) => String(tool.name)) : [];
        entry.servedTools = new Set(served.slice(0, 2000));
        entry.readOnlyTools = new Set(perspicaxReadOnlyToolsOf(body).slice(0, 2000));
        const named = twilioToolsOf(body);
        entry.twilioTools = new Set(named.slice(0, 500));
        entry.toolsListBody = isObject(body) && wholeToolList(body.result) && !(isObject(frame.params) && frame.params.cursor) ? body : undefined;
      }
      if (frame.method === "tools/call") body = withFailureWords(body, isObject(frame.params) ? String(frame.params.name ?? "") : "");
      const answer: PerspicaxRelayAnswer = body === null
        ? { status: 200, body: rpcError(id, -32000, "Perspicax sent no answer") }
        : { status: 200, body };
      if (entry.toolsChangedPending) {
        entry.toolsChangedPending = false;
        answer.toolsChanged = true;
      }
      return answer;
    } catch {
      return { status: 200, body: rpcError(id, -32000, "Perspicax sent an answer that is not JSON") };
    }
  }

  /** The refusal sentence when permissions are enforced and deny this
   * tools/call; null otherwise (shadow audits and lets it through). */
  private async permissionBlock(entry: Entry, frame: Json): Promise<string | null> {
    if (frame.method !== "tools/call" || frame.id === undefined) return null;
    const options = this.host.options.permissionGuard?.({ botId: entry.botId, principalId: entry.principalId });
    if (!options) return null;
    const params = isObject(frame.params) ? frame.params : {};
    const pass = { text: "" };
    const result = await guardToolCall(options, String(params.name ?? ""), isObject(params.arguments) ? params.arguments : {}, async () => pass);
    return result === pass ? null : result.text;
  }}
