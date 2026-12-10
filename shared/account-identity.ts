// One rule for "is this the same account" (M-20261209-024: two accounts shown
// for one). The model menu's account list (buildSections.ts), the usage table
// (src/lib/usage-pill.ts accountDetails) and Settings > Usage's one row per
// account (src/lib/plan-usage.ts oneRowPerAccount) all read it, so a sign-in
// is one account everywhere or nowhere.

export interface AccountIdentityInput {
  instanceId: string;
  /** The address the sign-in reports, when it reports one. */
  email?: string | null;
  /** #4415: this engine reads the same sign-in as the engine named here. */
  sharesSignInWith?: string | null;
  /** On an organization server the viewer's own shared sign-in decides; the
   * snapshot there may be the server's own sign-in, so the address is not read. */
  orgMode?: boolean;
}

/** The key two sign-ins share when they are one account: the shared sign-in
 * (organization server), else the same address (solo server), else the
 * instance itself. */
export function accountIdentityKey(input: AccountIdentityInput): string {
  if (input.orgMode) return `sign-in:${input.sharesSignInWith ?? input.instanceId}`;
  const email = input.email?.trim().toLowerCase();
  return email ? `email:${email}` : `instance:${input.instanceId}`;
}
