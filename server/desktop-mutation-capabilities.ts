// The mutation capability the desktop app hands its own server, over the
// private parent port: this app's own capability, and the phone relay's.
//
// One message carries both, and both must be there. A half pair would leave the
// server holding a capability its desktop never agreed to, and the desktop
// cannot tell that apart from a capability that never arrived: it has already
// opened its window by then. So an incomplete pair is refused here, in the one
// place that reads the message, and the desktop waits for the server to say it
// took the pair (electron/server-boot-probe.mjs, confirmDesktopAuthorization).
const capabilityPattern = /^[A-Za-z0-9_-]{43}$/;

export function desktopMutationCapabilities(message: unknown) {
  if (!message || typeof message !== "object" || Array.isArray(message)) return null;
  const { type, token, companionToken } = message as Record<string, unknown>;
  if (type !== "openmausbot:desktop-mutation-token" ||
      typeof token !== "string" || !capabilityPattern.test(token) ||
      typeof companionToken !== "string" || !capabilityPattern.test(companionToken)) return null;
  return { token, companionToken };
}
