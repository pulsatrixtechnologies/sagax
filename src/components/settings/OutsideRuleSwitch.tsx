// M-20261224-016, D-20261225-002: whether an Always allow the person kept in the app also answers the same
// request when it comes by email, by text or from an application they authorized. Off until they turn it
// on, on each rule, wherever their rules are listed. A rule kept on the card of such a request says where
// it applies in its own words: no switch.
import { useState } from "react";

import { t } from "@/lib/i18n";
import { usePerspicaxOrg } from "@/lib/perspicax-org";
import { readableError } from "@/lib/plain-error";
import { api } from "@/state/store";
import type { CustomRule } from "../../../shared/custom-rules";
import type { OwnerRuleRow } from "../bot-settings/owner-rule-row";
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
  const createsOutside = rule.from === "unproven"
    ? rule.createsRoutine && Boolean(rule.scope.call && rule.scope.source)
    : rule.outside && rule.scope.action === "create";
  return <>
    {saysOutside(rule) && <OutsideSwitch on={rule.outside === true} path={`/api/approval-rules/${encodeURIComponent(rule.id)}`} onSaved={onSaved} onError={onError} />}
    {rule.behavior === "allow" && rule.tool === "sagax:routine" && createsOutside && <RoutineAccess />}
  </>;
}

function RoutineAccess() {
  return usePerspicaxOrg() ? <p className="mt-1 text-[12px] leading-4 text-ink-secondary">{t("approvalRules.routineAccess")}</p> : null;
}

/** The same setting on a rule the person wrote in their own words: an allow of theirs only. */
export function OutsideWordRuleSwitch({ rule, onSaved, onError }: { rule: CustomRule; onSaved: () => unknown; onError: (message: string) => void }) {
  return rule.behavior === "allow" && !rule.org ? <OutsideSwitch on={rule.outside === true} path={`/api/custom-rules/${encodeURIComponent(rule.id)}`} onSaved={onSaved} onError={onError} /> : null;
}

function OutsideSwitch<Row>({ on, path, onSaved, onError }: { on: boolean; path: string; onSaved: (rule: Row) => unknown; onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const save = (outside: boolean) => {
    setBusy(true);
    void api<{ rule: Row }>(path, { method: "PATCH", body: JSON.stringify({ outside }) })
      .then((body) => onSaved(body.rule))
      .catch((failure: unknown) => onError(t("botPanel.rules.error", { error: readableError(failure) })))
      .finally(() => setBusy(false));
  };
  return (
    <div data-rule-outside={on ? "on" : "off"}>
      <SwitchRow label={<span className="text-[12px] text-ink-secondary">{t("approvalRules.outside")}</span>}
        checked={on} disabled={busy} onChange={save} className="mt-1 min-h-[44px] md:min-h-7" />
    </div>
  );
}
