import { describeAllowRule } from "@/lib/approval-describe";
import { SettingsChoiceBlocks } from "../settings/SettingsChoiceBlocks";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { readableOr } from "../../../shared/human-id";
import { readableName } from "../../../shared/readable-name";
import { toolLabel } from "./ToolSelectionCard";
import { useStoreFields } from "@/state/store-selector";
import { usePaneRows } from "./PaneSection";

/** A standing grant has no sample arguments. Name the whole tool, even
 * when its last use on an approval card had a narrower description. */
function alwaysLabel(entry: string, nameOf: (id: string, room: boolean) => string | undefined): string {
  const tool = (service: string, name: string) =>
    t("botAccess.permission.tool", { service: readableName(service), tool: toolLabel(name) });
  // mcpAllowKey uses __. Older settings also accept the selector spelling.
  const mcp = /^mcp:([^:]+?)(?:__|:)(.+)$/.exec(entry);
  if (mcp) return tool(mcp[1], mcp[2]);
  const native = /^native:(.+)$/.exec(entry);
  if (native) return tool(t("skills.origin.native"), native[1]);
  const configured = /^provider-tool:(.+):([^:]+):([^:]+):[a-f0-9]{16}$/.exec(entry);
  if (configured) {
    const provider = readableName(readableOr(configured[1], t("model.simple.provider")));
    return `${tool(configured[2], configured[3])} · ${t("botAccess.permission.configured", { provider })}`;
  }
  if (entry === "ArtifactData") return t("botAccess.permission.artifact");

  const chrome = /^my_chrome:(payment|send|delete|step):(https?:\/\/[^/]+)$/.exec(entry);
  if (chrome) {
    const action = chrome[1] === "payment" ? t("botAccess.permission.payment")
      : chrome[1] === "send" ? t("botAccess.permission.send")
      : chrome[1] === "delete" ? t("botAccess.permission.delete") : t("botAccess.permission.step");
    return `My Chrome · ${action} · ${chrome[2]}`;
  }

  const peer = /^(ask_bot|delegate_bot|post_to_room|message_person|use_computer):(.+)$/.exec(entry);
  if (peer) {
    const [, action, id] = peer;
    if (action === "message_person") return t("botAccess.permission.person", { target: readableOr(id, t("composer.mention.person")) });
    if (action === "use_computer") return t("botAccess.permission.computer", { target: readableOr(id.replace(/^host:/, ""), t("botPanel.tab.computer")) });
    const room = action === "post_to_room";
    const kind = room ? t("approval.fact.room") : t("botPanel.activity.bot");
    return `${kind} · ${describeAllowRule(entry, () => readableOr(nameOf(id, room) ?? id, kind))}`;
  }
  return `${t("botAccess.permission.unknown")} · ${entry}`;
}

export function usePermissionLabel() {
  const { bots, groups } = useStoreFields("bots", "groups");
  const nameOf = (id: string, room: boolean) => room ? groups.find(group => group.id === id)?.name : bots.find(candidate => candidate.id === id)?.name;
  return (entry: string) => alwaysLabel(entry, nameOf);
}

export function PermissionDetails({ entry, label }: { entry: string; label: string }) {
  const rows = usePaneRows();
  return (
    <div className="min-w-0 flex-1 space-y-1 [overflow-wrap:anywhere] [&_[data-ui-movable-body]]:pt-9">
      <SettingsChoiceBlocks zoneId="permissionRow" items={{
        description: <div className={cn("text-ink", rows.title)}>{label}</div>,
        key: <details className="text-[12.5px] text-ink-secondary">
          <summary className="cursor-pointer hover:text-ink">{t("botAccess.permission.fullKey")}</summary>
          <code className="select-text whitespace-pre-wrap text-ink">{entry}</code>
        </details>,
      }} />
    </div>
  );
}
