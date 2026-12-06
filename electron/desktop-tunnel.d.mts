// The desktop's side of the network tunnel, as the server's tests drive it
// (server/desktop/desktop-egress.test.ts runs the real code against the real
// server side). Only what those tests use is declared.
export const TUNNEL: { OPEN: 1; OPENED: 2; FAILED: 3; DATA: 4; END: 5 };
export const OWN_PERSONAL_MCP: "personal-mcp";
export const OWN_MCP_HEADER: "x-sagax-tunnel-opens";

export type TunnelVerdict = { ok: true; address: string } | { ok: false; code: string; message: string };

export function tunnelVerdict(host: string, port: number, network: "all" | "lan" | "off", lookup?: unknown, options?: { proxied?: boolean }): Promise<TunnelVerdict>;
export function ownMcpVerdict(host: string, port: number, network: "all" | "lan" | "off", appPorts?: number[]): TunnelVerdict;

export function openDesktopTunnel(options: {
  url: string;
  headers: Record<string, string>;
  network?: () => "all" | "lan" | "off";
  record?: (entry: { host: string; port: number; ok: boolean; error?: string; via?: string }) => void;
  appPorts?: () => number[];
  WebSocketImpl?: unknown;
}): { ready: Promise<void>; closed: Promise<void>; close(): void };
