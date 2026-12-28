import { canUseMcpServer, narrowToolScope, parseToolScope, toolScopeWidens, type ToolScope } from "./tool-scope.ts";

export interface AppBot {
  id: string;
  mcpServers?: string[] | null;
  mcpAccounts?: Record<string, string> | null;
  toolScope?: ToolScope;
}

export function usesAccount(bot: AppBot, name: string, account: string) {
  const choices = bot.mcpAccounts;
  return (bot.mcpServers == null || bot.mcpServers.includes(name))
    && (choices && Object.hasOwn(choices, name) ? choices[name] : "default") === account
    && canUseMcpServer(bot.toolScope, name);
}

/** Compare just this app, including tools the provider might add later. */
export function appScope(scope: ToolScope | undefined, name: string) {
  const prefix = `mcp:${name}:`;
  const here = (key: string) => key.startsWith(prefix);
  return { allow: scope?.allow?.filter(here) ?? [prefix + "*"], deny: scope?.deny?.filter(here) ?? [] };
}

export function copyPlan(source: AppBot, target: AppBot, name: string, account: string) {
  if (source.id === target.id || !usesAccount(source, name, account)
    || !canUseMcpServer(target.toolScope, name)) return null;
  const from = appScope(source.toolScope, name);
  const scope = target.toolScope;
  const deny = [...new Set([...(scope?.deny ?? []), ...from.deny])];
  let next = deny.length ? { ...scope, deny } : scope;
  if (scope?.allow && toolScopeWidens(from, appScope(scope, name))) {
    const allowed = narrowToolScope(appScope(scope, name), from)?.allow ?? [];
    next = { ...next, allow: [...scope.allow.filter(key => !key.startsWith(`mcp:${name}:`)), ...allowed] };
  }
  // A finite allow list cannot be represented on an unrestricted bot without
  // also changing unrelated apps. Never silently substitute broader access.
  if (!parseToolScope(next).ok || !canUseMcpServer(next, name)
    || toolScopeWidens(from, appScope(next, name))) return null;
  const choices = { ...target.mcpAccounts };
  if (account === "default") delete choices[name];
  else choices[name] = account;
  return {
    ...(target.mcpServers != null && { mcpServers: [...new Set([...target.mcpServers, name])] }),
    mcpAccounts: Object.keys(choices).length ? choices : null,
    ...(JSON.stringify(next) !== JSON.stringify(scope) && { toolScope: next }),
  };
}
