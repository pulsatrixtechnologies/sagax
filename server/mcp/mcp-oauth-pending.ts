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
  /** Whether the app signs in from a public address, read when it started: a
   * start from another public address (or none) resumes past it. */
  publicUrl: string | null;
  /** The address the app calls back to, when that is not the address the start
   * asked (an identity signs in from its own document, which lists the app's
   * public callback). A start whose callback answer differs resumes past it. */
  answeredRedirectUri?: string;
}

/** The sign-in left half-way that this one resumes: same account, server and
 * return addresses, and no client id typed in (that starts over). The caller
 * drops expired flows first. */
export function resumableFlow(
  flows: Iterable<PendingFlow>,
  wanted: { name: string; account: string; serverUrl: string; redirectUri: string; returnTo?: string; clientId?: string; publicUrl?: string | null; answeredRedirectUri?: string },
): PendingFlow | undefined {
  if (wanted.clientId) return undefined;
  return [...flows].find((flow) => flow.name === wanted.name && flow.account === wanted.account
    && flow.serverUrl === wanted.serverUrl && flow.redirectUri === wanted.redirectUri && flow.returnTo === wanted.returnTo
    && flow.publicUrl === (wanted.publicUrl === undefined ? flow.publicUrl : wanted.publicUrl)
    && flow.answeredRedirectUri === (wanted.answeredRedirectUri === undefined ? flow.answeredRedirectUri : wanted.answeredRedirectUri));
}
