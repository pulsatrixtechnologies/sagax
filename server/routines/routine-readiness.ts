import type { RoutineRequirements, RoutineReadinessCheck, RoutineReadinessKind, RoutineReadinessResult } from "../../shared/routine-readiness.ts";
import { activeEngineRefusal, clearEngineRefusal, SIGNED_OUT_RECHECK_MS, type EngineRefusal } from "../engines/engine-refusals.ts";
import { redactSecretsInText } from "../redact.ts";
import type { FlowPluginsDeclaration } from "../perspicax/perspicax-link.ts";
import type { OrgFlowPluginsStatus } from "../org/org-flow-plugins.ts";
import { isRelaySource, isTriggerSourceType, TRIGGER_SOURCES } from "../../shared/trigger-sources.ts";
import { desktopRowRunsWithoutAccount } from "../../shared/local-model-engines.ts";
import { runsOnNoAccount } from "../../shared/account-hold.ts";

export const ROUTINE_READINESS_TIMEOUT_MS = 4_900;
export const ROUTINE_READINESS_PROBE_TIMEOUT_MS = ROUTINE_READINESS_TIMEOUT_MS - 400;
export const ROUTINE_READINESS_CACHE_MS = 60_000;
export const ROUTINE_FLOW_READINESS_TIMEOUT_MS = 45_000;
export interface ReadinessRoutine { id?: string; botId: string; prompt: string; requires?: RoutineRequirements; runAs?: string; runOn?: string }
export interface ReadinessRun { id?: string; botId: string; prompt?: string; runAs?: string; runOn?: string; threadId?: string }
export interface ReadinessEngine { engine: string; name: string; account?: string; signedIn?: boolean; signedInAt?: number; detail?: string;
  /** Resolved routing facts, not credentials. Absent means unknown. */
  driver?: string; accessVia?: string; keyBacked?: boolean;
  /** The model the run selects. A model of the person's own computer needs no
   * account of the engine, so the engine's sign-in never holds it
   * [M-20261216-009, #8088's rule desktopRowRunsWithoutAccount]. */
  model?: string;
  /** D-20261207-043: the organization account the bot's routines wait for (its label). */
  orgAccount?: string;
  /** #3125: the sign-in facts are not loaded yet (the server just started and
   * has not read the organization directory). Not signed out: retried. */
  starting?: boolean;
}
/** Refusal facts stay live even when the sign-in probe is cached. */
export function routineEngineRefusal(engine: ReadinessEngine, now: number): EngineRefusal | undefined {
  const recorded = activeEngineRefusal(engine.engine, engine.account, now);
  // #3315: an engine's own status can read signed in while its turns are
  // refused for a sign-in (a stale token): a later status read ends such a
  // sign-out only once SIGNED_OUT_RECHECK_MS has passed since its refusal. A
  // verified sign-in (no read time: the person's own login) ends it at once.
  const stale = engine.signedInAt === undefined || recorded?.cause !== "signed_out" || now - recorded.at >= SIGNED_OUT_RECHECK_MS;
  if (engine.signedIn === true && stale && (engine.signedInAt === undefined || engine.signedInAt > (recorded?.at ?? -Infinity))) clearEngineRefusal(engine.engine, engine.account, now, true);
  const refusal = engine.signedIn === false ? { engine: engine.engine, account: engine.account, cause: "signed_out" as const, at: now }
    : activeEngineRefusal(engine.engine, engine.account, now);
  // [M-20261216-009] a routine on a model of the person's own computer runs on
  // no account of the engine (#8088's one rule, desktopRowRunsWithoutAccount):
  // the engine's sign-in never holds it; the computer's own readiness stays
  // its own check below.
  if (refusal?.cause === "signed_out" && desktopRowRunsWithoutAccount(engine.driver, engine.model)) return undefined;
  // #8125: a model of a computer spends no provider credit, so its engine's
  // credit or usage-limit refusal never holds it (M-20261210-005's one rule).
  return refusal && refusal.cause !== "signed_out" && runsOnNoAccount(engine.model) ? undefined : refusal;
}
export interface ReadinessMcp { known: string[]; enabled: string[]; toolPrefixes?: Record<string, string> }
export interface ReadinessComputer { name: string; online?: boolean; needed?: boolean; detail?: string }
/** #4360: one trigger that starts this routine. `reachable` false: its
 * events can never arrive on this server (a relay source on a server
 * without an organization). */
