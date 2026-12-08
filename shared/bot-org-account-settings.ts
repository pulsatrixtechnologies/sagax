// A bot's organization accounts as sagax_settings reads and changes them
// (D-20261207-044): an administrator named the bot on an organization
// account for its routines, which applied at once; its owner asks the bot to
// leave it, by the route the owner's own screen will call
// (server/routes/bot-org-accounts.ts). shared/settings-actions.ts calls
// addBotOrgAccountSettings.
import type { SettingSpec } from "./settings-spec.ts";

const enc = (value: string): string => /^[\w.:@+-]+$/.test(value) ? value : encodeURIComponent(value);

export function addBotOrgAccountSettings(add: (spec: SettingSpec) => void): void {
  add({
    key: "bot.orgAccounts", family: "bot", target: "bot", value: "enum:leave",
    label: "The organization accounts that pay this bot's routines (get: their names and engines; set leave: take the bot off every one, its routines go back on its owner's own account)",
    where: "Named by an admin in the Perspicax console (Models and providers > Organization)",
    read: (ids) => ({ path: `/api/bots/${enc(ids.target!)}/org-accounts`, field: "accounts" }),
    write: (ids, v) => v === "leave" ? { method: "PATCH", path: `/api/bots/${enc(ids.target!)}/org-accounts`, body: { leave: "all" } } : "value is leave.",
  });
}
