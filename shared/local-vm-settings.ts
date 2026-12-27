// This computer's Local VM (personal server): its state, its steps and the
// folder one desktop reads (#9879). The registry stays in
// shared/settings-actions.ts, which calls addLocalVmSettings with its own
// class rules.
import type { SettingSpec } from "./settings-spec.ts";

type Classes = NonNullable<SettingSpec["classes"]>;

const sharedFolderValue = (v: unknown) => v === null || typeof v === "string" ? null : "value is a folder's full path, or null to stop sharing.";

export function addLocalVmSettings(add: (spec: SettingSpec) => void, serverWide: Classes, selfReach: Classes): void {
  add({
    key: "computer.localVm", family: "computer", target: "none", value: "object", label: "This computer's Local VMs (read only: status and instances)", where: "Settings > Computer > Bot's computer",
    read: () => ({ path: "/api/local-computer" }),
    write: () => "computer.localVm is read only: computer.localVmAction changes it.",
  });
  add({
    key: "computer.localVmAction", family: "computer", target: "none", value: "enum:pull|run|start|stop|remove|ensure", label: "A Local VM step (pull: prepare, run: create, start, stop, remove, ensure: set it up)", where: "Settings > Computer > Bot's computer",
    write: (_ids, v) => ({ method: "POST", path: `/api/local-computer/${String(v)}`, body: v === "ensure" ? { reason: "person" } : {} }),
    classes: (v, ctx) => v === "remove" ? [...serverWide(v, ctx), "delete"] : serverWide(v, ctx),
  });
  add({
    key: "computer.localVmSharedFolder", family: "computer", target: "none", value: "string|null", label: "The folder of this computer the shared Local VM may read, read-only (null: none; its desktop is created again)", where: "Settings > Computer > Advanced > Local VM",
    read: () => ({ path: "/api/local-computer", field: "shared_folder" }),
    write: (_ids, v) => sharedFolderValue(v) ?? { method: "POST", path: "/api/local-computer/shared-folder", body: { folder: v } },
    // every bot on the shared desktop reads it, the speaking one included; taking it back widens nothing
    classes: (v, ctx) => v === null || ctx.organization ? serverWide(v, ctx) : ["rule-change"],
  });
  add({
    key: "bot.localVmSharedFolder", family: "bot", target: "bot", value: "string|null", label: "The folder of this computer this bot's own Local VM may read, read-only (null: none; its desktop is created again)", where: "Settings > Computer > Advanced > Per-bot desktops",
    read: (ids) => ({ path: `/api/bots/${encodeURIComponent(ids.target!)}/local-computer`, field: "shared_folder" }),
    write: (ids, v) => sharedFolderValue(v) ?? { method: "POST", path: `/api/bots/${encodeURIComponent(ids.target!)}/local-computer/shared-folder`, body: { folder: v } },
    classes: selfReach,
  });
}
