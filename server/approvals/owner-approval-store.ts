// The owners' approval rules, on disk (owner-approvals.json, mode 0600).
// Spec: docs/superpowers/specs/2026-10-14-bot-owner-permissions.md.
//
// Rules are a person's own: every read and write names the person, and a
// rule of one person is never returned to or changed by another.
// 2026-10-26 (one approval level): the bots' permission modes kept here
// are read once (legacyModes) to carry them into the approval level
// (approval-level-migration.ts), then dropped (dropLegacyModes).

import { approvalRulesSaved } from "../approvals/antigravity-auto.ts";
import { PERSON_APPROVAL_MODES, type PersonApprovalMode } from "../../shared/approval-mode.ts";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

import { writeFileAtomic } from "../atomic.ts";
import type { LegacyPermissionMode } from "./approval-level-migration.ts";
import {
  MAX_EXACT_VALUE,
  normalizeRuleTool,
  RULE_BEHAVIORS,
  RULE_SITUATIONS,
  type DestructiveKind,
  type OwnerRule,
  type RuleBehavior,
  type RuleScope,
  type RuleSituation,
} from "./owner-approval.ts";

export const MAX_RULES_PER_OWNER = 2_000;
const MAX_DESCRIPTION = 500;

const ruleSchema = z.object({
  id: z.string().min(1).max(64),
  ownerId: z.string().min(1).max(200),
  botId: z.string().min(1).max(200).nullable(),
  tool: z.string().min(1).max(300),
  // an exact command or path is kept whole (owner-approval.ts EXACT_KEYS)
  scope: z.record(z.string().max(40), z.string().max(MAX_EXACT_VALUE)),
  destructive: z.enum(["delete", "bulk", "external-message"]).optional(),
  behavior: z.enum(RULE_BEHAVIORS),
  description: z.string().max(MAX_DESCRIPTION),
  createsRoutine: z.boolean().optional(),
  from: z.enum(RULE_SITUATIONS).optional(),
  manual: z.literal(true).optional(),
  outside: z.literal(true).optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const modeSchema = z.object({
  mode: z.enum(["approval", "auto", "bypass"]),
  ownerId: z.string().min(1).max(200),
  at: z.number(),
});

const fileSchema = z.object({
  version: z.literal(1),
  rules: z.array(ruleSchema),
  /** Legacy (before 2026-10-26): read once by the migration, then emptied. */
  modes: z.record(z.string(), modeSchema).default({}),
  defaults: z.record(z.string(), z.enum(PERSON_APPROVAL_MODES)).default({}),
});

type FileShape = z.infer<typeof fileSchema>;

export interface NewRule {
  ownerId: string;
  botId: string | null;
  tool: string;
  scope: RuleScope;
  destructive?: DestructiveKind;
  behavior: RuleBehavior;
  description: string;
  createsRoutine?: boolean;
  /** owner-approval.ts OwnerRule.from */
  from?: RuleSituation;
  manual?: true;
  /** owner-approval.ts OwnerRule.outside; an existing rule keeps its own. */
  outside?: true;
}

export interface RulePatch {
  behavior?: RuleBehavior;
  description?: string;
  botId?: string | null;
  /** true clears the scope: any target. */
  anyTarget?: boolean;
  /** Whether it also answers requests that come by email or by text. */
  outside?: boolean;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export class OwnerApprovalStore {
  private data: FileShape = { version: 1, rules: [], modes: {}, defaults: {} };
  private unreadable = false;

  private readonly file: string;
  private readonly now: () => number;

  constructor(file: string, now: () => number = Date.now) {
    this.file = file;
    this.now = now;
    this.load();
  }

  private load(): void {
    let raw: string;
    try {
      raw = readFileSync(this.file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") this.unreadable = true;
      return;
    }
    try {
      this.data = fileSchema.parse(JSON.parse(raw));
      // Older exact choices only kept the generated action in their original
      // English or French label. Never infer it from an edited description.
      for (const rule of this.data.rules) {
        if (rule.tool === "sagax:routine" && rule.from === "unproven" && rule.createsRoutine === undefined) {
          rule.createsRoutine = rule.createdAt === rule.updatedAt && /^(?:Create the routine “|Créer la routine « |Create routines(?: for |:| :))/.test(rule.description);
        }
      }
    } catch {
      // never overwrite a file this process could not read
      this.unreadable = true;
      console.error("[owner-approvals] owner-approvals.json could not be read; rules and modes are ignored until it is repaired.");
    }
  }

  private save(data = this.data): void {
    if (this.unreadable) throw Object.assign(new Error("Saved approval rules could not be read. Repair owner-approvals.json first."), { status: 503 });
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileAtomic(this.file, JSON.stringify(data, null, 2), { mode: 0o600 });
    approvalRulesSaved();
  }

  /** One person's rules, optionally only those that can apply to one bot. */
  rulesOf(ownerId: string, botId?: string): OwnerRule[] {
    return this.data.rules.filter((rule) => same(rule.ownerId, ownerId) && (botId === undefined || rule.botId === null || rule.botId === botId));
  }

  /** 2026-10-19: the allow rules saved on an admin's card of this bot
   * (`from: "admin"`), whoever saved them; the caller checks each person's
   * right again at each use. */
  adminRulesForBot(botId: string): OwnerRule[] {
    return this.data.rules.filter((rule) => rule.botId === botId && rule.from === "admin" && rule.behavior === "allow").map((rule) => ({ ...rule }));
  }

  /** 2026-10-21: one rule saved on an admin's card, by its id, whoever
   * saved it (the bot's owner and an admin may remove it). */
  adminRuleById(id: string): OwnerRule | undefined {
    const rule = this.data.rules.find((row) => row.id === id && row.from === "admin" && row.botId !== null);
    return rule ? { ...rule } : undefined;
  }

  defaultMode(ownerId: string): PersonApprovalMode | undefined {
    const key = ownerId.toLowerCase();
    return Object.hasOwn(this.data.defaults, key) ? this.data.defaults[key] : undefined;
  }

  setDefaultMode(ownerId: string, mode: PersonApprovalMode | null): void {
    const key = ownerId.toLowerCase();
    const defaults = mode === null ? { ...this.data.defaults } : { ...this.data.defaults, [key]: mode };
    if (mode === null) delete defaults[key];
    const data = { ...this.data, defaults };
    this.save(data);
    this.data = data;
  }

  matchingRule(input: NewRule): OwnerRule | undefined {
    return this.findMatchingRule(input, this.data.rules);
  }

  private findMatchingRule(input: NewRule, rules: OwnerRule[]): OwnerRule | undefined {
    const keys = Object.keys(input.scope);
    return rules.find(rule => same(rule.ownerId, input.ownerId) &&
      rule.botId === input.botId && normalizeRuleTool(rule.tool) === normalizeRuleTool(input.tool)
      && rule.destructive === input.destructive && rule.from === input.from
      && Object.keys(rule.scope).length === keys.length
      && keys.every(key => Object.hasOwn(rule.scope, key) && rule.scope[key] === input.scope[key]));
  }

  /** Save a rule for this person. The same tool, scope, kind and bot
   * replaces its behavior instead of adding a second row. */
  add(input: NewRule): OwnerRule {
    return this.addMany([input])[0]!;
  }

  /** Commit all exact rules from one review together, including replacements. */
  addMany(inputs: NewRule[]): OwnerRule[] {
    const rules = [...this.data.rules];
    const saved = inputs.map(input => this.prepareRule(input, rules));
    const data = { ...this.data, rules };
    this.save(data);
    this.data = data;
    return saved;
  }

  private prepareRule(input: NewRule, rules: OwnerRule[]): OwnerRule {
    const at = this.now();
    // never cut a scope short: a dropped key would make the rule wider
    if (Object.keys(input.scope).length > 16) throw Object.assign(new Error("This rule's scope is too large to keep."), { status: 409 });
    const scope = { ...input.scope };
    const tool = normalizeRuleTool(input.tool);
    const existing = this.findMatchingRule(input, rules);
    if (!existing && rules.filter(rule => same(rule.ownerId, input.ownerId)).length >= MAX_RULES_PER_OWNER) {
      throw Object.assign(new Error(`At most ${MAX_RULES_PER_OWNER} rules per person.`), { status: 409 });
    }
    const rule: OwnerRule = {
      id: existing?.id ?? `rule_${randomUUID()}`,
      ownerId: input.ownerId,
      botId: input.botId,
      tool,
      scope,
      ...(input.destructive ? { destructive: input.destructive } : {}),
      behavior: input.behavior,
      description: input.description.slice(0, MAX_DESCRIPTION),
      ...(input.createsRoutine === undefined ? {} : { createsRoutine: input.createsRoutine }),
      ...(input.from ? { from: input.from } : {}),
      ...(input.manual ? { manual: true as const } : {}),
      // said on the rule, so saving it again from a card does not take it back
      ...(input.behavior === "allow" && (input.outside || existing?.outside) ? { outside: true as const } : {}),
      createdAt: existing?.createdAt ?? at,
      updatedAt: at,
    };
    if (existing) rules[rules.indexOf(existing)] = rule;
    else rules.push(rule);
    return { ...rule };
  }

  /** Change one of this person's rules; null when it is not theirs. */
  update(ownerId: string, id: string, patch: RulePatch): OwnerRule | null {
    const current = this.data.rules.find((row) => row.id === id && same(row.ownerId, ownerId));
    if (!current) return null;
    const rule = { ...current, updatedAt: this.now() };
    if (patch.behavior) rule.behavior = patch.behavior;
    if (patch.description !== undefined) rule.description = patch.description.trim().slice(0, MAX_DESCRIPTION) || rule.description;
    if (patch.botId !== undefined) rule.botId = patch.botId;
    if (patch.anyTarget) rule.scope = {};
    if (patch.outside !== undefined) rule.outside = patch.outside || undefined;
    // only an Always allow says it; another behavior answers everywhere already
    if (rule.behavior !== "allow" || !rule.outside) delete rule.outside;
    const data = { ...this.data, rules: this.data.rules.map(row => row === current ? rule : row) };
    this.save(data);
    this.data = data;
    return { ...rule };
  }

  /** Remove one of this person's rules; false when it is not theirs. */
  remove(ownerId: string, id: string): boolean {
    const rules = this.data.rules.filter((row) => !(row.id === id && same(row.ownerId, ownerId)));
    if (rules.length === this.data.rules.length) return false;
    const data = { ...this.data, rules };
    this.save(data);
    this.data = data;
    return true;
  }

  /** The permission modes saved before 2026-10-26, by bot. */
  legacyModes(): Record<string, { mode: LegacyPermissionMode; ownerId: string }> {
    return Object.fromEntries(Object.entries(this.data.modes).map(([botId, row]) => [botId, { mode: row.mode, ownerId: row.ownerId }]));
  }

  /** Forget the legacy modes once they are carried into the levels. */
  dropLegacyModes(): void {
    if (!Object.keys(this.data.modes).length) return;
    this.data.modes = {};
    this.save();
  }

  /** A deleted bot leaves no mode and no rule of its own behind. */
  /** Account deletion: their saved rules, modes and default. */
  forgetPerson(ownerId: string): void {
    const who = ownerId.trim().toLowerCase();
    const theirs = (id: string) => id.trim().toLowerCase() === who;
    const rules = this.data.rules.filter((rule) => !theirs(rule.ownerId));
    const modes = Object.fromEntries(Object.entries(this.data.modes).filter(([, mode]) => !theirs(mode.ownerId)));
    const defaults = Object.fromEntries(Object.entries(this.data.defaults).filter(([owner]) => !theirs(owner)));
    if (rules.length === this.data.rules.length && Object.keys(modes).length === Object.keys(this.data.modes).length
      && Object.keys(defaults).length === Object.keys(this.data.defaults).length) return;
    // the store's own copy too: the next save writes that copy
    const data = { ...this.data, rules, modes, defaults };
    this.save(data);
    this.data = data;
  }

  forgetBot(botId: string): void {
    const before = this.data.rules.length;
    this.data.rules = this.data.rules.filter((rule) => rule.botId !== botId);
    const hadMode = Object.hasOwn(this.data.modes, botId);
    delete this.data.modes[botId];
    if (hadMode || before !== this.data.rules.length) {
      try {
        this.save();
      } catch {
        // an unreadable file keeps what it has
      }
    }
  }
}
