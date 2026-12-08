// The composer reads this when the person sends. The model menu publishes
// it for the conversation on screen. A routine, a webhook or a wake never
// comes through here, so their backup engine is unchanged. [M-20261207-077]

export interface AccountHoldGate {
  held: true;
  open: () => void;
}

const gates = new Map<string, AccountHoldGate>();

export function accountHoldKey(botId: string, threadId: string | undefined): string {
  return `${botId}:${threadId ?? ""}`;
}

export function publishAccountHold(key: string, gate: AccountHoldGate | null): void {
  if (gate) gates.set(key, gate);
  else gates.delete(key);
}

export function accountHoldGate(key: string): AccountHoldGate | undefined {
  return gates.get(key);
}
