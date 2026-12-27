// Composer modes (#4900, #5088): Fast, Expert and Heavy each map, every turn,
// to the best models this person can use. The owner's rules, verbatim: choose
// automatically the best models available for the interface; in Expert,
// prioritize the best model of each provider; when there is only one, take the
// strongest one with agents, as Grok does.
//
// The ranking stays the one Auto uses (model-auto.ts: TIER_TABLE per family,
// the catalogue's facts, ENGINE_ORDER); this module only adds what a mode
// needs on top of it:
//   - the best model of EACH provider (an engine that serves several vendors,
//     pi or OpenCode, is split by vendor first), then the providers ranked
//     against each other by what the catalogue says a model costs, the one
//     measure that compares a Claude, an OpenAI and a Grok model.
// D-20261119-027: a mode never picks a local or unranked row; only catalogue-
// ranked models. Locals stay in All models for a hand pick. Pure: the engines,
// their rows and the catalogue are passed in, as for Auto.
import type { EffortLevel, ModelSelection } from "../../shared/model-selection.ts";
import type { ModeModelChoice } from "../../shared/mode-models.ts";
import { effortAcceptedByEngine } from "../../shared/ultracode-effort.ts";
import { modelNativeEffortLevels } from "../../shared/model-capabilities.ts";
import type { AutoTaskClass } from "../../shared/auto-model.ts";
import {
  FORCED_MODEL_MODES, HEAVY_MAX_AGENTS,
  type ForcedModelMode, type ModeModel, type ModeResolution, type ModelMode,
} from "../../shared/model-mode.ts";
import { providerOfModel } from "../../shared/model-provider.ts";
import {
  ENGINE_ORDER, candidatePrice, modelForTier, newestFirst, orderEngines, pickFast, pickOrchestrationModel,
  type AutoChainEntry, type AutoEngine, type AutoPick, type AutoRequest, type Candidate, type Tier,
} from "./model-auto.ts";

/** The tier each mode reads in TIER_TABLE (Heavy's Leader is the Expert pick). */
export const MODE_TIER: Readonly<Record<ForcedModelMode, Tier>> = { fast: "fast", expert: "top", heavy: "top" };

/** The reasoning level each mode asks for, best first: the first one the
 * engine offers. */
const MODE_EFFORT: Readonly<Record<ForcedModelMode, readonly EffortLevel[]>> = {
  fast: ["low", "medium"],
  expert: ["high", "xhigh", "medium"],
  heavy: ["high", "xhigh", "medium"],
};

/** Heavy's agents think a step lighter than the Leader, so the team answers in seconds. */
const AGENT_EFFORT: readonly EffortLevel[] = ["medium", "high", "low"];

export function effortForMode(wanted: readonly EffortLevel[], levels: readonly EffortLevel[] | undefined): EffortLevel | undefined {
  return wanted.find((level) => effortAcceptedByEngine(level, levels ?? []));
}

/** The level plain Auto asks for, by the kind of work (#5658). */
const WORK_EFFORT: Readonly<Record<AutoTaskClass, readonly EffortLevel[]>> = {
  quick: ["low", "medium"],
  general: ["medium"],
  automation: ["medium"],
  "long-reading": ["medium"],
  "large-context": ["medium"],
  vision: ["medium"],
  coding: ["high", "xhigh", "medium"],
  reasoning: ["high", "xhigh", "medium"],
};

/** The effort plain Auto gives one piece of work on the model it picked, among
 * the levels that model takes. None for a model of the person's own that
 * announces no level: a strict server refuses a field it does not know. None
 * on Grok Build either: its level is a launch argument, and one that changed
 * from turn to turn would relaunch the engine. */
export function effortForWork(taskClass: AutoTaskClass, engine: AutoEngine, model: string): EffortLevel | undefined {
  if (engine.driverKind === "grokAgent") return undefined;
  const row = [...engine.models.options, ...(engine.unranked ?? [])].find((option) => option.id === model);
  if (!row || (!row.effortLevels && (row.local || row.localNetwork || row.custom))) return undefined;
  return effortForMode(WORK_EFFORT[taskClass], modelNativeEffortLevels(row, engine.effortLevels));
}

