// @ts-nocheck
/** pokeScreenPoller (#1388). Pure move from server/index.ts. */
export type Host = Record<string, any>;

export function createPokeScreenPoller(getHost: () => Host): any {
function pokeScreenPoller(threadId: string, touches: boolean, surface: "browser" | "computer", pictured: boolean) {
  const host = getHost();

  const entry = host.screenPollers.get(threadId);
  if (!entry) return;
  // Reading a page refreshes the preview without requesting a closing image.
  if (pictured) entry.touched = true;
  // Picture the surface the tool acted on. Only a touching tool moves this:
  // a status read on the computer must not redirect the picture away from a
  // page the browser is still showing.
  if (touches && surface) entry.surface = surface;
  void Promise.resolve(entry.capture()).catch(host.reportBackgroundError);

}
  return pokeScreenPoller;
}
