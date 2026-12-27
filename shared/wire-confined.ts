/** The card field for what a confined turn wants to write or install. Kept out of
 * shared/wire.ts, which is at its line pin. wire.ts imports this module so every
 * program that reads the card sees the field. */
declare module "./wire.ts" {
  interface OptionCardData {
    /** What a turn from an email or a phone message wants to write or install,
     * waiting for the person's yes (server/approvals/confined-writes.ts). */
    confinedRequest?: { kind: string; effective?: string };
    /** The second Always allow of a request that came by email: every request of that tool that comes by email, never
     * another tool, another bot or another channel (server/approvals/mail-rule.ts). */
    ownerRuleTool?: { tool: string; scope: Record<string, string>; description: string; from?: "unproven" };
  }
}

export {};
