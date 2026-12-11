import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { hostOnThisNetwork } from "../../shared/desktop-local-models.ts";

/** Connect to the checked numeric address. A second lookup at fetch time
 * could return a different destination. Redirects must never carry a key. */
export async function fetchLocalModel(
  input: string, init: RequestInit, send: typeof fetch = fetch,
  resolve = async (host: string) => lookup(host, { all: true }),
): Promise<Response> {
  const url = new URL(input);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (url.protocol !== "http:" || !url.port || url.username || url.password || !hostOnThisNetwork(host)) {
    throw new Error("Invalid local model address");
  }
  if (!isIP(host)) {
    const addresses = host === "localhost" ? [{ address: "127.0.0.1" }] : await resolve(host);
    if (!addresses.length || addresses.some(({ address }) => !isIP(address) || !hostOnThisNetwork(address))) {
      throw new Error("Invalid local model destination");
    }
    const address = addresses[0]!.address;
    url.hostname = isIP(address) === 6 ? `[${address}]` : address;
    if (url.hostname.replace(/^\[|\]$/g, "") !== address) throw new Error("Invalid local model address");
  }
  init.signal?.throwIfAborted();
  return send(url.href, { ...init, redirect: "error" });
}
