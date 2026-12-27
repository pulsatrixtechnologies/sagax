// The path a person chose for one of their own MCP servers (#9928), read by the
// form and by the server from the same text rule. An address with no choice
// keeps the rule it has (server/people/personal-mcp-path.ts): the internet,
// their Tailscale network, or a port of the computer they work on.
import { isLoopbackHost } from "./loopback-host.ts";
import { isTailnetAddress } from "./phone-transport.ts";

/** `enrolled`: a port of a computer they enrolled for remote access, written as
 * that computer's own loopback. `network`: an address of their private network,
 * opened from the computer where they run Sagax, never from the server. */
export type PersonalMcpVia = { path: "enrolled"; hostId: string } | { path: "network" };

/** The four places the form offers. */
export type PersonalMcpPathChoice = "public" | "computer" | "enrolled" | "network";

function hostOf(url: string): string {
  try {
    return new URL(url.trim()).hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  } catch {
    return "";
  }
}

const LOCAL_SUFFIXES = [".local", ".lan", ".home.arpa"];
// URL writes IPv4-mapped 127/8 in hex, e.g. ::ffff:7f00:1. Match the
// server's isLoopbackMediaHost when choosing and checking the form path.
const loopback = (host: string): boolean => host === "::1" || host.endsWith(".localhost")
  || isLoopbackHost(host) || /^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.test(host);

/** Whether an address is one of a private network, from its text alone: an RFC
 * 1918 or unique local address, or a name only a local network answers (one
 * label, `.local`, `.lan`, `.home.arpa`). Loopback, link-local (a cloud's
 * metadata address is one), a Tailscale range and every name the internet may
 * answer are not. */
export function urlOnPrivateNetwork(url: string): boolean {
  const host = hostOf(url);
  if (!host || loopback(host) || isTailnetAddress(host)) return false;
  if (host.includes(":")) return /^f[cd][0-9a-f]{2}:/.test(host);
  const parts = host.split(".");
  if (parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part))) {
    const [a, b] = parts.map(Number) as [number, number];
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  return parts.length === 1 || LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/** A Tailscale address, by name or by range: it keeps its own path, their node. */
export function urlReadsAsTailnet(url: string): boolean {
  const host = hostOf(url);
  return isTailnetAddress(host) || host.endsWith(".ts.net");
}

/** The place an address reads as while the person has chosen none. A Tailscale
 * address is their private network to them; the server keeps its own path. */
export function personalMcpPathOf(url: string): PersonalMcpPathChoice {
  if (loopback(hostOf(url))) return "computer";
  return urlReadsAsTailnet(url) || urlOnPrivateNetwork(url) ? "network" : "public";
}
