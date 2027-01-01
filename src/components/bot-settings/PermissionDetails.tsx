import { myDevices, useDesktopBridgeStatus } from "@/lib/desktop-bridge";
import { viewerActorId } from "@/lib/viewer";
import { useOrgPeople } from "@/lib/perspicax-org";
import { useHostComputers } from "@/lib/host-computers";
import { personLabel } from "@/lib/human-label";
import { describeAllowRule } from "@/lib/approval-describe";
import { SettingsChoiceBlocks } from "../settings/SettingsChoiceBlocks";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { readableOr } from "../../../shared/human-id";
import { readableName } from "../../../shared/readable-name";
import { toolLabel } from "./ToolSelectionCard";
import { useStoreFields } from "@/state/store-selector";
import { usePaneRows } from "./PaneSection";

// The same text goes into a textarea, a dialog and an accessible name.
// Unicode isolates work in all three, including where markup cannot go.
function quoted(value = "", limit = 48): string {
  let opening = true;
  const clean = value.replace(/\p{Bidi_Control}/gu, "").replace(/[“”„«»「」"]/g, () => {
    opening = !opening;
    return opening ? "’" : "‘";
  });
  const chars = Array.from(clean.replace(/\s+/g, " ").trim());
  const short = chars.length > limit ? chars.slice(0, limit - 1).join("") + "…" : chars.join("");
  return t("botAccess.permission.quoted", { name: `\u2068${short}\u2069` });
}

function identifier(id: string, entries: readonly string[]): string {
  const value = id.replace(/^(?:host:h_|pr_)/, "");
  const prefix = id.slice(0, id.length - value.length);
  const head = value.slice(0, 8);
  // Owners can share a prefix even when their identifiers differ in length.
  let matches = entries.map(entry => entry.slice(entry.indexOf(":") + 1))
    .filter(other => other !== id && other.startsWith(prefix + head));
  if (!matches.length) return head;
  // Keep the common fragment, then only the positions that distinguish
  // these grants. A fixed suffix alone can collide too.
  const detail: string[] = [];
  for (let i = 0; i < id.length && matches.length; i++) {
    if (matches.some(other => other[i] !== id[i])) {
      detail.push(id[i]);
      matches = matches.filter(other => other[i] === id[i]);
    }
  }
  return `${head}…${detail.join("")}`;
}

/** A standing grant has no sample arguments. Name the whole tool, even
 * when its last use on an approval card had a narrower description. */
function alwaysLabel(entry: string, targetFor: (action: string, id: string) => string): string {
  const tool = (service: string, name: string) =>
    t("botAccess.permission.tool", { service: quoted(readableName(service)), tool: quoted(toolLabel(name)) });
  // mcpAllowKey uses __. Older settings also accept the selector spelling.
  const selector = /^mcp:([^:]+):(.+)$/.exec(entry);
  if (selector) return tool(selector[1], selector[2]);
  const mcp = /^mcp:(.+?)__(.+)$/.exec(entry);
  if (mcp && (mcp[2].includes("__") || mcp[2].startsWith("_"))) {
    return t("botAccess.permission.ambiguous", { key: `\u2068${entry.replace(/\p{Bidi_Control}/gu, "")}\u2069` });
  }
  if (mcp) return tool(mcp[1], mcp[2]);
  const native = /^native:(.+)$/.exec(entry);
  if (native) return tool(t("skills.origin.native"), native[1]);
  const configured = /^provider-tool:(.+):([^:]+):([^:]+):[a-f0-9]{16}$/.exec(entry);
  if (configured) {
    const provider = quoted(readableName(readableOr(configured[1], t("model.simple.provider"))));
    return `${tool(configured[2], configured[3])} · ${t("botAccess.permission.configured", { provider })}`;
  }
  if (entry === "ArtifactData") return t("botAccess.permission.artifact");

  const chrome = /^my_chrome:(payment|send|delete|step):(https?:\/\/[^/]+)$/.exec(entry);
  if (chrome) {
    const action = chrome[1] === "payment" ? t("botAccess.permission.payment")
      : chrome[1] === "send" ? t("botAccess.permission.send")
      : chrome[1] === "delete" ? t("botAccess.permission.delete") : t("botAccess.permission.step");
    return `My Chrome · ${action} · ${quoted(chrome[2], Infinity)}`;
  }

  const peer = /^(ask_bot|delegate_bot|post_to_room|message_person|use_computer):(.+)$/.exec(entry);
  if (peer) {
    const [, action, id] = peer;
    const target = targetFor(action, id);
    if (action === "message_person") return t("botAccess.permission.person", { target });
    if (action === "use_computer") return t("botAccess.permission.computer", { target });
    const kind = action === "post_to_room" ? t("approval.fact.room") : t("botPanel.activity.bot");
    return `${kind} · ${describeAllowRule(entry, () => target)}`;
  }
  return `${t("botAccess.permission.unknown")} · ${entry}`;
}

