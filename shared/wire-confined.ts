/** The card field for what a confined turn wants to write or install. Kept out of
 * shared/wire.ts, which is at its line pin. wire.ts imports this module so every
 * program that reads the card sees the field. */
declare module "./wire.ts" {
  interface OptionCardData {
    /** What a turn from an email or a phone message wants to write or install,
     * waiting for the person's yes (server/approvals/confined-writes.ts). */
    confinedRequest?: { kind: string; context?: "heard" | "outside"; effective?: string };
    /** Separate Always allow for one configured tool or for that tool by email. */
    ownerRuleTool?: { tool: string; scope: Record<string, string>; description: string; from?: "unproven" | "hold" | "origin" };
  }
  interface WireMessage {
    /** Beside `confinedFrom`, on a line a confined turn with no line of its own went on from: where what that turn works
     * from comes from, when nothing proves its sender; null when it is an email's or a trigger's. */
    confinedSource?: string | null;
  }
}

export {};
