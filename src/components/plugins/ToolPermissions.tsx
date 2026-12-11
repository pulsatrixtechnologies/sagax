// A connector's "Tool permissions" ([M-20261211-003], the reference's card):
// one group of its tools, folding open to one row per tool, each with a
// dropdown. Same data as before, new look: the choice is the person's own
// approval rule for that tool on every bot (owner rules, /api/approval-rules,
// botId null, any target: Always allow, Ask first, Never) or no rule (Auto:
// the bot's approval level decides), plus Off, the tool switch every bot
// already obeyed (the server's disabledTools). Sagax has no trusted read or
// write mark on a connector's tools (docs/code/approvals.md: a server's
// readOnlyHint never makes a call a read), so the tools are one group.
import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

import { t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import { api } from "@/state/store";
import { PillSelect, type PillOption } from "../SettingsPrimitives";
import type { OwnerRuleRow } from "../bot-settings/OwnerPermissionsCard";
import { CardNote, PermissionGroup } from "./CatalogParts";
import { toolLabel, type DetailTool } from "./PluginDetailView";

export type ToolChoice = "auto" | "allow" | "ask" | "deny" | "off";
type RuleBehavior = Exclude<ToolChoice, "auto" | "off">;

/** One tool's switch inside a choice (the group's Off turns several at once). */
export type ToolSwitch = { name: string; enabled: boolean };

/** The next disabledTools list after one choice. One write carries every name:
 * a write per tool, each built from the last render, keeps only the last tool. */
export function nextDisabledTools(disabled: readonly string[], changes: readonly ToolSwitch[]): string[] {
  const next = new Set(disabled);
  for (const change of changes) {
    if (change.enabled) next.delete(change.name);
    else next.add(change.name);
  }
  return [...next].sort();
}

/** The rule id a tool of a connector is saved under (`server__tool`, as
 * normalizeRuleTool reads `mcp__server__tool`). */
export function ruleToolId(server: string, tool: string): string {
  return `${server}__${tool}`;
}

/** The person's rule for every bot on this one tool, whatever its target is not: the one a dropdown shows. */
export function ruleFor(rules: readonly OwnerRuleRow[], server: string, tool: string): OwnerRuleRow | undefined {
  const id = ruleToolId(server, tool).toLowerCase();
  return rules.find((rule) => rule.botId === null && !rule.byOther && !rule.legacy && rule.tool.toLowerCase() === id && Object.keys(rule.scope ?? {}).length === 0);
}

/** What a tool's dropdown shows: Off first (no bot sees it), then its rule, else Auto. */
export function toolChoice(rules: readonly OwnerRuleRow[], server: string, tool: Pick<DetailTool, "name" | "enabled">): ToolChoice {
  if (!tool.enabled) return "off";
  return ruleFor(rules, server, tool.name)?.behavior ?? "auto";
}

/** The group's dropdown: the one choice every tool shares, else none (mixed). */
export function groupChoice(choices: readonly ToolChoice[]): ToolChoice | null {
  const first = choices[0];
  return first !== undefined && choices.every((choice) => choice === first) ? first : null;
}

function choiceOptions(): Array<PillOption<ToolChoice>> {
  return [
    { value: "auto", label: t("connectApps.permissions.auto"), hint: t("connectApps.permissions.autoHelp") },
    { value: "allow", label: t("connectApps.permissions.allow") },
    { value: "ask", label: t("connectApps.permissions.ask") },
    { value: "deny", label: t("approvalRules.section.deny") },
    { value: "off", label: t("connectApps.permissions.off"), hint: t("connectApps.permissions.offHelp") },
  ];
}

/** The reference's dropdown of a permission row: its words and a chevron, no frame. */
const QUIET_TRIGGER = "inline-flex h-8 max-w-[220px] items-center gap-1 rounded-full px-2.5 text-[14px] leading-5 text-ink-secondary transition-colors hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong disabled:opacity-50 motion-reduce:transition-none";

export function ToolPermissions({ server, tools, onToggle, onSwitches, busy = false }: {
  /** the MCP server's name: its tools' rules are `server__tool` */
  server: string;
  tools: readonly DetailTool[];
  /** the tool switch every bot obeys (disabledTools); absent: Off is not offered */
  onToggle?: (tool: string, enabled: boolean) => void;
  /** every switch of this choice, awaited as one write before the rules */
  onSwitches?: (changes: readonly ToolSwitch[]) => void | Promise<void>;
  busy?: boolean;
}) {
  const [rules, setRules] = useState<OwnerRuleRow[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const answer = await api<{ rules: OwnerRuleRow[] }>("/api/approval-rules");
      setRules(answer.rules ?? []);
    } catch (failure) {
      setRules([]);
      setError(readableError(failure));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const own = tools.filter((tool) => !tool.onOpen);
  if (own.length === 0) return null;
  const known = rules ?? [];
  const choices = own.map((tool) => toolChoice(known, server, tool));
  const options = choiceOptions().filter((option) => option.value !== "off" || onToggle || onSwitches);

  /** A rule for one tool (saved, changed or removed). The switch is a separate write. */
  const applyRule = async (tool: DetailTool, next: Exclude<ToolChoice, "off">) => {
    const rule = ruleFor(known, server, tool.name);
    if (next === "auto") {
      if (rule) await api(`/api/approval-rules/${encodeURIComponent(rule.id)}`, { method: "DELETE", body: "{}" });
      return;
    }
    if (rule?.behavior === next) return;
    await api("/api/approval-rules", {
      method: "POST",
      body: JSON.stringify({ confirmed: true, behavior: next satisfies RuleBehavior, botId: null, tool: ruleToolId(server, tool.name), target: { kind: "any" } }),
    });
  };
  const change = async (targets: readonly DetailTool[], next: ToolChoice) => {
    setSaving(true);
    setError(null);
    try {
      const enabled = next !== "off";
      const switches = targets.flatMap((tool): ToolSwitch[] => (tool.enabled === enabled ? [] : [{ name: tool.name, enabled }]));
      // One awaited write for every tool this choice switches, then the rules.
      // A write per tool, each from the last render, would leave only one off.
      if (switches.length > 0) {
        if (onSwitches) await onSwitches(switches);
        else for (const one of switches) onToggle?.(one.name, one.enabled);
      }
      if (next !== "off") {
        for (const tool of targets) await applyRule(tool, next);
      }
    } catch (failure) {
      setError(readableError(failure));
    } finally {
      await load();
      setSaving(false);
    }
  };
  const disabled = busy || saving || rules === null;
  const dropdown = (value: ToolChoice | null, onChange: (next: ToolChoice) => void, ariaLabel: string) => (
    <PillSelect<ToolChoice> value={value ?? undefined} mixed={value === null} mixedLabel={t("connectApps.permissions.mixed")}
      options={options} onChange={onChange} ariaLabel={ariaLabel} disabled={disabled} triggerClass={QUIET_TRIGGER} />
  );

  return (
    <section data-plugin-tool-permissions={server}>
      <div className="mb-2 flex min-h-[26px] items-center gap-2">
        <h3 className="text-[13px] font-normal leading-5 text-ink-secondary">{t("connectApps.permissions.title")}</h3>
        {(saving || rules === null) && <Loader2 size={12} className="animate-spin text-ink-secondary" aria-hidden="true" />}
      </div>
      <PermissionGroup
        groupId="tools"
        label={t("connectApps.detail.tools")}
        count={own.length}
        control={dropdown(groupChoice(choices), (next) => void change(own, next), t("connectApps.permissions.groupAria", { count: own.length }))}
        rows={own.map((tool, index) => ({
          key: tool.name,
          label: toolLabel(tool.name),
          title: tool.description ? `${tool.name}: ${tool.description}` : tool.name,
          control: dropdown(choices[index]!, (next) => void change([tool], next), t("connectApps.permissions.toolAria", { name: toolLabel(tool.name) })),
        }))}
      />
      {error && <p role="alert" className="mt-2 rounded-lg bg-danger/10 px-3 py-2 text-[12px] text-danger" data-tool-permissions-error="">{error}</p>}
      <CardNote>{t("connectApps.permissions.note")}</CardNote>
    </section>
  );
}
