// One byte stream to a port of a computer reached by a remote session (#9928):
// the way a turn calls the MCP server a person runs on a computer they enrolled.
// The tunnel gives a command there and nothing more, so the command is a small
// fixed forwarder: it joins its stdin and stdout to that port of the computer's
// own loopback. Nothing is installed there, no port is opened on it, and the
// only value written in the command is the port number.
import type { ChildProcess } from "node:child_process";
import { Duplex } from "node:stream";

import type { RemoteSessionOs } from "../../shared/remote-session.ts";
import { windowsScriptCommand } from "./remote-session-probe.ts";

/** Printed on a line of its own once the port is open. Whatever comes before
 * it (a login shell's greeting) is not the server's, and is dropped. */
export const PORT_OPEN_MARK = "sagax-port-open";
/** The forwarder's exit code when nothing listens on that port. */
const PORT_CLOSED = 7;
const KILL_GRACE_MS = 2_000;
/** What a login shell may print before the mark. */
const GREETING_MAX = 64 * 1024;

export const PORT_CLOSED_TEXT = "Nothing answers on that port of that computer: start the MCP server there.";

/** The forwarder, for the OS of that computer. On macOS and Linux: bash opens
 * the port itself (/dev/tcp, bash 3.2 included); where it cannot, nc does. It
 * ends when the server closes, or when the caller's side does. */
export function portForwardCommand(os: RemoteSessionOs, port: number): string {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("not a port");
  if (os === "windows") {
    return windowsScriptCommand([
      "$ErrorActionPreference='Stop'",
      "$c=New-Object System.Net.Sockets.TcpClient",
      `try{$c.Connect('127.0.0.1',${port})}catch{try{$c=New-Object System.Net.Sockets.TcpClient([System.Net.Sockets.AddressFamily]::InterNetworkV6);$c.Connect('::1',${port})}catch{[Environment]::Exit(${PORT_CLOSED})}}`,
      "$c.NoDelay=$true",
      "$n=$c.GetStream()",
      "$in=[Console]::OpenStandardInput()",
      "$out=[Console]::OpenStandardOutput()",
      `$m=[Text.Encoding]::ASCII.GetBytes("${PORT_OPEN_MARK}\`n")`,
      "$out.Write($m,0,$m.Length);$out.Flush()",
      "$up=$in.CopyToAsync($n)",
      "$down=$n.CopyToAsync($out)",
      "try{[void][System.Threading.Tasks.Task]::WaitAny([System.Threading.Tasks.Task[]]@($up,$down));$out.Flush()}catch{}",
      "[Environment]::Exit(0)",
    ].join("\n"));
  }
  const bash = [
    `{ exec 3<>/dev/tcp/127.0.0.1/${port}; } 2>/dev/null || { exec 3<>/dev/tcp/::1/${port}; } 2>/dev/null || exit ${PORT_CLOSED}`,
    "exec 4<&0",
    `echo ${PORT_OPEN_MARK}`,
    // each direction in its own process; the first to end ends both
    "cat <&3 & down=$!",
    "{ cat <&4 >&3; kill $down; } >/dev/null 2>&1 & up=$!",
    "wait $down 2>/dev/null",
    "exec 3>&- 4<&-",
    "kill $up 2>/dev/null",
    "exit 0",
  ].join("; ").replaceAll("&;", "&");
  const nc = `command -v nc >/dev/null 2>&1 && nc -z 127.0.0.1 ${port} >/dev/null 2>&1 || exit ${PORT_CLOSED}; echo ${PORT_OPEN_MARK}; exec nc 127.0.0.1 ${port}`;
  return `bash -c '${bash}' 2>/dev/null || sh -c '${nc}'`;
}

export type SpawnPortStream = (argv: string[]) => ChildProcess;

/** The stream, once the port of that computer is open. `onGone` runs once, when
 * the process is gone: only then may the tunnel carry another call. */
export function openPortStream(input: { spawn: () => ChildProcess; openMs: number; signal?: AbortSignal; onGone?: () => void }): Promise<Duplex> {
  return new Promise<Duplex>((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = input.spawn();
    } catch (error) {
      input.onGone?.();
      reject(error instanceof Error ? error : new Error("the path to that computer could not start"));
      return;
    }
    const { stdin, stdout } = child;
    let stream: Duplex | null = null;
    let before = Buffer.alloc(0);
    let gone = false;
    let killer: NodeJS.Timeout | undefined;
    const kill = () => {
      if (gone || killer) return;
      try { child.kill("SIGTERM"); } catch { /* already gone */ }
      killer = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* already gone */ } }, KILL_GRACE_MS);
      killer.unref?.();
    };
    const fail = (message: string) => {
      clearTimeout(timer);
      if (stream) stream.destroy(new Error(message));
      else reject(new Error(message));
      kill();
    };
    const onAbort = () => fail("The remote session closed.");
    const ended = (code: number | null) => {
      if (gone) return;
      gone = true;
      clearTimeout(killer);
      input.signal?.removeEventListener("abort", onAbort);
      input.onGone?.();
      if (stream) stream.push(null);
      else fail(code === PORT_CLOSED ? PORT_CLOSED_TEXT : "That computer did not open a path to its MCP server.");
    };
    const timer = setTimeout(() => fail("That computer did not open a path to its MCP server in time."), input.openMs);
    timer.unref?.();
    child.once("error", () => ended(null));
    child.once("close", (code) => ended(code));
    // stopped from here: what it started may keep its output open for a while
    child.once("exit", (code) => { if (killer) { stdout?.destroy(); ended(code); } });
    if (input.signal?.aborted) onAbort();
    else input.signal?.addEventListener("abort", onAbort, { once: true });
    if (!stdin || !stdout) { fail("That computer did not open a path to its MCP server."); return; }
    stdin.on("error", () => { /* the process left; its close follows */ });
    stdout.on("error", () => { /* the same */ });
    stdout.on("data", (chunk: Buffer) => {
      if (stream) {
        if (!stream.push(chunk)) stdout.pause();
        return;
      }
      before = Buffer.concat([before, chunk]);
      const at = markEnd(before);
      if (at < 0) {
        if (before.length > GREETING_MAX) fail("That computer did not open a path to its MCP server.");
        return;
      }
      clearTimeout(timer);
      stream = new Duplex({
        read: () => { stdout.resume(); },
        write: (data: Buffer, _encoding, done) => { stdin.write(data, () => done()); },
        destroy: (error, done) => { kill(); done(error); },
      });
      if (before.length > at) stream.push(before.subarray(at));
      before = Buffer.alloc(0);
      resolve(stream);
    });
  });
}

/** Where the server's own bytes start: after the mark's line, or -1. */
function markEnd(read: Buffer): number {
  const at = read.indexOf(PORT_OPEN_MARK);
  if (at < 0) return -1;
  const line = read.indexOf(0x0a, at);
  return line < 0 ? -1 : line + 1;
}