/** One model a mode may run, with the provider it belongs to. */
export interface Contender {
  engine: AutoEngine;
  id: string;
  label: string;
  providerId: string;
  /** The catalogue ranked it; absent for a local or server row. */
  candidate?: Candidate;
  /** A row's size in billions of parameters, read from its name (local rows only). */
  size?: { total?: number; active?: number; context: number };
}

// ── the best model of each provider ──────────────────────────────────────

type Row = AutoEngine["models"]["options"][number];

function providerIdOf(engine: AutoEngine, row: { id: string; custom?: boolean }): string {
  return providerOfModel(engine, { id: row.id, ...(row.custom ? { custom: true } : {}) }).id;
}

/** An engine's rows, one slice per provider they belong to. */
function sliceByProvider(engine: AutoEngine, rows: readonly Row[], custom: boolean): Array<{ providerId: string; engine: AutoEngine; rows: Row[] }> {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const id = providerIdOf(engine, { id: row.id, custom });
    groups.set(id, [...(groups.get(id) ?? []), row]);
  }
  return [...groups].map(([providerId, list]) => ({ providerId, engine: { ...engine, models: { ...engine.models, options: list } }, rows: list }));
}

/** Parameters in billions, read from the name of a local row ("Qwen3.5-122B-A10B":
 * 122 in all, 10 active). Rows that say nothing keep only their context. */
export function localSize(row: { id: string; label: string; contextWindow?: number }): NonNullable<Contender["size"]> {
  const text = `${row.id} ${row.label}`.toLowerCase();
  const active = /(?<![a-z0-9.])a(\d+(?:\.\d+)?)b(?![a-z])/.exec(text);
  const totals = [...text.matchAll(/(?<![a-z0-9.])(\d+(?:\.\d+)?)b(?![a-z])/g)].map((match) => Number(match[1]));
  return {
    ...(totals.length ? { total: Math.max(...totals) } : {}),
    ...(active ? { active: Number(active[1]) } : {}),
    context: row.contextWindow ?? 0,
  };
}

const engineRank = (engine: AutoEngine, baseInstanceId: string): number => {
  if (engine.instanceId === baseInstanceId) return -1;
  const index = ENGINE_ORDER.indexOf(engine.driverKind);
  return index >= 0 ? index : ENGINE_ORDER.length;
};

/** The best catalogue-ranked model of each provider for one tier.
 * D-20261119-027: unranked local or server rows never enter a mode pick.
 * Unordered between providers. */
export function bestPerProvider(request: AutoRequest, tier: Tier): Contender[] {
  const skip = request.skip ?? [];
  const engines = orderEngines(request.engines, request.base.instanceId);
  const ranked = new Map<string, Contender>();
  for (const engine of engines) {
    for (const slice of sliceByProvider(engine, engine.models.options, false)) {
      const candidate = modelForTier(slice.engine, tier, request.catalog, skip);
      // engines come in the bot's own first, then ENGINE_ORDER: the first one of a provider stays
      if (candidate && !ranked.has(slice.providerId)) {
        ranked.set(slice.providerId, { engine, id: candidate.id, label: candidate.label, providerId: slice.providerId, candidate });
      }
    }
  }
  return [...ranked.values()];
}

// ── ranking the providers against each other ─────────────────────────────

/** Strongest first: what the catalogue says the model costs, then how new it
 * is, then the engine order. */
function strongerFirst(base: string): (a: Contender, b: Contender) => number {
  return (a, b) => {
    if (a.candidate && b.candidate) {
      return candidatePrice(b.candidate) - candidatePrice(a.candidate) || newestFirst(a.candidate, b.candidate)
        || engineRank(a.engine, base) - engineRank(b.engine, base);
    }
    return engineRank(a.engine, base) - engineRank(b.engine, base) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  };
}

