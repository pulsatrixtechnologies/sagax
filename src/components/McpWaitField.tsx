import { t } from "@/lib/i18n";
import { MIN_MCP_CALL_TIMEOUT_MINUTES, MAX_MCP_CALL_TIMEOUT_MINUTES } from "@/lib/mcp-call-timeout";

export function McpWaitField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="block">
      <span className="text-[12px] font-medium text-ink-secondary">{t("mcp.field.callTimeout")}</span>
      <input type="number" min={MIN_MCP_CALL_TIMEOUT_MINUTES} max={MAX_MCP_CALL_TIMEOUT_MINUTES}
        value={value} placeholder={t("mcp.field.defaultWait")} onChange={event => onChange(event.target.value)}
        className="mt-1.5 w-full rounded-lg border border-hairline/60 bg-raised px-3 py-2.5 text-[13px] text-ink outline-none focus:border-accent" />
    </label>
  );
}