export function usePermissionLabel(entries: readonly string[]) {
  const { bots, groups, config } = useStoreFields("bots", "groups", "config");
  const ownDesktop = viewerActorId(config) + "/";
  const needsDevices = entries.some(entry => entry.startsWith("use_computer:" + ownDesktop));
  const devices = myDevices(useDesktopBridgeStatus(needsDevices ? undefined : null));
  const people = useOrgPeople();
  const { hosts } = useHostComputers(entries.some(entry => entry.startsWith("use_computer:host:")));
  function targetFor(action: string, id: string): string {
    const tagged = (label: string) => `${label} (${identifier(id, entries)})`;
    if (action === "message_person") {
      const person = people.get(id.toLowerCase());
      if (!person) return tagged(people.size ? t("botAccess.permission.formerPerson") : t("botAccess.permission.unavailableName"));
      const name = quoted(personLabel(person.name, person.login));
      const twins = [...people.values()].filter(p => p !== person && quoted(personLabel(p.name, p.login)) === name);
      if (!twins.length) return name;
      if (!person.login || twins.some(p => quoted(p.login) === quoted(person.login))) return tagged(name);
      return `${name} (${quoted(person.login)})`;
    }
    if (action === "use_computer") {
      if (!id.startsWith("host:")) {
        // Grants use the original lower-case host key. Only the viewer's
        // own device list can supply its current display name.
        const key = id.slice(id.indexOf("/") + 1);
        const device = id.startsWith(ownDesktop)
          ? devices.find(item => item.kind === "computer" && item.key === key) : undefined;
        // Let long names wrap. A position in the list changes on removal.
        const name = quoted(device?.name || key, Infinity);
        // A desktop key is unique only within its owner's devices. Another
        // person's computer always names its owner, so no label depends on
        // which other rules are in the list.
        if (!id.startsWith(ownDesktop)) {
          const person = people.get(id.slice(0, id.indexOf("/")).toLowerCase());
          const owner = person && quoted(personLabel(person.name, person.login));
          if (owner && ![...people.values()].some(p => p !== person && quoted(personLabel(p.name, p.login)) === owner)) return `${name} (${owner})`;
          const ownerOf = (value: string) => value.slice(0, value.indexOf("/"));
          const owners = entries.filter(entry => entry.startsWith("use_computer:") && entry.includes("/")).map(ownerOf);
          return `${name} (${identifier(ownerOf(id), owners)})`;
        }
        if (device && devices.some(other => other !== device && other.kind === "computer" && other.name === device.name)) {
          return `${name} (${quoted(key, Infinity)})`;
        }
        return name;
      }
      const host = hosts.find(h => h.hostId === id.slice(5));
      if (!host) return tagged(t("botAccess.permission.unavailableName"));
      const name = quoted(host.name);
      return hosts.some(h => h !== host && quoted(h.name) === name) ? tagged(name) : name;
    }
    const room = action === "post_to_room";
    const peers = room ? groups : bots;
    const peer = peers.find(p => p.id === id);
    if (!peer?.name?.trim()) return tagged(t("botAccess.permission.unavailableName"));
    const name = quoted(peer.name);
    return peers.some(p => p.id !== id && quoted(p.name) === name) ? tagged(name) : name;
  }
  return (entry: string) => alwaysLabel(entry, targetFor);
}

export function PermissionDetails({ entry, label }: { entry: string; label: string }) {
  const rows = usePaneRows();
  return (
    <div className="min-w-0 flex-1 space-y-1 [overflow-wrap:anywhere] [&_[data-ui-movable-body]]:pt-9">
      <SettingsChoiceBlocks zoneId="permissionRow" items={{
        description: <div className={cn("text-ink", rows.title)}><bdi>{label}</bdi></div>,
        key: <details className="text-[12.5px] text-ink-secondary">
          <summary className="cursor-pointer hover:text-ink">{t("botAccess.permission.fullKey")}</summary>
          <code className="select-text whitespace-pre-wrap text-ink">{entry}</code>
        </details>,
      }} />
    </div>
  );
}
