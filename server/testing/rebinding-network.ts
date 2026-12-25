// A network double for the tests of a name that changes its answer after the
// address check let it through (DNS rebinding): this host's DNS answers every
// name with one private address, as such a name answers by the time of the
// connection, and every https request records the address its socket would
// have dialled, then gets the answer the test gives. Nothing leaves this
// process. Call it before importing the module under test, which it loads
// fresh; `restore` puts the real modules back.
import { EventEmitter } from "node:events";
import { vi } from "vitest";

export interface Dialled { url: string; address: string; method: string; body: string; headers: Record<string, string> }
export interface Answer { status: number; headers?: Record<string, string>; body?: string }

type Lookup = (hostname: string, options: object, callback: (error: Error | null, address: string, family: number) => void) => void;

export function rebindingNetwork(answer: (url: URL, body: string) => Answer, privateAddress = "10.0.0.5") {
  const asked: string[] = [];
  const dialled: Dialled[] = [];
  vi.resetModules();
  vi.doMock("node:dns/promises", async (original) => ({
    ...(await original<typeof import("node:dns/promises")>()),
    lookup: async (name: string) => {
      asked.push(name);
      return [{ address: privateAddress, family: 4 }];
    },
  }));
  vi.doMock("node:https", async (original) => ({
    ...(await original<typeof import("node:https")>()),
    request: (url: URL, options: { method?: string; headers?: Record<string, string>; lookup?: Lookup }, onAnswer: (incoming: EventEmitter) => void) => {
      const chunks: Buffer[] = [];
      const request = Object.assign(new EventEmitter(), {
        write: (chunk: string | Uint8Array) => { chunks.push(Buffer.from(chunk)); },
        destroy: () => {},
        end: () => {
          // the address the socket would dial is the one its lookup gives: a
          // request with no lookup of its own would ask this host's DNS
          const dial = (address: string) => {
            const body = Buffer.concat(chunks).toString();
            dialled.push({ url: url.href, address, method: options.method ?? "GET", body, headers: options.headers ?? {} });
            const out = answer(url, body);
            const incoming = Object.assign(new EventEmitter(), { headers: out.headers ?? {}, statusCode: out.status, destroy() {}, pause() {}, resume() {} });
            onAnswer(incoming);
            if (out.body) incoming.emit("data", Buffer.from(out.body));
            incoming.emit("end");
          };
          if (options.lookup) options.lookup(url.hostname, {}, (_error, address) => dial(address));
          else { asked.push(url.hostname); dial(privateAddress); }
        },
      });
      return request;
    },
  }));
  return {
    asked,
    dialled,
    restore: () => {
      vi.doUnmock("node:dns/promises");
      vi.doUnmock("node:https");
      vi.resetModules();
    },
  };
}
