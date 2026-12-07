export type LoginDriver = "claudeAgent" | "codex" | "grokAgent" | "kimiAgent";
/** 2026-10-29: a person may keep two sign-ins on Grok (a personal grok.com
 * account and a team one), each with its own grok.com connectors. The first
 * one pays their turns; the second is reached through run_with_engine
 * (index.ts relayEnginesFor) and its connectors through the connector hub. */
export type LoginSlot = "primary" | "second";

export type ConnectorAccountChange =
  | { driver: LoginDriver; slot: LoginSlot; instanceId: string; signedIn: boolean }
  | { cleared: true };
