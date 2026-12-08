// A vault listing as a bot reads it through sagax_settings (#1545), moved out
// of shared/settings-actions.ts unchanged: names, sites, what it holds and
// which bots may use it; never a user name, a card, an address or a contact.
export function vaultListing(value: unknown): unknown {
  const one = (row: unknown) => {
    const r = (row ?? {}) as Record<string, unknown>;
    return { id: r.id, kind: r.kind, name: r.name, domains: r.domains, hasPassword: r.hasPassword, hasTotp: r.hasTotp, hasApiKey: r.hasApiKey, hasNotes: r.hasNotes, source: r.source, grants: r.grants };
  };
  return Array.isArray(value) ? value.map(one) : value && typeof value === "object" ? one(value) : value;
}