/** Quickest first: the cheapest model of the fast tier (a smaller model costs less and answers sooner). */
function fasterFirst(base: string): (a: Contender, b: Contender) => number {
  const price = (c: Contender) => (c.candidate ? candidatePrice(c.candidate) || Number.POSITIVE_INFINITY : Number.POSITIVE_INFINITY);
  return (a, b) => {
    if (!a.candidate || !b.candidate) {
      return engineRank(a.engine, base) - engineRank(b.engine, base) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    }
    const left = price(a);
    const right = price(b);
    if (left !== right) return left < right ? -1 : 1;
    return engineRank(a.engine, base) - engineRank(b.engine, base) || newestFirst(a.candidate, b.candidate);
  };
}

/** The providers' best models for a mode, the one that answers first. */
export function rankForMode(request: AutoRequest, mode: ForcedModelMode): Contender[] {
  const base = request.base.instanceId;
  const order = mode === "fast" ? fasterFirst(base) : strongerFirst(base);
  return bestPerProvider(request, MODE_TIER[mode]).toSorted(order);
}

// ── Heavy: the team ──────────────────────────────────────────────────────

const toModel = (contender: Contender): ModeModel => ({
  instanceId: contender.engine.instanceId, model: contender.id, engineLabel: contender.engine.displayName, modelLabel: contender.label,
});

/** Heavy's seats (#5089, owner 2026-11-19: "when the person has several
 * subscriptions or accounts, the experts take different ones, and different
 * models of the same provider"): every account (an engine instance) the
 * person can use gives its strongest model, then its second strongest; the
 * accounts' first seats come first, strongest first, then the second
 * models. At most HEAVY_MAX_AGENTS seats. Only this person's engines are
 * here (autoEnginesFor), and an account at its usage limit is already out
 * of the request (limit failover, #5031). The leader (the turn itself, on
 * Expert's pick) chooses how many experts sit (server/heavy-team.ts
 * assignSeats); with one seat they share it. D-20261119-027: nothing
 * ranked means empty seats (locals are never a Heavy fallback). */
