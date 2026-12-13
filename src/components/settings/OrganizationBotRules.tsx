// How the organization's bots work (0.5.6, Decision: the reference design's rows): routines in
// the conversation, one row, label and a short grey line at the left, the
// control at the right. It came from General > Advanced (2026-10-15) and
// sets the installation, so it shows to those who may edit it, in Advanced
// mode. A desktop with no server shows it in General > Advanced
// (Organization is hidden there): same row, same card id, so a deep link
// finds it on either page. #2636: the group turn and MCP call timeouts are
// on Settings > Developer (DeveloperSettings).
import { useState } from "react";

import { routinesInConversationEnabled } from "@/lib/feature-flags";
import { t } from "@/lib/i18n";
import { canEditConfig } from "@/lib/viewer";
import { api, type ConfigStatus } from "@/state/store";
import { useStoreFields, useStoreDispatch } from "@/state/store-selector";
import { DescribedRow, Switch } from "../SettingsPrimitives";

export function RoutinesInConversationRow() {
  const state = useStoreFields("config");
  const dispatch = useStoreDispatch();
  const enabled = routinesInConversationEnabled(state.config);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const toggle = async () => {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const config: ConfigStatus = await api("/api/config", {
        method: "PATCH",
        body: JSON.stringify({ features: { routinesInConversation: !enabled } }),
      });
      dispatch({ type: "configStatus", config });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("settings.routinesInConversation.error"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-settings-card="organization.routinesInConversation">
      <DescribedRow
        label={t("settings.routinesInConversation.title")}
        rowId="routinesInConversation"
        description={error ? <span role="alert" className="text-danger">{error}</span> : t("settings.routinesInConversation.short")}
      >
        <Switch
          checked={enabled}
          aria-label={t("settings.routinesInConversation.aria")}
          disabled={saving}
          onClick={() => void toggle()}
          className="disabled:cursor-wait disabled:opacity-50"
        />
      </DescribedRow>
    </div>
  );
}

/** The row, for a group's card. Nothing for a viewer who cannot edit the
 * installation. Routines in the conversation is the server's: a desktop
 * that is another computer's client does not show it, as before. */
export function OrganizationBotRows() {
  const state = useStoreFields("config");
  const remoteActive = typeof window !== "undefined" && window.ogb?.remoteClient?.active === true;
  if (!canEditConfig(state.config)) return null;
  return (
    <>
      {!remoteActive && <RoutinesInConversationRow />}
    </>
  );
}
