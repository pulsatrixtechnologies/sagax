// The ChatGPT credit balance in a Codex usage answer (#9728):
// `credits: { has_credits, unlimited, balance }`, the balance a decimal
// string. Null is "not returned", never zero. Unlimited credits have no
// balance, whatever the field says.
export function codexCreditBalance(credits: unknown): number | null {
  if (!credits || typeof credits !== "object") return null;
  const { balance, unlimited } = credits as { balance?: unknown; unlimited?: unknown };
  if (unlimited === true) return null;
  const value = typeof balance === "number" ? balance : typeof balance === "string" && balance.trim() ? Number(balance) : NaN;
  return Number.isFinite(value) && value >= 0 ? value : null;
}
