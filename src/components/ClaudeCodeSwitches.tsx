import { useState } from "react";
import { claudeUserMcpEnabled, claudeUserSkillsEnabled } from "@/lib/feature-flags";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { api, type ConfigStatus } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { DescribedRow, Switch } from "./SettingsPrimitives";

type Feature = "claudeUserMcp" | "claudeUserSkills";

/** The PATCH behind each switch; one request at a time, the error kept for the row. */
function useClaudeFeatureToggle(feature: Feature, enabled: boolean) {
  const dispatch = useStoreDispatch();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const toggle = async () => {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      const config: ConfigStatus = await api("/api/config", {
        method: "PATCH",
        body: JSON.stringify({ features: { [feature]: !enabled } }),
      });
      dispatch({ type: "configStatus", config });
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };
  return { saving, failed, toggle };
}

/** One row of Settings > Developer > Claude Code (#2658): a described row
 * in the card, the switch at the right, as every other settings row. */
function ClaudeConfigRow({ feature, enabled, prefix }: { feature: Feature; enabled: boolean; prefix: "mcp.claude" | "mcp.claudeSkills" }) {
  const { saving, failed, toggle } = useClaudeFeatureToggle(feature, enabled);
  return (
    <DescribedRow
      label={t(`${prefix}.title` as LocaleKey)}
      description={t(`${prefix}.desc` as LocaleKey)}
      rowId={feature}
      below={failed ? <p role="alert" className="text-[12px] text-danger">{t("mcp.claude.error")}</p> : undefined}
    >
      <Switch
        checked={enabled}
        aria-label={t(`${prefix}.aria` as LocaleKey)}
        disabled={saving}
        onClick={() => void toggle()}
        className="disabled:cursor-wait disabled:opacity-50"
      />
    </DescribedRow>
  );
}

/** The two switches as rows of a SettingsGroup (Settings > Developer, #2658):
 * what Claude bots take from this computer's Claude Code setup. */
export function ClaudeCodeRows() {
  const config = useStoreSelector((current) => current.config);
  return (
    <>
      <ClaudeConfigRow feature="claudeUserMcp" enabled={claudeUserMcpEnabled(config)} prefix="mcp.claude" />
      <ClaudeConfigRow feature="claudeUserSkills" enabled={claudeUserSkillsEnabled(config)} prefix="mcp.claudeSkills" />
    </>
  );
}
