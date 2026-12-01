// @ts-nocheck
/** applyDesktopMutationTokenMessage (#1388). Pure move from server/index.ts. */
import { desktopMutationCapabilities } from "../desktop-mutation-capabilities.ts";
export type Host = Record<string, any>;

export function createApplyDesktopMutationTokenMessage(getHost: () => Host): any {
function applyDesktopMutationTokenMessage(raw: unknown) {
  const host = getHost();

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  if ((raw as Record<string, unknown>).type !== "openmausbot:desktop-mutation-token") return false;
  const capabilities = desktopMutationCapabilities(raw);
  if (!capabilities) throw new Error("invalid desktop mutation capabilities");
  host.desktopMutationToken = capabilities.token;
  host.companionMutationToken = capabilities.companionToken;
  // The app is waiting on this answer before it calls its own boot good.
  host.postDesktopPrivateMessage({ type: "openmausbot:desktop-mutation-token-accepted" });
  return true;

}
  return applyDesktopMutationTokenMessage;
}
