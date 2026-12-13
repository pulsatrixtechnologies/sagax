import { useEffect, useState } from "react";
import { appsTheBotMayUse, type ConnectedApp } from "../../shared/app-mentions";
import { api } from "@/state/store";

interface ServerRow {
  name?: unknown;
  label?: unknown;
  enabled?: unknown;
}

/** Connected apps this bot may already use, for the 1:1 mention menu.
 * A failed load lists none. The mention does not change the bot's servers. */
export function useMentionApps(
  bot: { id: string; mcpServers?: string[] | null } | undefined,
  active: boolean,
  takenNames: readonly string[],
): ConnectedApp[] {
  const botId = bot?.id;
  const [servers, setServers] = useState<{ botId: string; list: ConnectedApp[] } | null>(null);
  useEffect(() => {
    if (!botId || !active) return;
    let cancelled = false;
    api("/api/mcp/servers")
      .then((body) => {
        const rows = Array.isArray((body as { servers?: unknown }).servers)
          ? (body as { servers: ServerRow[] }).servers
          : [];
        const connected = rows.flatMap((row) => {
          if (!row || typeof row.name !== "string" || row.enabled === false) return [];
          const label = typeof row.label === "string" && row.label.trim() ? row.label.trim() : row.name;
          return [{ slug: row.name, label }];
        });
        if (!cancelled) setServers({ botId, list: connected });
      })
      .catch(() => { if (!cancelled) setServers({ botId, list: [] }); });
    return () => { cancelled = true; };
  }, [botId, active]);
  if (!bot || !botId || !active || !servers || servers.botId !== botId) return [];
  const granted = Array.isArray(bot.mcpServers) ? bot.mcpServers : null;
  return appsTheBotMayUse(servers.list, granted, takenNames);
}
