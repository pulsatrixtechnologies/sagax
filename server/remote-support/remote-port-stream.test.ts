// One byte stream to a port of an enrolled computer (#9928): the forwarder a
// remote session runs there, spoken by a real shell on this machine, against a
// real local port. The tunnel itself (tailcat) is left out: its argv is only
// replaced by a shell.
import { spawn } from "node:child_process";
import { createServer, type AddressInfo, type Server } from "node:net";
import { once } from "node:events";
import { afterEach, describe, expect, it } from "vitest";

import { decodeWindowsScript } from "./remote-session-probe.ts";
import { openPortStream, portForwardCommand, PORT_OPEN_MARK } from "./remote-port-stream.ts";

const servers: Server[] = [];
afterEach(() => { for (const server of servers.splice(0)) server.close(); });

async function listen(onLine: (line: Buffer) => Buffer, close = true): Promise<number> {
  const server = createServer((socket) => {
    socket.on("error", () => undefined);
    socket.once("data", (chunk: Buffer) => { if (close) socket.end(onLine(chunk)); else socket.write(onLine(chunk)); });
  });
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}
const shell = (command: string) => spawn("/bin/sh", ["-c", command], { stdio: ["pipe", "pipe", "ignore"] });
const read = async (stream: NodeJS.ReadableStream) => { const parts: Buffer[] = []; for await (const part of stream) parts.push(part as Buffer); return Buffer.concat(parts); };

describe.skipIf(process.platform === "win32")("the forwarder on a macOS or Linux computer", () => {
  it("carries the bytes both ways, binary included, and drops what the login shell printed first", async () => {
    const payload = Buffer.from([0, 255, 10, 13, 4, 26, 200]);
    const port = await listen((asked) => Buffer.concat([asked, payload]));
    const stream = await openPortStream({ spawn: () => shell(`echo welcome; ${portForwardCommand("linux", port)}`), openMs: 5_000 });
    stream.write(payload);
    expect(await read(stream)).toEqual(Buffer.concat([payload, payload]));
  });

  it("uses nc where bash cannot open a port", async () => {
    const port = await listen((asked) => Buffer.concat([Buffer.from("got "), asked]));
    const noBash = portForwardCommand("linux", port).replace(/^bash /, "no-such-bash ");
    const stream = await openPortStream({ spawn: () => shell(noBash), openMs: 5_000 });
    stream.write("ping");
    // nc waits for this side to leave, as a call does once it read its answer
    const [answer] = await once(stream, "data") as [Buffer];
    expect(answer.toString()).toBe("got ping");
    stream.destroy();
  });

  it("says that nothing answers there when the port is closed", async () => {
    const port = await listen(() => Buffer.alloc(0));
    servers.splice(0).forEach((server) => server.close());
    await expect(openPortStream({ spawn: () => shell(portForwardCommand("macos", port)), openMs: 5_000 })).rejects.toThrow(/nothing answers on that port/i);
  });

  it("ends the process when the caller leaves, and tells once it is gone", async () => {
    const port = await listen(() => Buffer.from("held"), false);
    const child = shell(portForwardCommand("linux", port));
    let gone = 0;
    const stream = await openPortStream({ spawn: () => child, openMs: 5_000, onGone: () => { gone += 1; } });
    stream.write("x");
    await once(stream, "data");
    stream.destroy();
    await once(child, "exit");
    await new Promise((resolve) => setImmediate(resolve));
    expect(gone).toBe(1);
  });

  it("stops at an abort, before the port opened too", async () => {
    const abort = new AbortController();
    const child = shell("sleep 30");
    const opening = openPortStream({ spawn: () => child, openMs: 20_000, signal: abort.signal });
    abort.abort();
    await expect(opening).rejects.toThrow();
    if (child.exitCode === null && child.signalCode === null) await once(child, "exit");
  });
});

describe("the forwarder's text", () => {
  it("holds the port and nothing a person typed", () => {
    for (const port of [0, 65_536, 1.5, Number.NaN]) expect(() => portForwardCommand("linux", port)).toThrow();
    expect(portForwardCommand("linux", 3000)).toContain("/dev/tcp/127.0.0.1/3000");
    const windows = decodeWindowsScript(portForwardCommand("windows", 3000))!;
    expect(windows).toContain("'127.0.0.1',3000");
    expect(windows).toContain(PORT_OPEN_MARK);
  });
});
