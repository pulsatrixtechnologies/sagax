import { useEffect, useState } from "react";
import { t } from "@/lib/i18n";
import { SettingsGroup, SettingsNotice, SwitchRow } from "../SettingsPrimitives";

type Status = { enabled: boolean; failures: string[] };
const engineNames: Record<string, string> = { claude: "Claude Code", codex: "Codex", gemini: "Gemini CLI", qwen: "Qwen Code", kimi: "Kimi Code", pi: "Pi", opencode: "OpenCode", cursor: "Cursor" };

export function AgentSessionsSetting() {
  const bridge = window.ogb?.agentSessions;
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    void bridge?.status().then(value => { if (current) setStatus(value); }, () => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [bridge]);
  if (!bridge) return null;
  const change = async (enabled: boolean) => {
    setBusy(true);
    setFailed(false);
    try { setStatus(await bridge.set(enabled)); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  };
  return <SettingsGroup groupId="agentSessions">
    <SwitchRow
      className="px-3.5 py-2.5"
      label={t("settings.computer.agentSessions.title")}
      description={t("settings.computer.agentSessions.description")}
      help={t("settings.computer.agentSessions.help")}
      checked={status?.enabled ?? true}
      disabled={busy || (!status && !failed)}
      onChange={next => { void change(next); }}
    />
    {failed && <SettingsNotice>{t("settings.computer.agentSessions.error")}</SettingsNotice>}
    {!!status?.failures.length && <SettingsNotice>{t("settings.computer.agentSessions.hookError", {
      engines: status.failures.map(engine => engineNames[engine] ?? engine).join(", "),
    })}</SettingsNotice>}
  </SettingsGroup>;
}
