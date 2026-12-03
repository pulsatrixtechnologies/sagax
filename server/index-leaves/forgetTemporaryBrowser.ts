// @ts-nocheck
/** forgetTemporaryBrowser (#1388). Pure move from server/index.ts. */
export type Host = Record<string, any>;

export function createForgetTemporaryBrowser(getHost: () => Host): any {
async function forgetTemporaryBrowser(botId: string, pendingSession?: string) {
  const host = getHost();
  const { browserEngineEncryptionKey, browserEngineStatus, clearBrowserSessionState } = host;

  const currentSession = host.temporaryBrowserSessions.get(botId);
  const session = pendingSession ?? currentSession;
  if (!session) return true;
  for (const [owner, activeSession] of host.temporaryBrowserSessions) {
    if (owner !== botId && activeSession === session) return false;
  }
  const forget = () => {
    if (host.temporaryBrowserSessions.get(botId) === session) host.temporaryBrowserSessions.delete(botId);
    host.usedBrowserSessions.delete(session);
  };
  if (!pendingSession) forget();
  const engine = browserEngineStatus();
  if (engine.kind !== "ready") return pendingSession === undefined;
  const closed = await clearBrowserSessionState(engine.binaryPath, session, {
    env: { PATH: host.augmentedPath() }, encryptionKey: browserEngineEncryptionKey()
  });
  if (closed) {
    await host.browserRuntime.close(session);
    forget();
  } else if (!pendingSession) {
    console.warn(`temporary browser ${session}: could not close its session; run agent-browser --session ${session} close on this server`);
  }
  return closed;

}
  return forgetTemporaryBrowser;
}