export interface ReadinessTrigger { name: string; source: string; reachable: boolean }
/** #4360: a routine's own triggers on a server without an organization. A
 * relay source (bot email, bot phone, a product change) is delivered by the
 * organization server only, so it can never start the routine here. */
export function soloRoutineTriggers(webhooks: ReadonlyArray<{ name: string; routineId?: string; source?: { type: string } | null }>, routineId: string): ReadinessTrigger[] {
  return webhooks.filter(webhook => webhook.routineId === routineId).map(webhook => {
    const type = webhook.source?.type;
    const typed = isTriggerSourceType(type) ? type : undefined;
    return { name: webhook.name, source: typed ? TRIGGER_SOURCES[typed].label : "Webhook", reachable: !typed || !isRelaySource(typed) };
  });
}
export interface ReadinessFlow { step?: string; error?: string; live?: boolean; catalogOnly?: boolean }
interface ReadinessFlowSkills { installation: string }
/** A held local install does not disable the pack's remote product documents (#1945). */
export function routineFlowSkills(organization: boolean, declaration: FlowPluginsDeclaration | undefined, status: OrgFlowPluginsStatus): ReadinessFlowSkills | undefined {
  if (!organization || !declaration) return undefined;
  const states = status.plugins.map(plugin => plugin.state).join(", ");
  return { installation: status.reason ? `${status.mode}/${status.reason}` : status.error ?? (states ? `${status.mode}/${states}` : status.mode) };
}
export type RoutineReadinessMode = "run" | "check";
export interface RoutineReadinessDeps {
  now?(): number;
  /** Include the current selection, account and configuration revision. No credentials. */
  cacheKey?(routine: ReadinessRoutine, run: ReadinessRun): string;
  engine(routine: ReadinessRoutine, run: ReadinessRun, signal: AbortSignal): ReadinessEngine | undefined | Promise<ReadinessEngine | undefined>;
  /** The failover host picks with the run's payer, order and access rules. Never cache its refusal decision. */
  backup?(routine: ReadinessRoutine, run: ReadinessRun, primary: ReadinessEngine, signal: AbortSignal): ReadinessEngine | undefined | Promise<ReadinessEngine | undefined>;
  /** #4233: a run starts on `backup` because `primary` is signed out or out
   * of credit: the person who can fix it is told once (engine-fallback-card.ts).
   * Called for a run, never for a check. */
  fallback?(routine: ReadinessRoutine, run: ReadinessRun, primary: ReadinessEngine, backup: ReadinessEngine, cause: "signed_out" | "credits"): void;
  skills(routine: ReadinessRoutine, run: ReadinessRun, signal: AbortSignal): string[] | undefined | Promise<string[] | undefined>;
  /** Organization declaration present: the active pack serves product skills remotely. */
  flowSkills?(routine: ReadinessRoutine, run: ReadinessRun): ReadinessFlowSkills | undefined;
  mcp(routine: ReadinessRoutine, run: ReadinessRun, signal: AbortSignal): ReadinessMcp | undefined | Promise<ReadinessMcp | undefined>;
  /** Present only on a server linked to an organization: absent, no line
   * about an organization connection is shown (#4360). */
  perspicax?(routine: ReadinessRoutine, run: ReadinessRun, signal: AbortSignal): Promise<{ refused?: boolean; detail?: string } | undefined>;
  computers?(routine: ReadinessRoutine, run: ReadinessRun, signal: AbortSignal): Promise<ReadinessComputer[] | undefined> | ReadinessComputer[] | undefined;
  flow?(routine: ReadinessRoutine, run: ReadinessRun, signal: AbortSignal): Promise<ReadinessFlow | undefined>;
  /** #4360: the routine's own triggers, on a server without an organization.
   * Checked by « Check routine » only: a run is never refused for them. */
  triggers?(routine: ReadinessRoutine, run: ReadinessRun, signal: AbortSignal): ReadinessTrigger[] | undefined | Promise<ReadinessTrigger[] | undefined>;
}
interface Probe { value?: unknown; error?: string }
const cache = new WeakMap<RoutineReadinessDeps, Map<string, { at: number; result: Promise<Probe> }>>();
const kinds: RoutineReadinessKind[] = ["engine", "skills", "mcp", "perspicax", "computer", "triggers", "flow"];
const flow = /\b(?:px_flow|flow_run|[a-z-]*px-flow[a-z-]*)\b|Pulsatrix[ -]Flow|routine Flow/i;
export const isFlowRoutine = (prompt: string): boolean => flow.test(prompt);
export function routineNeededSkills(prompt: string, requires?: RoutineRequirements): string[] {
  const names = new Set(requires?.skills ?? []);
  if (isFlowRoutine(prompt)) { names.add("using-px-flow"); names.add("running-px-flow"); }
  for (const match of prompt.matchAll(/`([a-z][a-z0-9]*(?:-[a-z0-9]+)+)`/g)) {
    const context = prompt.slice(Math.max(0, match.index! - 65), match.index! + match[0].length + 65);
    if (/\bskills?\b/i.test(context)) names.add(match[1]!);
  }
  return [...names].slice(0, 40);
}
const clean = (value: unknown) => redactSecretsInText(value instanceof Error ? value.message : String(value)).slice(0, 500);
const ready = (kind: RoutineReadinessKind, detail?: string): RoutineReadinessCheck => ({ kind, ok: true, code: "ready", params: { kind }, line: `The ${kind} check has no known blocker. Run the routine when ready.`, ...(detail ? { detail } : {}) });
function boundedProbe(work: (signal: AbortSignal) => unknown, timeoutMs = ROUTINE_READINESS_PROBE_TIMEOUT_MS, cleanupMs = 0): Promise<Probe> {
  return new Promise((resolve) => {
    const controller = new AbortController();
    const timeout = "Readiness probe timed out. Try checking again.";
    let expired = false;
    let cleanup: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      expired = true;
      controller.abort();
      // Let Flow's finally close the shadow run and retain a known plan refusal.
      if (cleanupMs) cleanup = setTimeout(() => resolve({ error: timeout }), cleanupMs);
      else resolve({ error: timeout });
    }, timeoutMs);
    Promise.resolve().then(() => work(controller.signal)).then(value => resolve({ value }), error => resolve({ error: expired ? timeout : clean(error) })).finally(() => { clearTimeout(timer); clearTimeout(cleanup); });
  });
}
/** Bound checks at persistence boundaries as well as at probe creation. */
export function loadRoutineReadiness(value: unknown): RoutineReadinessCheck[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const codes = new Set(["engine_credits", "engine_limit", "engine_signed_out", "engine_org_account", "engine_artifacts", "skill_missing", "flow_plan", "mcp_missing", "perspicax_profile", "computer_offline", "trigger_unreachable", "ready", "probe_error"]);
  return value.slice(0, 100).filter((check): check is RoutineReadinessCheck => Boolean(check && kinds.includes(check.kind) && codes.has(check.code) && typeof check.ok === "boolean" && typeof check.line === "string")).map(check => ({
    kind: check.kind, ok: check.ok, code: check.code, line: clean(check.line),
    ...(typeof check.detail === "string" ? { detail: clean(check.detail) } : {}),
    ...(check.params && typeof check.params === "object" ? { params: Object.fromEntries(Object.entries(check.params).slice(0, 10).filter(([, value]) => typeof value === "string").map(([key, value]) => [key.slice(0, 100), clean(value).slice(0, check.code === "flow_plan" && key === "error" ? 350 : 100)])) } : {}),
  }));
}

