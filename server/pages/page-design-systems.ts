// Each person's own design systems (#2717), kept apart from the page index
// the way the page store kept them (published-pages-design-systems.json).
import { readFileSync } from "node:fs";

import { writeFileAtomic } from "../atomic.ts";
import { applyDesignSystem, BUILTIN_DESIGN_SYSTEMS, DEFAULT_DESIGN_SYSTEM, DESIGN_SYSTEM_LIMITS, findDesignSystem, ownDesignSystemId, parseDesignTokens, type DesignSystem } from "../../src/lib/design-systems.ts";
import type { PageError } from "./page-record-types.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function refuse(code: string, error: string): PageError {
  return { ok: false, status: 400, error, code };
}

function keyOf(owner: string | undefined): string {
  return (owner ?? "").toLowerCase();
}

export class PageDesignSystems {
  private readonly file: string;

  constructor(file: string) {
    this.file = file;
  }

  /** A person's own design systems (#2717), newest first. An unreadable
   * file reads as none: they are rebuilt by the bot from the person's code. */
  own(owner: string | undefined): DesignSystem[] {
    return this.all()[keyOf(owner)] ?? [];
  }

  /** The built-in systems, then the person's own. */
  list(owner: string | undefined): DesignSystem[] {
    return [...BUILTIN_DESIGN_SYSTEMS, ...this.own(owner)];
  }

  /** Keep a person's own system (taken from their code): same name, same
   * id, replaced. Null when no token is usable. */
  save(owner: string | undefined, name: string, tokens: unknown): DesignSystem | null {
    const clean = parseDesignTokens(tokens);
    const label = name.replace(/\s+/g, " ").trim().slice(0, DESIGN_SYSTEM_LIMITS.name);
    if (!clean || !label) return null;
    const system: DesignSystem = { id: ownDesignSystemId(label), name: label, tokens: clean };
    const key = keyOf(owner);
    const all = { ...this.all() };
    all[key] = [system, ...(all[key] ?? []).filter((entry) => entry.id !== system.id)].slice(0, DESIGN_SYSTEM_LIMITS.systemsPerOwner);
    writeFileAtomic(this.file, JSON.stringify({ version: 1, systems: all }), { mode: 0o600 });
    return system;
  }

  /** Forget one of the person's own systems. */
  delete(owner: string | undefined, id: string): boolean {
    const key = keyOf(owner);
    const all = { ...this.all() };
    const before = all[key] ?? [];
    const after = before.filter((entry) => entry.id !== id);
    if (after.length === before.length) return false;
    all[key] = after;
    writeFileAtomic(this.file, JSON.stringify({ version: 1, systems: all }), { mode: 0o600 });
    return true;
  }

  /** Account deletion: all of one person's own systems. */
  forgetPerson(owner: string): void {
    const key = keyOf(owner);
    const all = { ...this.all() };
    if (!(key in all)) return;
    delete all[key];
    writeFileAtomic(this.file, JSON.stringify({ version: 1, systems: all }), { mode: 0o600 });
  }

  /** A design's content with its system: the one named, else the person's
   * tokens saved under that name (or "My design system"), else the one it
   * already carries, else Sagax. */
  content(owner: string | undefined, content: string, designSystem?: string, designTokens?: unknown): { ok: true; content: string } | PageError {
    let system: DesignSystem | undefined;
    if (designTokens !== undefined) {
      system = this.save(owner, designSystem ?? "My design system", designTokens) ?? undefined;
      if (!system) return refuse("bad_tokens", "design_tokens: no usable CSS custom property (--name: value) was found.");
    } else if (designSystem) {
      system = findDesignSystem(this.list(owner), designSystem);
      if (!system) {
        const known = this.list(owner).map((entry) => entry.id).join(", ");
        return refuse("unknown_design_system", `design_system: unknown. Known: ${known}. Send design_tokens to add one from the person's code.`);
      }
    } else if (/data-sagax-design-system=/i.test(content)) {
      return { ok: true, content };
    } else {
      system = findDesignSystem(BUILTIN_DESIGN_SYSTEMS, DEFAULT_DESIGN_SYSTEM)!;
    }
    return { ok: true, content: applyDesignSystem(content, system) };
  }

  private all(): Record<string, DesignSystem[]> {
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as unknown;
      if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.systems)) return {};
      const out: Record<string, DesignSystem[]> = {};
      for (const [key, list] of Object.entries(raw.systems)) {
        if (!Array.isArray(list)) continue;
        out[key] = list.flatMap((entry) => {
          if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.name !== "string") return [];
          const tokens = parseDesignTokens(entry.tokens);
          return tokens ? [{ id: entry.id, name: entry.name, tokens }] : [];
        });
      }
      return out;
    } catch {
      return {};
    }
  }
}
