// @ts-nocheck
/** personOAuth (#1388). Pure move from server/index.ts. */
import { personalMcpFetch } from "../people/personal-mcp-fetch.ts";
import { throughTailnetRoute } from "../people/personal-mcp-route.ts";
import { personalTailnetConnected } from "../people/personal-tailnet.ts";
import { personalTailnetRouteReady } from "./personalTailnetRoute.ts";
export type Host = Record<string, any>;

/** A person's own remote server as the sign-in manager reads it: the address
 * they saved, and no header of theirs (the manager adds the bearer it holds). */
export function personalRemoteSpec(server: { redirectUri?: string; type: "http" | "sse"; url: string }): { redirectUri?: string; type: "http" | "sse"; url: string; headers: Record<string, string> } {
  return { type: server.type, url: server.url, headers: {}, ...(server.redirectUri ? { redirectUri: server.redirectUri } : {}) };
}

export function createPersonOAuth(getHost: () => Host): any {
function personOAuth(principalId: string) {
  const host = getHost();
  const { DATA_DIR, McpOAuthManager, McpOAuthVault, principalDir } = host;
  let manager = host.personOAuthManagers.get(principalId);
  if (!manager) {
    // Their sign-in is fetched on this host, which has no node on their tailnet:
    // an address written as a tailnet's is never this host's own request
    // (server/people/personal-mcp-fetch.ts). It is spoken through their own
    // node, on the path a tool call takes (server/people/personal-mcp-route.ts),
    // and it fails while this launch has no such path (personalTailnetRoute.ts).
    // An organization server is shared by several people: every other address
    // of their sign-in passes the address check there (D-20261210-018).
    const theirs = {
      tailnet: () => personalTailnetConnected({ dataDir: DATA_DIR, organization: host.IDENTITY?.kind === "perspicax", principalId }),
      dialable: () => personalTailnetRouteReady(host),
      throughTheirNode: throughTailnetRoute(principalId),
      shared: () => host.IDENTITY?.kind === "perspicax",
    };
    manager = new McpOAuthManager({ vault: new McpOAuthVault(principalDir(DATA_DIR, principalId), host.vaultKeySource), fetch: personalMcpFetch(theirs), publicUrl: host.publicUrl, asksClientId: false });
    host.personOAuthManagers.set(principalId, manager);
  }
  return manager;

}
  return personOAuth;
}
