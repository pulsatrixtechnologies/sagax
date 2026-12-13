import { t } from "@/lib/i18n";

export function McpReturnAddress({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="block sm:col-span-2">
      <span className="text-[12px] font-medium text-ink-secondary">{t("mcp.oauth.redirectUri")}</span>
      <input type="url" autoComplete="off" value={value} onChange={event => onChange(event.target.value)}
        placeholder="https://example.com/api/mcp-oauth/callback"
        className="mt-1.5 w-full rounded-lg border border-hairline/60 bg-raised px-3 py-2.5 text-[13px] text-ink outline-none focus:border-accent" />
    </label>
  );
}
