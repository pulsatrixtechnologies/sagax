/** What pairingLabels reads of a pairing code. The whole record is PairingCode
 * in ./sessions.ts, which imports this file: naming the fields here keeps this
 * file from importing it back (an import cycle otherwise). */
interface PairingLabelSource {
  label: string;
  scopes: readonly string[];
  browser?: boolean;
  idp?: unknown;
  principalId?: string;
}

/** A device's name as the sessions list shows it: what a client sent, less
 * control and bidirectional-formatting characters. */
export function deviceLabel(value: string | undefined): string {
  return (value ?? "").replace(/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, "").trim();
}

/** Only a named local client code supplies a chat name. Account names belong to their provider. */
export function pairingLabels(pairing: PairingLabelSource, device?: string, fallback?: string) {
  const name = deviceLabel(pairing.label);
  const namedClient = !pairing.browser && !pairing.idp && !pairing.principalId && !pairing.scopes.includes("admin");
  return {
    label: (deviceLabel(device) || name || deviceLabel(fallback) || "Unnamed device").slice(0, 80),
    ...(namedClient && name && name === pairing.label ? { pairingName: name } : {}),
  };
}
