// How a call that starts on the Sagax host reaches a MCP server inside one
// person's Tailscale network: it is dialed inside *their* server environment,
// through the userspace node that already runs there
// (server/bots/bot-tailscale-sandbox.ts). The host has no node on their tailnet,
// and the sandbox's proxy is a socket inside that sandbox, so the dial rides
// sandboxd's signed stdio stream: a byte pipe between this process and one
// command inside their sandbox (server/sandbox/sandbox-stdio-mcp.ts runs another
// command the same way).
//
// The command is a plain TCP forwarder to the tailscaled HTTP proxy listening
// inside that sandbox. It parses nothing: the caller puts an absolute-form proxy
// request, or a CONNECT, on the pipe, and tailscaled carries it to the
// destination over the person's own WireGuard link, and nobody else's. Parsing
// nothing is also what lets a streaming answer (SSE) flow as it arrives.
import { SANDBOX_TAILNET_PROXY_PORT } from "../bots/bot-tailscale-sandbox.ts";
import type { SandboxStdioSpec } from "./sandboxd-core.ts";

/** The variable the proxy port travels in: sandboxd takes `SAGAX_*` only
 * (server/sandboxd.ts), and the forwarder needs no other argument. */
export const TAILNET_PROXY_PORT_ENV = "SAGAX_TS_PROXY_PORT";

/** `node -e` source of the forwarder: stdin to the proxy, the proxy's answer to
 * stdout, and the process ends when either side does. */
export const TAILNET_FORWARDER = [
  'const net = require("node:net");',
  `const port = Number(process.env.${TAILNET_PROXY_PORT_ENV} || ${SANDBOX_TAILNET_PROXY_PORT});`,
  'let sent = false;',
  'let answered = false;',
  'const finish = () => { socket.destroy(); process.stdin.destroy(); };',
  // the request is fully sent when stdin ends, and the answer may still be on
  // its way: the call is over only when both sides are
  'const whenDone = () => { if (sent && answered) finish(); };',
  'const socket = net.connect(port, "127.0.0.1", () => process.stdin.pipe(socket, { end: false }));',
  'socket.pipe(process.stdout);',
  'socket.on("end", () => { answered = true; whenDone(); });',
  'socket.on("close", finish).on("error", finish);',
  'process.stdin.on("end", () => { sent = true; whenDone(); });',
  'process.stdin.on("error", finish);',
  'process.stdout.on("error", finish);',
].join(" ");

/** The sandbox command that opens one tailnet call: no argv of the caller's
 * reaches it, so nothing of a saved address leaves this process. */
export function tailnetDialSpec(): SandboxStdioSpec {
  // sandboxd takes 1 to 65 argv strings of at most 4096 bytes each; this is
  // three short strings and the port in the environment.
  return { argv: ["node", "-e", TAILNET_FORWARDER], env: { [TAILNET_PROXY_PORT_ENV]: String(SANDBOX_TAILNET_PROXY_PORT) } };
}
