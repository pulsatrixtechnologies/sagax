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
    where: "Settings > Computer > Devices",
    read: () => ({ path: "/api/me/desktop-bridge", field: "order" }),
    write: (_ids, value) => Array.isArray(value) && value.every((item) => typeof item === "string")
      ? { method: "POST", path: "/api/me/desktop-bridge/computers/order", body: { order: value } }
      : "value is a list of computer:<name> or cloud.",
  });
}
