/** A sign-in waiting for its redirect, kept in memory by McpOAuthManager. */
export interface PendingFlow {
  name: string;
  account: string;
  serverUrl: string;
  verifier: string;
  redirectUri: string;
  createdAt: number;
  /** A phone's sign-in sheet (ASWebAuthenticationSession) waits for this
   * address; the callback redirects there instead of showing a page. */
  returnTo?: string;
  /** The page this flow opened, handed back when it is resumed. */
  authorizationUrl: string;
}

/** The sign-in left half-way that this one resumes: same account, server and
 * return addresses, and no client id typed in (that starts over). The caller
 * drops expired flows first. */
export function resumableFlow(
  flows: Iterable<PendingFlow>,
  wanted: { name: string; account: string; serverUrl: string; redirectUri: string; returnTo?: string; clientId?: string },
): PendingFlow | undefined {
  if (wanted.clientId) return undefined;
  return [...flows].find((flow) => flow.name === wanted.name && flow.account === wanted.account
    && flow.serverUrl === wanted.serverUrl && flow.redirectUri === wanted.redirectUri && flow.returnTo === wanted.returnTo);
}
