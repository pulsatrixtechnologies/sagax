// The link client calls the Perspicax MCP module needs, in a leaf file so that
// perspicax-mcp.ts and perspicax-routine-session.ts do not import each other.
import type { ExchangeResult } from "./perspicax-link.ts";

/** The link client calls this module needs (PerspicaxDirectory). */
export interface PerspicaxMcpLink {
  exchangeToken(subjectToken: string): Promise<ExchangeResult>;
  revokeExchanged(token: string): Promise<boolean>;
  mcpEndpoint(): string;
}
