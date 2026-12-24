// M-20261224-016: whether an Always allow the person kept in the app also
// answers the same request when it comes by email or by text. Off until they
// turn it on, on each rule, wherever their rules are listed. A rule kept on the
// card of such a request says where it applies in its own words: no switch.
import { useState } from "react";

import { t } from "@/lib/i18n";
import { readableError } from "@/lib/plain-error";
import { api } from "@/state/store";
import type { OwnerRuleRow } from "../bot-settings/OwnerPermissionsCard";
import { SwitchRow } from "../SettingsPrimitives";

/** Not on what someone else kept, nor on an earlier grant about a bot or a room, which is only ever removed. */
export const saysOutside = (rule: OwnerRuleRow): boolean =>
  rule.behavior === "allow" && rule.from !== "unproven" && !rule.byOther && (!rule.legacy || rule.tool.includes("__"));

export function OutsideRuleSwitch({ rule, onSaved, onError }: {
  rule: OwnerRuleRow;
  /** The rule as it is now kept: an earlier per-bot grant becomes a rule of its own. */
  onSaved: (rule: OwnerRuleRow) => unknown;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  if (!saysOutside(rule)) return null;
  const save = (outside: boolean) => {
    setBusy(true);
    void api<{ rule: OwnerRuleRow }>(`/api/approval-rules/${encodeURIComponent(rule.id)}`, { method: "PATCH", body: JSON.stringify({ outside }) })
      .then((body) => onSaved(body.rule))
      .catch((failure: unknown) => onError(t("botPanel.rules.error", { error: readableError(failure) })))
      .finally(() => setBusy(false));
  };
  return (
    <div data-rule-outside={rule.outside ? "on" : "off"}>
      <SwitchRow label={<span className="text-[12px] text-ink-secondary">{t("approvalRules.outside")}</span>}
        checked={rule.outside === true} disabled={busy} onChange={save} className="mt-1 min-h-[44px] md:min-h-7" />
    </div>
  );
}
