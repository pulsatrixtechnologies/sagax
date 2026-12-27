import { copyPlan } from "../../shared/mcp-access.ts";
import { isRemoteMcpServer, mcpServerServes, parseStoredMcpServer } from "../mcp/mcp-registry.ts";
import type { BotsMutateEnv } from "./bots-mutate-helpers.ts";

export function appAccessPatch(env: BotsMutateEnv, targetId: string, request: unknown) {
  if (!request || typeof request !== "object") return null;
  const { source, name, account } = request as Record<string, unknown>;
  if (typeof source !== "string" || typeof name !== "string" || typeof account !== "string"
    || !Object.hasOwn(env.cfg.mcpServers ?? {}, name)) return null;
  const from = env.store.bot(source);
  const to = env.store.bot(targetId);
  const principal = env.sessionPrincipal(env.auth)
    ?? (env.auth.kind === "loopback" && env.auth.trust !== "service" ? env.localPrincipalId() : null);
  if (!from || !to || !principal || [from, to].some(bot => env.effectiveBotOwner(bot) !== principal.trim().toLowerCase())) return null;
  const parsed = parseStoredMcpServer(name, env.cfg.mcpServers[name]);
  if (!parsed.ok || !parsed.server.enabled || env.mcpPolicyRefusal(name, parsed.server)
    || !mcpServerServes(parsed.server, source) || !mcpServerServes(parsed.server, targetId)) return null;
  if (isRemoteMcpServer(parsed.server)) {
    const auth = env.mcpOAuth.status(name, parsed.server, account)?.auth;
    if (auth !== "connected" && (account !== "default" || (auth && auth !== "none"))) return null;
  } else if (account !== "default" || env.IDENTITY.kind === "perspicax") return null;
  return copyPlan(from, to, name, account);
}