export function heavySeats(request: AutoRequest): ModeModel[] {
  const base = request.base.instanceId;
  const skip = request.skip ?? [];
  const firsts: Contender[] = [];
  const seconds: Contender[] = [];
  for (const engine of orderEngines(request.engines, base)) {
    for (const slice of sliceByProvider(engine, engine.models.options, false)) {
      const first = modelForTier(slice.engine, "top", request.catalog, skip);
      if (!first) continue;
      firsts.push({ engine, id: first.id, label: first.label, providerId: slice.providerId, candidate: first });
      const second = modelForTier(slice.engine, "top", request.catalog, [...skip, { instanceId: engine.instanceId, model: first.id }]);
      if (second && second.id !== first.id) seconds.push({ engine, id: second.id, label: second.label, providerId: slice.providerId, candidate: second });
    }
  }
  const order = strongerFirst(base);
  const seats = [...firsts.toSorted(order), ...seconds.toSorted(order)];
  const seen = new Set<string>();
  return seats.filter((seat) => {
    const key = `${seat.engine.instanceId}\u0000${seat.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, HEAVY_MAX_AGENTS).map(toModel);
}

// ── the person's own modes (M-20261125-074, shared/mode-models.ts) ───────

/** The model a person chose, when it can run this turn: its engine is among
 * theirs, offers the model, and no refusal took it out. Null otherwise (the
 * mode then runs what it resolves by itself; the choice is kept). */
function usableChoice(request: AutoRequest, choice: Pick<ModeModelChoice, "instanceId" | "model"> | undefined): { engine: AutoEngine; row: Row } | null {
  if (!choice) return null;
  const engine = request.engines.find((candidate) => candidate.instanceId === choice.instanceId);
  const row = engine?.models.options.find((option) => option.id === choice.model);
  if (!engine || !row) return null;
  if ((request.skip ?? []).some((entry) => entry.instanceId === choice.instanceId && entry.model === choice.model)) return null;
  return { engine, row };
}

/** Heavy's experts as the person chose them, those that can run, in their order. */
function chosenSeats(request: AutoRequest): ModeModel[] {
  const seats: ModeModel[] = [];
  for (const choice of request.modeModels?.heavy ?? []) {
    const usable = usableChoice(request, choice);
    if (usable) seats.push({ instanceId: usable.engine.instanceId, model: usable.row.id, engineLabel: usable.engine.displayName, modelLabel: usable.row.label });
  }
  return seats.slice(0, HEAVY_MAX_AGENTS);
}

// ── Auto takes Heavy on a big or risky task (D-20261119-086) ─────────────

/** A request that could cost something hard to undo: the person's data,
 * money, security, a production system. English and French. */
const RISKY = new RegExp([
  "delete", "drop (the )?(table|database)", "wipe", "purge", "rm -rf", "irreversible", "migrat\\w*", "production", "\\bprod\\b", "deploy\\w*",
  "release", "rollback", "security", "vulnerab\\w*", "credentials?", "passwords?", "secrets?", "firewall", "payments?", "invoices?", "billing",
  "contracts?", "legal", "compliance", "database schema", "architecture",
  "supprim\\w*", "efface[rz]?", "irréversible", "migr\\w*", "déplo\\w*", "sécurité", "mots? de passe", "pare-feu", "paiements?", "factur\\w*",
  "contrats?", "juridique", "conformité", "base de données",
].map((word) => `(?:^|[^\\p{L}])${word}(?![\\p{L}])`).join("|"), "iu");

/** How long or how many parts make a big task. */
const BIG_CHARS = 1_500;
const BIG_ITEMS = 6;

/** D-20261119-086: whether plain Auto takes Heavy for this request, and why
 * (it says so in one line in the conversation). Null for an ordinary one. */
export function heavyWorthy(text: string): "big" | "risky" | null {
  const body = text.trim();
  if (!body) return null;
  if (RISKY.test(body)) return "risky";
  const items = body.split("\n").filter((line) => /^\s*(?:[-*•]|\d+[.)])\s+\S/.test(line)).length;
  return body.length >= BIG_CHARS || items >= BIG_ITEMS ? "big" : null;
}

// ── the pick ─────────────────────────────────────────────────────────────

/** The turn's model for a mode, as an Auto pick (so a refusal climbs the same
 * chain), or null when no model is usable (the caller falls back on Auto). */
export function pickModeModel(request: AutoRequest, mode: ForcedModelMode): AutoPick | null {
  const usual = pickUsualModeModel(request, mode);
  // the person's own experts sit in Heavy; the leader stays the mode's
  if (mode === "heavy") {
    const seats = chosenSeats(request);
    return usual && seats.length ? { ...usual, team: seats } : usual;
  }
  if (mode !== "fast" && mode !== "expert") return usual;
  const choice = request.modeModels?.[mode];
  const chosen = usableChoice(request, choice);
  if (!choice || !chosen) return usual;
  const { engine, row } = chosen;
  const selection: ModelSelection = { instanceId: engine.instanceId, model: row.id };
  // the level the person chose where the engine takes it, else the mode's own
  const effort = choice.effort && effortAcceptedByEngine(choice.effort, engine.effortLevels ?? []) ? choice.effort : effortForMode(MODE_EFFORT[mode], engine.effortLevels);
  if (effort) selection.effort = effort;
  const first: AutoChainEntry = { instanceId: engine.instanceId, model: row.id };
  const own = request.engines.find((candidate) => candidate.instanceId === request.base.instanceId);
  return {
    role: "orchestration",
    selection,
    engineLabel: engine.displayName,
    modelLabel: row.label,
    tier: MODE_TIER[mode],
    reason: "mode",
    mode,
    ...(engine.via ? { via: engine.via } : {}),
    ...(engine.instanceId !== request.base.instanceId ? { fromEngineLabel: own?.displayName ?? request.base.instanceId } : {}),
    // a refusal climbs to what the mode runs by itself
    chain: [first, ...(usual?.chain ?? []).filter((entry) => !(entry.instanceId === first.instanceId && entry.model === first.model))],
  };
}

/** What a mode runs by itself, with nothing chosen by the person. */
function pickUsualModeModel(request: AutoRequest, mode: ForcedModelMode): AutoPick | null {
  const { base } = request;
  // the person's own fast model (#1209) leads Fast, wherever it runs
  if (mode === "fast") {
    const own = pickFast(request, "orchestration", "fast");
    if (own) {
      const engine = request.engines.find((candidate) => candidate.instanceId === own.selection.instanceId);
      const effort = effortForMode(MODE_EFFORT.fast, engine?.effortLevels);
      return { ...own, reason: "mode", mode, selection: { ...own.selection, ...(effort ? { effort } : {}) } };
    }
  }
  const ranked = rankForMode(request, mode);
  const first = ranked[0];
  if (!first) return null;
  const selection: ModelSelection = { instanceId: first.engine.instanceId, model: first.id };
  const effort = effortForMode(MODE_EFFORT[mode], first.engine.effortLevels);
  if (effort) selection.effort = effort;
  // no level of the mode's own: the person's (the menu's Reasoning row), where the engine takes it
  else if (first.engine.instanceId === base.instanceId && base.effort && effortAcceptedByEngine(base.effort, first.engine.effortLevels ?? [])) selection.effort = base.effort;
  const own = request.engines.find((engine) => engine.instanceId === base.instanceId);
  const chain: AutoChainEntry[] = ranked.slice(0, 3).map((contender) => ({ instanceId: contender.engine.instanceId, model: contender.id }));
  const baseEntry: AutoChainEntry = { instanceId: base.instanceId, model: base.model };
  const baseUsable = Boolean(own?.models.options.some((option) => option.id === base.model));
  if (baseUsable && !chain.some((entry) => entry.instanceId === baseEntry.instanceId && entry.model === baseEntry.model)) chain.push(baseEntry);
  return {
    role: "orchestration",
    selection,
    engineLabel: first.engine.displayName,
    modelLabel: first.label,
    tier: MODE_TIER[mode],
    reason: "mode",
    mode,
    ...(first.engine.via ? { via: first.engine.via } : {}),
    ...(first.engine.instanceId !== base.instanceId ? { fromEngineLabel: own?.displayName ?? base.instanceId } : {}),
    chain,
    ...(mode === "heavy" ? { team: heavySeats(request) } : {}),
  };
}

/** The effort Heavy's agents run at on their engine. */
export function agentEffort(engine: Pick<AutoEngine, "effortLevels"> | undefined): EffortLevel | undefined {
  return effortForMode(AGENT_EFFORT, engine?.effortLevels);
}

/** What every mode would run for this person now (the picker's tooltips). */
export function resolveModes(request: AutoRequest): Record<ModelMode, ModeResolution> {
  const asModel = (pick: AutoPick): ModeModel => ({ instanceId: pick.selection.instanceId, model: pick.selection.model, engineLabel: pick.engineLabel, modelLabel: pick.modelLabel });
  const auto = pickOrchestrationModel(request);
  const out: Partial<Record<ModelMode, ModeResolution>> = {
    auto: { mode: "auto", pick: auto.reason === "base" && !auto.chain.length ? null : asModel(auto) },
  };
  for (const mode of FORCED_MODEL_MODES) {
    const pick = pickModeModel(request, mode);
    out[mode] = pick
      ? { mode, pick: asModel(pick), ...(pick.selection.effort ? { effort: pick.selection.effort } : {}), ...(pick.team ? { team: pick.team } : {}) }
      : { mode, pick: null };
  }
  return out as Record<ModelMode, ModeResolution>;
}

/** M-20261126-101: what the menu's preview says of each mode while every
 * account the person could use is at its usage limit: no model is named,
 * only when the first account is expected back (the level a mode asks for
 * stays, the chip shows it). */
export function modesAtLimit(modes: Record<ModelMode, ModeResolution>, until: number | null): Record<ModelMode, ModeResolution> {
  const out: Partial<Record<ModelMode, ModeResolution>> = {};
  for (const [mode, resolution] of Object.entries(modes) as Array<[ModelMode, ModeResolution]>) {
    out[mode] = { mode, pick: null, ...(resolution.effort ? { effort: resolution.effort } : {}), limited: { until } };
  }
  return out as Record<ModelMode, ModeResolution>;
}