/** Independent probes run together. Cache probe facts, never prompt inference or refusal decisions. */
export async function checkRoutineReadiness(routine: ReadinessRoutine, run: ReadinessRun, deps: RoutineReadinessDeps, mode: RoutineReadinessMode = "run"): Promise<RoutineReadinessResult> {
  try {
    const now = deps.now?.() ?? Date.now();
    const deadline = performance.now() + ROUTINE_READINESS_PROBE_TIMEOUT_MS;
    let memo = cache.get(deps);
    if (!memo) { memo = new Map(); cache.set(deps, memo); }
    const context = JSON.stringify([routine.botId, run.runAs ?? routine.runAs, run.runOn ?? routine.runOn, routine.requires?.computer, deps.cacheKey?.(routine, run)]);
    const needsFlow = isFlowRoutine(run.prompt ?? routine.prompt) || routine.requires?.skills?.some(skill => isFlowRoutine(skill));
    // A routine run never takes a Flow shadow probe first (2026-11-04, « Tout simplifier »): a routine called
    // by name runs. The shadow check stays on the explicit « Check routine » button only.
    const probeFlow = needsFlow && mode === "check";
    const probeTriggers = mode === "check" && Boolean(deps.triggers);
    const works = [deps.engine, deps.skills, deps.mcp, deps.perspicax, deps.computers, probeTriggers ? deps.triggers : undefined, probeFlow ? deps.flow : undefined] as const;
    const pending = works.map((work, i) => {
      if (!work) return Promise.resolve({} as Probe);
      // A routine's triggers are its own and a cheap local read: never shared
      // with another routine of the bot, never kept after a trigger changes.
      if (kinds[i] === "triggers") return boundedProbe(signal => work(routine, run, signal));
      const key = `${context}:${kinds[i]}${kinds[i] === "flow" ? JSON.stringify([routine.id, run.prompt ?? routine.prompt, routine.requires]) : ""}`;
      const old = memo!.get(key);
      if (old && now - old.at < ROUTINE_READINESS_CACHE_MS) return old.result;
      const result = kinds[i] === "flow"
        ? boundedProbe(signal => work(routine, run, signal), ROUTINE_FLOW_READINESS_TIMEOUT_MS - 1_500, 1_500)
        : boundedProbe(signal => work(routine, run, signal));
      memo!.set(key, { at: now, result });
      if (memo!.size > 2_000) memo!.delete(memo!.keys().next().value!);
      return result;
    });
    // Start failover discovery as soon as the primary is known, beside the other probes.
    const backupProbe = pending[0]!.then(probe => {
      const primary = probe.value as ReadinessEngine | undefined;
      if (probe.error || !primary || !deps.backup || !routineEngineRefusal(primary, now)) return {} as Probe;
      return boundedProbe(signal => deps.backup!(routine, run, primary, signal), Math.max(0, deadline - performance.now()));
    });
    const [probes, backup] = await Promise.all([Promise.all(pending), backupProbe]);
    // #3125: a probe taken before the sign-in facts loaded is never reused.
    if ((probes[0]?.value as ReadinessEngine | undefined)?.starting) memo.delete(`${context}:engine`);
    const checks: RoutineReadinessCheck[] = [];
    for (let i = 0; i < kinds.length; i++) {
      const kind = kinds[i]!;
      if (kind === "flow" && (!probeFlow || !deps.flow)) continue;
      // #4360: no organization, no organization connection to vouch for.
      if (kind === "perspicax" && !deps.perspicax) continue;
      const probe = probes[i]!;
      // A routine with no trigger of its own has nothing to say about triggers.
      if (kind === "triggers" && (!probeTriggers || (!probe.error && !(probe.value as ReadinessTrigger[] | undefined)?.length))) continue;
      const pack = kind === "skills" && needsFlow ? deps.flowSkills?.(routine, run) : undefined;
      if (pack) {
        // A Flow routine reads all its product skills from the active pack,
        // including skills absent from the local discovery inventory (#1945).
        checks.push(ready(kind, `Flow skills are served by the active Flow pack through Perspicax (organization install: ${clean(pack.installation)})`));
        continue;
      }
      if (probe.error) { checks.push({ kind, ok: mode === "run", code: "probe_error", params: { kind }, line: `The ${kind} check could not finish. Check the routine again.`, detail: probe.error }); continue; }
      const start = checks.length;
      if (kind === "engine") {
        const engine = probe.value as ReadinessEngine | undefined;
        if (engine) {
          const refusal = routineEngineRefusal(engine, now);
          const candidate = refusal && deps.backup ? backup.value as ReadinessEngine | undefined : undefined;
          const onBackup = Boolean(candidate && !routineEngineRefusal(candidate, now));
          // The artifact family belongs to the engine that will really run (the backup on failover).
          const runs = onBackup ? candidate! : engine;
          const artifactTool = (run.prompt ?? routine.prompt).match(/\b(ArtifactData|ArtifactComments|Artifact)\b/)?.[1];
          const cannotOfferArtifacts = (runs.driver !== undefined && runs.driver !== "claudeAgent") ||
            (runs.accessVia !== undefined && runs.accessVia !== "subscription" && runs.accessVia !== "server") ||
            (runs.accessVia !== "subscription" && runs.keyBacked === true);
          if (artifactTool && cannotOfferArtifacts) checks.push({ kind, ok: false, code: "engine_artifacts", params: { engine: runs.name, tool: artifactTool },
            line: `This routine needs ${artifactTool}, which ${runs.name} cannot offer with this account. Choose Claude with a claude.ai subscription sign-in for this bot; API keys and other engines do not provide claude.ai artifact tools.` });
          if (onBackup) {
            if (checks.length === start) {
              checks.push(ready(kind, `${engine.name} cannot run this turn; ${candidate!.name} is ready and will run it.`));
              if (mode === "run" && (refusal!.cause === "signed_out" || refusal!.cause === "credits")) {
                try { deps.fallback?.(routine, run, engine, candidate!, refusal!.cause); } catch { /* the run still starts on the backup */ }
              }
            }
            continue;
          }
          if (refusal?.cause === "signed_out" && engine.starting) {
            // #3125: not a sign-out. The scheduler retries the run (params.starting).
            checks.push({ kind, ok: false, code: "engine_signed_out", params: { engine: engine.name, starting: "true" }, line: `${engine.name}'s sign-in is still loading after a server start. The run is retried in a moment.` });
          } else if (refusal?.cause === "signed_out" && engine.orgAccount) {
            // D-20261207-043: the run waits for the bot's organization account, never on its owner's own
            checks.push({ kind, ok: false, code: "engine_org_account", params: { engine: engine.name, account: engine.orgAccount }, line: `${engine.orgAccount}, the organization's ${engine.name} account for this bot's routines, cannot serve now. The run waits for it and never uses its owner's own account; an admin signs it in again.` });
          } else if (refusal?.cause === "signed_out") {
            checks.push({ kind, ok: false, code: "engine_signed_out", params: { engine: engine.name }, line: `${engine.name} is signed out for this bot. Reconnect it in Settings > Model providers.`, ...(engine.detail ? { detail: clean(engine.detail) } : {}) });
          } else if (refusal) {
            const at = new Date(refusal.at).toISOString();
            const until = new Date(refusal.resetsAt ?? refusal.at + 30 * 60_000).toISOString();
            const human = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
            checks.push(refusal.cause === "credits"
              ? { kind, ok: false, code: "engine_credits", params: { engine: engine.name, at }, line: `${engine.name}'s account is out of credit (the provider refused at ${human(at)}). Add credit with the provider, or choose another engine for this bot.` }
              : { kind, ok: false, code: "engine_limit", params: { engine: engine.name, until, ...(engine.orgAccount ? { account: engine.orgAccount } : {}) }, line: `${engine.name} reached its usage limit until ${human(until)}. Wait for the reset, or choose another engine for this bot.` });
          }
        }
      } else if (kind === "skills") {
        const available = probe.value as string[] | undefined;
        if (available) for (const skill of routineNeededSkills(run.prompt ?? routine.prompt, routine.requires)) {
          if (!available.includes(skill)) checks.push({ kind, ok: false, code: "skill_missing", params: { skill }, line: `Skill \`${skill}\` is not among this bot's skills. Install its plugin for this bot (Connections > Sources) or assign the skill to it.` });
        }
      } else if (kind === "mcp") {
        const servers = probe.value as ReadinessMcp | undefined;
        if (servers) {
          const prompt = run.prompt ?? routine.prompt;
          const needed = new Set(routine.requires?.mcpServers ?? []);
          const prefixes = { ...Object.fromEntries(servers.known.map(name => [name, name])), ...servers.toolPrefixes };
          for (const [prefix, server] of Object.entries(prefixes)) {
            if (prompt.match(/[a-zA-Z][a-zA-Z0-9_-]*/g)?.some(word => word.startsWith(`${prefix}_`))) needed.add(server);
          }
          for (const server of [...needed].slice(0, 40)) if (!servers.enabled.includes(server)) checks.push({ kind, ok: false, code: "mcp_missing", params: { server }, line: `MCP server \`${server}\` is not connected for this bot. Connect it in the bot's Connections.` });
        }
      } else if (kind === "perspicax") {
        const connection = probe.value as { refused?: boolean; detail?: string } | undefined;
        if (connection?.refused) checks.push({ kind, ok: false, code: "perspicax_profile", params: { profile: "Perspicax" }, line: "Perspicax refused this person's account connection (401/403 invalid_token). Reconnect the account in Settings.", ...(connection.detail ? { detail: clean(connection.detail) } : {}) });
        else if (connection?.detail) checks.push(ready(kind, clean(connection.detail)));
      } else if (kind === "triggers") {
        for (const trigger of (probe.value as ReadinessTrigger[]).slice(0, 20)) if (!trigger.reachable) {
          checks.push({ kind, ok: false, code: "trigger_unreachable", params: { trigger: trigger.name, source: trigger.source },
            line: `The trigger \`${trigger.name}\` (${trigger.source}) only arrives through an organization server, so it never starts this routine here. Choose a schedule or another trigger.` });
        }
      } else if (kind === "flow") {
        const result = probe.value as ReadinessFlow | undefined;
        if (result?.error) {
          const step = clean(result.step ?? "plan");
          const error = clean(result.error);
          checks.push({ kind, ok: false, code: "flow_plan", params: { step, error }, line: `The Flow shadow check failed at ${step}: ${error}` });
        } else if (result?.catalogOnly) checks.push(ready(kind, "The account catalog is reachable. It lists no Flow runner, so no shadow plan ran."));
        else if (result?.live) checks.push({ ...ready(kind, "A run is live, plan not checked."), params: { kind, live: "true" } });
      } else {
        const computers = probe.value as ReadinessComputer[] | undefined;
        const prompt = (run.prompt ?? routine.prompt).toLowerCase();
        const anyOnline = computers?.some(computer => computer.online === true);
        const explicitlySelected = computers?.some(computer => computer.needed);
        for (const computer of computers ?? []) if (computer.online === false && (computer.needed || prompt.includes(computer.name.toLowerCase()) || (routine.requires?.computer && !anyOnline && !explicitlySelected))) {
          checks.push({ kind, ok: false, code: "computer_offline", params: { computer: computer.name }, line: computer.detail ? clean(computer.detail) : `This bot's computer \`${computer.name}\` is offline. Turn it on, or let the routine run without it.` });
        }
      }
      if (checks.length === start) checks.push(ready(kind));
    }
    const bounded = checks.sort((a, b) => Number(a.ok) - Number(b.ok)).slice(0, 100).map(check => ({ ...check,
      line: clean(check.line), ...(check.params ? { params: Object.fromEntries(Object.entries(check.params).map(([key, value]) => [key, clean(value).slice(0, check.code === "flow_plan" && key === "error" ? 350 : 100)])) } : {}),
    }));
    return { ok: bounded.every(check => check.ok), checks: bounded };
  } catch (error) {
    return { ok: mode === "run", checks: [{ kind: "engine", ok: mode === "run", code: "probe_error", params: { kind: "engine" }, line: "The readiness check could not finish. Check the routine again.", detail: clean(error) }] };
  }
}
