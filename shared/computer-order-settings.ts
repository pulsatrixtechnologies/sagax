// The person's preference order (D-20261207-056), the same POST the Devices
// page sends. The registry stays in shared/settings-actions.ts, which calls
// addComputerOrderSettings. Absent until the person moves a row.
import type { SettingSpec } from "./settings-spec.ts";

export function addComputerOrderSettings(add: (spec: SettingSpec) => void): void {
  add({
    key: "computer.order",
    family: "computer",
    target: "none",
    value: "array",
    label: "The order of your computers, then Cloud (computer:<name> or cloud). Absent until you move a row.",
    where: "Settings > Permissions > My devices",
    read: () => ({ path: "/api/me/desktop-bridge", field: "order" }),
    write: (_ids, value) => Array.isArray(value) && value.every((item) => typeof item === "string")
      ? { method: "POST", path: "/api/me/desktop-bridge/computers/order", body: { order: value } }
      : "value is a list of computer:<name> or cloud.",
  });
  add({
    key: "bot.computerOrder",
    family: "bot",
    target: "bot",
    value: "array",
    label: "This bot's own computer order: computers, vm, cloud, or computer:<name>. Absent: it follows your order.",
    where: "The bot's Workspace",
    read: () => ({ path: "/api/bots", query: { messages: "0" }, list: "bots", match: "id", field: "computerOrder" }),
    write: (ids, value) => {
      if (!ids.target) return "name the bot.";
      if (value !== null && !(Array.isArray(value) && value.every((item) => typeof item === "string"))) return "value is a list of computers, vm, cloud, or computer:<name>, or null.";
      return { method: "PATCH", path: `/api/bots/${encodeURIComponent(ids.target)}`, body: { computerOrder: value } };
    },
  });
}
