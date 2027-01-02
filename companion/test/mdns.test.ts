// mDNS responder contract. The wire format is the part with no room for
// "close enough" — a browser either parses the packet or the service is
// invisible — so it is tested byte by byte, against packets built by hand
// rather than by the encoder under test.
import { createHmac } from "node:crypto";
import { createSocket } from "node:dgram";
import { EventEmitter } from "node:events";
import type { NetworkInterfaceInfoIPv4 } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { lanAddresses, tailscaleAddress } from "../src/listener.ts";
import {
  advertisableAddresses,
  announcement,
  answersFor,
  clampBytes,
  decodeMessage,
  defaultHostName,
  dnsLabel,
  encodeName,
  encodeResponse,
  isOnLink,
  MdnsResponder,
  SERVICE_ENUMERATION,
  serviceRecords,
  TYPE,
  type ServiceInfo,
} from "../src/mdns.ts";

const service: ServiceInfo = {
  name: "Milind's computer",
  type: "_openmausbot._tcp",
  port: 8800,
  host: "openmausbot-1a2b3c4d.local",
  addresses: ["192.168.1.42"],
  txt: ["v=1", "name=Milind's computer"],
};

const INSTANCE = "Milind's computer._openmausbot._tcp.local";
const SERVICE_NAME = "_openmausbot._tcp.local";

/** A query packet, built by hand so the decoder is tested against the
 * format rather than against our own encoder. */
function query(name: string, type: number, opts: { id?: number; unicast?: boolean } = {}): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(opts.id ?? 0, 0);
  header.writeUInt16BE(0, 2); // QR=0, a question
  header.writeUInt16BE(1, 4);
  const suffix = Buffer.alloc(4);
  suffix.writeUInt16BE(type, 0);
  suffix.writeUInt16BE(opts.unicast ? 0x8001 : 1, 2);
  return Buffer.concat([header, encodeName(name), suffix]);
}

/** Read the records out of a response packet — again by hand. */
function parseResponse(buf: Buffer) {
  const questionCount = buf.readUInt16BE(4);
  const answerCount = buf.readUInt16BE(6);
  const additionalCount = buf.readUInt16BE(10);
  let offset = 12;

  const readName = (): string => {
    const labels: string[] = [];
    for (;;) {
      const length = buf[offset];
      if (length === 0) {
        offset += 1;
        break;
      }
      labels.push(buf.toString("utf8", offset + 1, offset + 1 + length));
      offset += 1 + length;
    }
    return labels.join(".");
  };

  for (let i = 0; i < questionCount; i++) {
    readName();
    offset += 4;
  }

  const records: Array<{ name: string; type: number; klass: number; ttl: number; rdata: Buffer }> = [];
  for (let i = 0; i < answerCount + additionalCount; i++) {
    const name = readName();
    const type = buf.readUInt16BE(offset);
    const klass = buf.readUInt16BE(offset + 2);
    const ttl = buf.readUInt32BE(offset + 4);
    const length = buf.readUInt16BE(offset + 8);
    const rdata = buf.subarray(offset + 10, offset + 10 + length);
    offset += 10 + length;
    records.push({ name, type, klass, ttl, rdata });
  }
  return { id: buf.readUInt16BE(0), flags: buf.readUInt16BE(2), questionCount, answerCount, records };
}

describe("wire format", () => {
  it("encodes names as length-prefixed labels", () => {
    expect(encodeName("a.bc")).toEqual(Buffer.from([1, 0x61, 2, 0x62, 0x63, 0]));
    expect(encodeName("")).toEqual(Buffer.from([0]));
    expect(() => encodeName("x".repeat(64))).toThrow(/63 bytes/);
  });

  it("decodes a question, QU bit included", () => {
    const decoded = decodeMessage(query(SERVICE_NAME, TYPE.PTR, { id: 7 }));
    expect(decoded).toMatchObject({ id: 7, response: false });
    expect(decoded!.questions).toEqual([{ name: SERVICE_NAME, type: TYPE.PTR, unicast: false }]);

    const direct = decodeMessage(query(SERVICE_NAME, TYPE.PTR, { unicast: true }));
    expect(direct!.questions[0].unicast).toBe(true);
  });

  it("follows a compression pointer without following it forever", () => {
    // question name is a pointer to offset 12, where the real name sits
    const name = encodeName(SERVICE_NAME);
    const header = Buffer.alloc(12);
    header.writeUInt16BE(1, 4);
    const suffix = Buffer.alloc(4);
    suffix.writeUInt16BE(TYPE.PTR, 0);
    suffix.writeUInt16BE(1, 2);
    // layout: header(12) | pointer(2) | type+class(4) | the name it points at
    const pointer = Buffer.from([0xc0, 12 + 2 + 4]);
    const packet = Buffer.concat([header, pointer, suffix, name]);
    expect(decodeMessage(packet)!.questions[0].name).toBe(SERVICE_NAME);

    // a pointer to itself must not hang the socket handler
    const loop = Buffer.concat([header, Buffer.from([0xc0, 12]), suffix]);
    expect(decodeMessage(loop)).toBeNull();
  });

  it("returns null for anything it cannot read, rather than throwing", () => {
    // these arrive unauthenticated from the local network
    expect(decodeMessage(Buffer.alloc(0))).toBeNull();
    expect(decodeMessage(Buffer.alloc(5))).toBeNull();
    expect(decodeMessage(Buffer.from([0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0]))).toBeNull();
    // a label claiming more bytes than the packet holds
    const oneQuestion = Buffer.alloc(12);
    oneQuestion.writeUInt16BE(1, 4);
    expect(decodeMessage(Buffer.concat([oneQuestion, Buffer.from([40, 0x61])]))).toBeNull();
    // a header promising questions that were never written
    const liar = Buffer.alloc(12);
    liar.writeUInt16BE(9, 4);
    expect(decodeMessage(liar)).toBeNull();
  });

  it("encodes each record type the way a browser expects to read it", () => {
    const { ptr, srv, txt, addresses } = serviceRecords(service);
    const parsed = parseResponse(encodeResponse([ptr, srv, txt, ...addresses]));

    expect(parsed.flags).toBe(0x8400); // response, authoritative
    expect(parsed.answerCount).toBe(4);

    const [ptrRec, srvRec, txtRec, aRec] = parsed.records;
    // Class IN throughout, but the cache-flush bit is not an invariant: the
    // service PTR is a shared record and RFC 6762 §10.2 forbids the bit on
    // one, because flushing it discards the instances *other* computers
    // advertised under the same name. The records named after this machine
    // are ours to replace.
    expect(ptrRec.klass).toBe(0x0001);
    for (const record of [srvRec, txtRec, aRec]) expect(record.klass).toBe(0x8001);

    expect(ptrRec).toMatchObject({ name: SERVICE_NAME, type: TYPE.PTR, ttl: 4500 });

    expect(srvRec).toMatchObject({ name: INSTANCE, type: TYPE.SRV, ttl: 120 });
    expect(srvRec.rdata.readUInt16BE(0)).toBe(0); // priority
    expect(srvRec.rdata.readUInt16BE(2)).toBe(0); // weight
    expect(srvRec.rdata.readUInt16BE(4)).toBe(8800);

    expect(txtRec.type).toBe(TYPE.TXT);
    expect(txtRec.rdata[0]).toBe(3); // "v=1" is length-prefixed
    expect(txtRec.rdata.toString("utf8", 1, 4)).toBe("v=1");

    expect(aRec).toMatchObject({ name: service.host, type: TYPE.A, ttl: 120 });
    expect([...aRec.rdata]).toEqual([192, 168, 1, 42]);
  });

  it("writes a goodbye as the same records with a zero TTL", () => {
    const parsed = parseResponse(encodeResponse(announcement(service), [], { ttl: 0 }));
    expect(parsed.records).toHaveLength(4);
    for (const record of parsed.records) expect(record.ttl).toBe(0);
    // TTL 0 is how a shared record is withdrawn (§10.1); the flush bit is
    // still not the way to do it, and the goodbye uses the same encoder.
    expect(parsed.records.find((r) => r.type === TYPE.PTR)!.klass).toBe(0x0001);
  });

  it("keeps the cache-flush bit off every record of a legacy-unicast reply", () => {
    const { ptr, srv, txt, addresses } = serviceRecords(service);
    const { id, questions } = decodeMessage(query(SERVICE_NAME, TYPE.PTR, { id: 42 }))!;
    const parsed = parseResponse(encodeResponse([ptr], [srv, txt, ...addresses], { id, questions, legacy: true }));

    // RFC 6762 §6.7: the asker is a plain DNS resolver. It has no mDNS cache
    // to invalidate, and it reads the top class bit as part of the class —
    // so not one record here may set it, unique or shared.
    expect(parsed.id).toBe(42);
    expect(parsed.questionCount).toBe(1);
    expect(parsed.records).toHaveLength(4);
    for (const record of parsed.records) expect(record.klass).toBe(0x0001);
  });

  it("leaves the enumeration PTR unflushed too — it is shared widest of all", () => {
    const { answers } = answersFor(decodeMessage(query(SERVICE_ENUMERATION, TYPE.PTR))!, service);
    const [record] = parseResponse(encodeResponse(answers)).records;
    // every service type on the network answers this name, not just ours
    expect(record).toMatchObject({ name: SERVICE_ENUMERATION, type: TYPE.PTR, klass: 0x0001 });
  });

  it("encodes an empty TXT as one empty string, not zero bytes", () => {
    const [record] = parseResponse(encodeResponse([{ name: INSTANCE, type: TYPE.TXT, data: [] }])).records;
    expect([...record.rdata]).toEqual([0]);
  });
});

describe("answersFor", () => {
  const ask = (name: string, type: number) => answersFor(decodeMessage(query(name, type))!, service);

  it("answers a browse with the resolution attached", () => {
    const { answers, additionals } = ask(SERVICE_NAME, TYPE.PTR);
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ type: TYPE.PTR, data: INSTANCE });
    // SRV + TXT + A ride along so browsing resolves in one round trip
    expect(additionals.map((r) => r.type).sort()).toEqual([TYPE.A, TYPE.TXT, TYPE.SRV].sort());
  });

  it("answers a resolve, and an address lookup", () => {
    const srv = ask(INSTANCE, TYPE.SRV);
    expect(srv.answers[0]).toMatchObject({ type: TYPE.SRV, data: { port: 8800, target: service.host } });
    expect(srv.additionals[0]).toMatchObject({ type: TYPE.A });

    expect(ask(INSTANCE, TYPE.TXT).answers[0]).toMatchObject({ type: TYPE.TXT });
    expect(ask(service.host, TYPE.A).answers[0]).toMatchObject({ type: TYPE.A, data: "192.168.1.42" });
  });

  it("answers ANY with everything about that name, and never twice", () => {
    const { answers, additionals } = ask(INSTANCE, TYPE.ANY);
    expect(answers.map((r) => r.type).sort()).toEqual([TYPE.TXT, TYPE.SRV].sort());
    // the A record is an additional, so it must not also be an answer
    expect(additionals.map((r) => r.type)).toEqual([TYPE.A]);
  });

  it("takes part in service-type enumeration", () => {
    const { answers } = ask(SERVICE_ENUMERATION, TYPE.PTR);
    expect(answers[0]).toMatchObject({ name: SERVICE_ENUMERATION, data: SERVICE_NAME });
  });

  it("matches names case-insensitively, as DNS does", () => {
    expect(ask(SERVICE_NAME.toUpperCase(), TYPE.PTR).answers).toHaveLength(1);
  });

  it("stays silent about anything that is not ours", () => {
    expect(ask("_ssh._tcp.local", TYPE.PTR).answers).toEqual([]);
    expect(ask("someone-else.local", TYPE.A).answers).toEqual([]);
    // right name, wrong type
    expect(ask(service.host, TYPE.SRV).answers).toEqual([]);
    // and we answer questions, not other people's answers
    const response = decodeMessage(encodeResponse(announcement(service)))!;
    expect(answersFor({ ...response, response: true, questions: [] }, service).answers).toEqual([]);
  });
});

describe("naming", () => {
  it("keeps an instance name to a single valid label", () => {
    // a dot would silently split the name into two labels
    expect(dnsLabel("Dr. Smith's computer")).toBe("Dr  Smith's computer");
    // A split surrogate becomes a replacement character in the advertised name.
    const prefix = "é".repeat(30);
    expect(dnsLabel(prefix + "🌙")).toBe(prefix);
    expect(dnsLabel("x".repeat(200)).length).toBeLessThanOrEqual(63);
    expect(Buffer.byteLength(dnsLabel("é".repeat(60)), "utf8")).toBeLessThanOrEqual(63);
    expect(dnsLabel("")).toBe("Sagax");
    expect(dnsLabel("   ")).toBe("Sagax");
  });

  it("claims a host name the system responder will not fight us for", () => {
    const name = defaultHostName("Milinds-MacBook-Pro");
    expect(name).toMatch(/^openmausbot-[0-9a-f]{8}\.local$/);
    // stable across restarts, distinct per machine
    expect(defaultHostName("Milinds-MacBook-Pro")).toBe(name);
    expect(defaultHostName("another-machine")).not.toBe(name);
    expect(name).not.toContain("Milinds-MacBook-Pro");
  });

  it("publishes only routable IPv4 addresses", () => {
    for (const address of advertisableAddresses()) {
      expect(address).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
      expect(address.startsWith("127.")).toBe(false);
      expect(address.startsWith("169.254.")).toBe(false);
    }
  });
});

// The socket loop, over unicast on an ephemeral port: no multicast group is
// needed to prove that a query in becomes a correct answer out, and CI
// containers rarely route multicast at all.
describe("MdnsResponder", () => {
  const askResponder = (port: number, packet: Buffer) =>
    new Promise<Buffer>((resolve, reject) => {
      const socket = createSocket("udp4");
      const timer = setTimeout(() => {
        socket.close();
        reject(new Error("no response from the responder"));
      }, 5_000);
      timer.unref?.();
      socket.on("message", (buf) => {
        clearTimeout(timer);
        socket.close();
        resolve(buf);
      });
      socket.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      socket.bind(0, "127.0.0.1", () => socket.send(packet, port, "127.0.0.1"));
    });

  it("answers a real query on a real socket", async () => {
    const responder = new MdnsResponder({ port: 0, multicast: false });
    expect(await responder.advertise(service)).toBe(true);
    try {
      const port = responder.address()!;
      const parsed = parseResponse(await askResponder(port, query(SERVICE_NAME, TYPE.PTR, { id: 42 })));

      // a query from an ephemeral port is a legacy resolver: it gets its
      // own id and question echoed back (RFC 6762 §6.7)
      expect(parsed.id).toBe(42);
      expect(parsed.questionCount).toBe(1);
      expect(parsed.answerCount).toBe(1);
      expect(parsed.records[0]).toMatchObject({ name: SERVICE_NAME, type: TYPE.PTR });
      expect(parsed.records.some((r) => r.type === TYPE.SRV)).toBe(true);
    } finally {
      await responder.stop();
    }
  });

  it("answers a legacy resolver with the cache-flush bit nowhere in the packet", async () => {
    const responder = new MdnsResponder({ port: 0, multicast: false });
    expect(await responder.advertise(service)).toBe(true);
    try {
      const port = responder.address()!;
      const parsed = parseResponse(await askResponder(port, query(SERVICE_NAME, TYPE.PTR, { id: 42 })));

      // The id/question echo is one of §6.7's requirements of a legacy reply
      // and this is another — among others the responder does not yet meet,
      // the section also caps a legacy reply's TTL at 10 s and this one still
      // sends 120/4500. That is filed separately, not asserted here. What is
      // asserted: the reply leaves through the same encoder as a multicast
      // one, so the caller must pass the policy down rather than let the
      // encoder decide on its own.
      expect(parsed.records.length).toBeGreaterThan(1);
      for (const record of parsed.records) expect(record.klass).toBe(0x0001);
    } finally {
      await responder.stop();
    }
  });

  it("says nothing at all about a service that is not ours", async () => {
    const responder = new MdnsResponder({ port: 0, multicast: false });
    await responder.advertise(service);
    try {
      await expect(askResponder(responder.address()!, query("_ssh._tcp.local", TYPE.PTR))).rejects.toThrow(
        /no response/,
      );
    } finally {
      await responder.stop();
    }
  }, 15_000);

  it("survives garbage on the socket", async () => {
    const responder = new MdnsResponder({ port: 0, multicast: false });
    await responder.advertise(service);
    const port = responder.address()!;
    try {
      const noise = createSocket("udp4");
      // An unhandled 'error' on a dgram socket is an uncaught exception, and
      // it would surface as this file failing somewhere else entirely.
      noise.on("error", () => {});
      await new Promise<void>((resolve) => noise.bind(0, "127.0.0.1", resolve));
      // Await each send. `send` is asynchronous, so closing on the next line
      // can beat the datagrams out of the socket — close() on a socket with
      // datagrams still queued drops them, the responder then never sees the
      // garbage, and this passes without exercising the path it is named
      // after.
      for (const junk of [Buffer.alloc(0), Buffer.from("hello"), Buffer.alloc(600, 0xff)]) {
        await new Promise<void>((resolve) => noise.send(junk, port, "127.0.0.1", () => resolve()));
      }
      await new Promise<void>((resolve) => noise.close(() => resolve()));

      // still answering afterwards is the assertion that matters
      const parsed = parseResponse(await askResponder(port, query(SERVICE_NAME, TYPE.PTR)));
      expect(parsed.answerCount).toBe(1);
    } finally {
      await responder.stop();
    }
  });

  it("refuses to advertise with no address to publish, and stops cleanly", async () => {
    const responder = new MdnsResponder({ port: 0, multicast: false });
    expect(await responder.advertise({ ...service, addresses: [] })).toBe(false);
    expect(responder.advertising).toBe(false);
    // stopping something that never started is a no-op, not a crash
    await responder.stop();

    expect(await responder.advertise(service)).toBe(true);
    expect(responder.advertising).toBe(true);
    await responder.stop();
    expect(responder.advertising).toBe(false);
    expect(responder.address()).toBeNull();
  });
});

/** A socket that logs what the responder does to it, and keeps the packets.
 * Satisfies `ResponderSocket` structurally — no casting required. Shared by
 * the two describes below: one reads `ops` to check interface pinning, the
 * other reads `packets` to check what went on the wire. */
class FakeSocket extends EventEmitter {
  readonly ops: Array<{ op: "pin" | "send"; address: string; port?: number }> = [];
  /** Kept beside `ops` rather than in it: the ops log is asserted with
   * `toEqual` below, and a packet field would drown those assertions. */
  readonly packets: Buffer[] = [];
  bind(_port: number, callback?: () => void) {
    callback?.();
  }
  setMulticastTTL(_ttl: number) {}
  readonly memberships: Array<string | undefined> = [];
  addMembership(_group: string, membershipInterface?: string) {
    this.memberships.push(membershipInterface);
  }
  setMulticastInterface(multicastInterface: string) {
    this.ops.push({ op: "pin", address: multicastInterface });
  }
  send(packet: Buffer, port: number, address: string, callback?: (error: Error | null) => void) {
    this.ops.push({ op: "send", address, port });
    this.packets.push(packet);
    callback?.(null);
  }
  closed = false;
  close(callback?: () => void) {
    this.closed = true;
    callback?.();
  }
  address() {
    return { port: 5353 };
  }
}

const homes = ["192.168.1.42", "10.0.0.7"];

// The fake's callbacks fire synchronously, so the first announcement (the
// 0 ms timer) has fully drained once one later macrotask runs.
const drained = () => new Promise((resolve) => setTimeout(resolve, 25));

// The outbound half of multicast. Joining the group per interface only fixes
// what we *hear*; every group send must also be pinned per interface, or the
// kernel routes 224.0.0.251 out of exactly one interface of its choosing —
// with a VPN or VM bridge up, a network the phone is not on. None of this
// reaches the wire in CI, so a recording socket is where it gets asserted.
describe("multicast interface pinning", () => {
  /** One announcement burst, as the ops log should show it: pin, send, pin,
   * send — the pin *before* each send, per advertised interface, because
   * `setMulticastInterface` redirects the sends that come after it. */
  const pinnedBurst = homes.flatMap((address) => [
    { op: "pin", address },
    { op: "send", address: "224.0.0.251", port: 5353 },
  ]);

  it("pins every announcement and goodbye to each advertised interface, in order", async () => {
    const socket = new FakeSocket();
    const responder = new MdnsResponder({ socketFactory: () => socket });
    expect(await responder.advertise({ ...service, addresses: homes })).toBe(true);
    await drained();
    expect(socket.ops).toEqual(pinnedBurst);

    // the goodbye withdraws the records everywhere they were announced
    socket.ops.length = 0;
    await responder.stop();
    expect(socket.ops).toEqual(pinnedBurst);
  });

  it("pins a multicast answer the same way", async () => {
    const socket = new FakeSocket();
    const responder = new MdnsResponder({ socketFactory: () => socket });
    await responder.advertise({ ...service, addresses: homes });
    await drained();
    socket.ops.length = 0;
    try {
      // port 5353, no QU bit: the answer goes back to the group
      socket.emit("message", query(SERVICE_NAME, TYPE.PTR), { address: "127.0.0.1", port: 5353 });
      await drained();
      expect(socket.ops).toEqual(pinnedBurst);
    } finally {
      await responder.stop();
    }
  });

  it("sends a unicast answer as-is: routed to the asker, never pinned", async () => {
    const socket = new FakeSocket();
    const responder = new MdnsResponder({ socketFactory: () => socket });
    await responder.advertise({ ...service, addresses: homes });
    await drained();
    socket.ops.length = 0;
    try {
      // an ephemeral source port marks a legacy resolver (RFC 6762 §6.7)
      socket.emit("message", query(SERVICE_NAME, TYPE.PTR, { id: 9 }), { address: "127.0.0.1", port: 40404 });
      await drained();
      expect(socket.ops).toEqual([{ op: "send", address: "127.0.0.1", port: 40404 }]);
    } finally {
      await responder.stop();
    }
  });

  it("skips an interface that vanished between enumeration and send", async () => {
    class VanishingSocket extends FakeSocket {
      setMulticastInterface(multicastInterface: string) {
        // what a dropped VPN or pulled cable looks like from here
        if (multicastInterface === "10.0.0.7") throw new Error("EADDRNOTAVAIL");
        super.setMulticastInterface(multicastInterface);
      }
    }
    const socket = new VanishingSocket();
    const responder = new MdnsResponder({ socketFactory: () => socket });
    await responder.advertise({ ...service, addresses: homes });
    await drained();
    try {
      // the surviving interface still gets its packet, and nothing crashed
      expect(socket.ops).toEqual([
        { op: "pin", address: "192.168.1.42" },
        { op: "send", address: "224.0.0.251", port: 5353 },
      ]);
      expect(responder.advertising).toBe(true);
    } finally {
      await responder.stop();
    }
  });
});

// Which records claim to replace a cache entry, read off the packets the
// responder actually emitted. The policy is decided in `mayFlush` and carried
// by the caller, so the encoder unit tests above cannot show that the caller
// passed it — only a packet off the socket can.
describe("cache-flush policy on the wire", () => {
  it("flushes what this machine owns on multicast, and never the shared PTR", async () => {
    const socket = new FakeSocket();
    const responder = new MdnsResponder({ socketFactory: () => socket });
    await responder.advertise({ ...service, addresses: homes });
    await drained();
    try {
      const parsed = parseResponse(socket.packets[0]);
      const klassOf = (type: number) => parsed.records.find((r) => r.type === type)!.klass;
      // the other half of the rule: dropping the bit everywhere would be a
      // client holding a stale address for the whole 120 s of its TTL
      expect(klassOf(TYPE.PTR)).toBe(0x0001);
      for (const type of [TYPE.SRV, TYPE.TXT, TYPE.A]) expect(klassOf(type)).toBe(0x8001);
    } finally {
      await responder.stop();
    }
  });

  // A QU query and a legacy query are both answered directly to the asker, so
  // "went out unicast" is the wrong thing to hang the policy on. What splits
  // them is the source port: §6.7 is about a resolver with no mDNS cache, and
  // a QU asker on 5353 is a full mDNS client that has one — §5.4 leaves it
  // under the same cache-flush rules as a multicast answer. The two cases
  // below differ in nothing but that port.
  const askDirectly = async (fromPort: number) => {
    const socket = new FakeSocket();
    const responder = new MdnsResponder({ socketFactory: () => socket });
    // one address, so the reply is exactly SRV + its A and the classes below
    // can be read as a pair rather than counted
    await responder.advertise(service);
    await drained();
    socket.packets.length = 0;
    try {
      socket.emit("message", query(INSTANCE, TYPE.SRV, { id: 9, unicast: true }), {
        address: "127.0.0.1",
        port: fromPort,
      });
      await drained();
      return parseResponse(socket.packets[0]).records.map((record) => record.klass);
    } finally {
      await responder.stop();
    }
  };

  it("keeps flushing for a QU asker on 5353, which has a cache to replace", async () => {
    expect(await askDirectly(5353)).toEqual([0x8001, 0x8001]);
  });

  it("drops the bit for the same QU question from a legacy port", async () => {
    // QU set and all: the source port is what makes it legacy, not the bit
    expect(await askDirectly(40404)).toEqual([0x0001, 0x0001]);
  });
});

// Which address leads matters: callers print the first non-tailnet entry into
// the pairing QR, and `networkInterfaces()` promises nothing about order — a
// Mac with a VPN or a VM can enumerate utun or bridge100 first, and a QR
// carrying one of those addresses points the phone at a network it is not on.
describe("lanAddresses", () => {
  const ipv4 = (address: string, internal = false): NetworkInterfaceInfoIPv4 => ({
    address,
    netmask: "255.255.255.0",
    family: "IPv4",
    mac: "00:00:00:00:00:00",
    internal,
    cidr: `${address}/24`,
  });

  it("ranks en0 first however the interfaces enumerate", () => {
    // deliberately listed worst-first: insertion order must not win
    const addresses = lanAddresses({
      utun4: [ipv4("100.64.10.42")],
      bridge100: [ipv4("192.168.64.1")],
      vmnet1: [ipv4("192.168.30.1")],
      en0: [ipv4("192.168.1.42")],
    });
    expect(addresses[0]).toBe("192.168.1.42");
    // the virtual interfaces are kept — the tailnet address is dialable
    // from off-network — but only after everything real
    expect(addresses).toEqual(["192.168.1.42", "100.64.10.42", "192.168.64.1", "192.168.30.1"]);
  });

  it("slots an unrecognized real interface between en0 and the tunnels", () => {
    expect(
      lanAddresses({
        utun0: [ipv4("100.64.10.42")],
        ap1: [ipv4("172.20.10.1")],
        en1: [ipv4("192.168.1.42")],
      }),
    ).toEqual(["192.168.1.42", "172.20.10.1", "100.64.10.42"]);
  });

  it("still drops loopback and link-local, wherever they rank", () => {
    expect(
      lanAddresses({
        lo0: [ipv4("127.0.0.1", true)],
        en0: [ipv4("169.254.7.7")],
      }),
    ).toEqual([]);
  });

  // A phone on Wi-Fi cannot reach the Windows side of WSL2's virtual switch. Windows names its adapters, it does not number
  // them, so the macOS-only `en0` rule left Wi-Fi and every vEthernet adapter
  // tied, and enumeration order put WSL first.
  it("puts a Windows PC's Wi-Fi ahead of its WSL and Hyper-V adapters", () => {
    expect(
      lanAddresses({
        "vEthernet (WSL (Hyper-V firewall))": [ipv4("172.20.10.1")],
        "vEthernet (Default Switch)": [ipv4("172.21.10.1")],
        "Wi-Fi": [ipv4("192.168.1.34")],
        "Loopback Pseudo-Interface 1": [ipv4("127.0.0.1", true)],
      }),
    ).toEqual(["192.168.1.34", "172.20.10.1", "172.21.10.1"]);
  });

  it("puts wired Ethernet ahead of Docker Desktop, VirtualBox, VMware and a VPN", () => {
    expect(
      lanAddresses({
        "vEthernet (WSL)": [ipv4("172.30.16.1")],
        "VirtualBox Host-Only Network": [ipv4("192.168.56.1")],
        "VMware Network Adapter VMnet8": [ipv4("192.168.80.1")],
        "OpenVPN Data Channel Offload": [ipv4("10.8.0.6")],
        Tailscale: [ipv4("100.101.102.103")],
        "Ethernet 2": [ipv4("10.0.0.15")],
      })[0],
    ).toBe("10.0.0.15");
  });

  it("reads localized Windows names: German WLAN, and an unrecognized one still beats a virtual adapter", () => {
    expect(
      lanAddresses({
        "vEthernet (Default Switch)": [ipv4("172.21.10.1")],
        WLAN: [ipv4("192.168.10.20")],
      }),
    ).toEqual(["192.168.10.20", "172.21.10.1"]);
    expect(
      lanAddresses({
        "vEthernet (WSL)": [ipv4("172.20.10.1")],
        "以太网": [ipv4("192.168.0.9")],
      }),
    ).toEqual(["192.168.0.9", "172.20.10.1"]);
  });

  it("puts a Linux machine's real interface ahead of docker0, bridges, libvirt and the tailnet", () => {
    expect(
      lanAddresses({
        docker0: [ipv4("172.17.0.1")],
        "br-3f2a1b9c0d4e": [ipv4("172.18.0.1")],
        virbr0: [ipv4("192.168.122.1")],
        veth1a2b3c: [ipv4("172.17.0.9")],
        tailscale0: [ipv4("100.101.1.2")],
        wlp2s0: [ipv4("192.168.1.20")],
        enp3s0: [ipv4("192.168.1.21")],
      }).slice(0, 2),
    ).toEqual(["192.168.1.20", "192.168.1.21"]);
  });
});

// Tailscale hands out 100.64.0.0/10 (RFC 6598 shared address space), which
// is what makes a tailnet address distinguishable from a LAN one — and
// worth distinguishing, because it is the address that still works when the
// phone is on a different network entirely.
describe("tailscaleAddress", () => {
  it("picks the CGNAT address out of a mixed list", () => {
    expect(tailscaleAddress(["192.168.1.42", "100.64.10.42"])).toBe("100.64.10.42");
    expect(tailscaleAddress(["100.64.0.1"])).toBe("100.64.0.1");
    expect(tailscaleAddress(["100.127.255.254"])).toBe("100.127.255.254");
  });

  it("does not mistake a neighbouring 100.x for a tailnet", () => {
    // 100.0.0.0/10 and 100.128.0.0/9 are ordinary public space
    expect(tailscaleAddress(["100.63.255.255"])).toBeNull();
    expect(tailscaleAddress(["100.128.0.1"])).toBeNull();
    expect(tailscaleAddress(["10.0.0.5", "192.168.1.1", "172.16.0.1"])).toBeNull();
    expect(tailscaleAddress([])).toBeNull();
  });
});

// RFC 6762 §5.5: a multicast DNS responder answers link-local queries only.
// A responder that replies to anything able to route to it is an off-link
// discovery service for whoever asks — it names this computer, its addresses
// and its owner — and a UDP reflector besides, since the reply goes wherever
// the source address claims and that claim is free to make.
describe("isOnLink", () => {
  // SAFETY: the literal below carries exactly the four fields `isOnLink`
  // reads — family, address, netmask, internal — for each interface; the
  // assertion stands in for the rest of NetworkInterfaceInfo (cidr, mac,
  // scopeid), which nothing on this path touches.
  const interfaces = {
    lo: [{ family: "IPv4", address: "127.0.0.1", netmask: "255.0.0.0", internal: true }],
    en0: [{ family: "IPv4", address: "192.168.1.42", netmask: "255.255.255.0", internal: false }],
    ts0: [{ family: "IPv4", address: "100.64.10.42", netmask: "255.192.0.0", internal: false }],
  } as unknown as ReturnType<typeof import("node:os").networkInterfaces>;

  it("accepts a source on a directly attached subnet", () => {
    expect(isOnLink("192.168.1.7", interfaces)).toBe(true);
    expect(isOnLink("192.168.1.42", interfaces)).toBe(true);
    expect(isOnLink("100.64.10.1", interfaces)).toBe(true);
    // the test rig, and the desktop app, both speak to this over loopback
    expect(isOnLink("127.0.0.1", interfaces)).toBe(true);
  });

  it("refuses one that had to be routed here", () => {
    expect(isOnLink("192.168.2.7", interfaces)).toBe(false);
    expect(isOnLink("8.8.8.8", interfaces)).toBe(false);
    expect(isOnLink("203.0.113.9", interfaces)).toBe(false);
  });

  it("refuses anything it cannot read as an address", () => {
    expect(isOnLink("", interfaces)).toBe(false);
    expect(isOnLink("not-an-address", interfaces)).toBe(false);
    expect(isOnLink("999.1.1.1", interfaces)).toBe(false);
    // IPv6 does not reach a udp4 socket except in mapped form, which does
    expect(isOnLink("::1", interfaces)).toBe(false);
    expect(isOnLink("::ffff:192.168.1.7", interfaces)).toBe(true);
  });
});

describe("clampBytes", () => {
  it("leaves anything already inside the budget alone", () => {
    expect(clampBytes("Ada's computer", 200)).toBe("Ada's computer");
    expect(clampBytes("", 200)).toBe("");
  });

  // The limit DNS-SD enforces is bytes, and `.slice()` counts UTF-16 code
  // units — so a name in a non-Latin script overran the record rather than
  // being truncated by it, and discovery failed silently for its owner.
  it("counts bytes, not characters", () => {
    const cjk = "小熊".repeat(60); // 2 chars, 6 bytes, x60
    expect(cjk.length).toBe(120);
    const clamped = clampBytes(cjk, 200);
    expect(Buffer.byteLength(clamped, "utf8")).toBeLessThanOrEqual(200);
    expect(Buffer.byteLength(clamped, "utf8")).toBeGreaterThan(194);
  });

  it("never cuts a character in half", () => {
    // an emoji is one code point in four bytes: with three bytes left it has
    // to be dropped whole, not turned into a replacement character
    const clamped = clampBytes("abc\u{1F600}", 6);
    expect(clamped).toBe("abc");
    expect(clamped).not.toContain("�");
    expect(clampBytes("\u{1F600}", 4)).toBe("\u{1F600}");
    expect(clampBytes("\u{1F600}", 3)).toBe("");
  });
});

// Upstream #4802: no Bonjour on a Mac's VPN tunnels (a utun membership that
// came or went panicked macOS 27), and no default-route fallback on a Mac.
describe("advertisableAddresses on a Mac", () => {
  const nic = (address: string): NetworkInterfaceInfoIPv4 => ({
    address, netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: `${address}/24`,
  });
  const mac = {
    en0: [nic("192.168.1.42")],
    utun3: [nic("10.20.30.40")],
    utun4: [nic("100.64.10.42")],
    ipsec0: [nic("10.9.0.2")],
    ppp0: [nic("10.8.0.6")],
    bridge100: [nic("192.168.64.1")],
  };

  it("leaves a Mac's tunnels out and keeps them on other platforms", () => {
    expect(advertisableAddresses(mac, "darwin")).toEqual(lanAddresses(mac).filter((address) => ["192.168.1.42", "192.168.64.1"].includes(address)));
    expect(advertisableAddresses(mac, "linux")).toEqual(lanAddresses(mac));
  });

  it("never falls back to the default-route membership on a Mac", async () => {
    for (const [platform, expected, advertised] of [["darwin", [], false], ["linux", [undefined], true]] as const) {
      const socket = new FakeSocket();
      const join = socket.addMembership.bind(socket);
      socket.addMembership = (group, membershipInterface) => {
        if (membershipInterface) throw new Error("EADDRNOTAVAIL");
        join(group, membershipInterface);
      };
      const responder = new MdnsResponder({ socketFactory: () => socket, platform });
      try {
        expect(await responder.advertise({ ...service, addresses: ["192.168.1.42"] })).toBe(advertised);
        expect(socket.memberships).toEqual(expected);
        expect(socket.closed).toBe(!advertised);
      } finally {
        await responder.stop();
      }
    }
  });
});

describe("Sagax LAN discovery", () => {
  const nic = (address: string): NetworkInterfaceInfoIPv4 => ({
    address, family: "IPv4", internal: false, cidr: address + "/24",
    netmask: "255.255.255.0", mac: Array(6).fill("00").join(":"), // a placeholder, no real adapter
  });
  const lan = nic("192.0.2.1");
  const tunnel = nic("198.51.100.1");
  const local = { address: "192.0.2.2", port: 5353 };
  const vpn = { address: "198.51.100.2", port: 5353 };
  const active: MdnsResponder[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });
  afterEach(async () => {
    vi.useRealTimers();
    for (const peer of active.splice(0)) await peer.stop();
    vi.restoreAllMocks();
  });

  async function start(key: number, interfaces = { en0: [lan], utun1: [tunnel], wg0: [tunnel] }) {
    const socket = new FakeSocket();
    const peer = new MdnsResponder({ socketFactory: () => socket, interfaces: () => interfaces, platform: "darwin" });
    active.push(peer);
    const found = vi.fn();
    const started = await peer.discover({
      displayName: "Ada R.", discoveryKey: Buffer.alloc(32, key),
      contacts: [{ contactId: "friend", displayName: "Ada R.", discoveryKey: Buffer.alloc(32, 2) }],
      onPeer: found,
    });
    await vi.advanceTimersByTimeAsync(1);
    return { socket, found, started };
  }

  it("pins discovery to the LAN and answers only local questions", async () => {
    const { socket, started } = await start(1);
    expect(started).toBe(true);
    expect(socket.memberships).toEqual([lan.address]);
    expect(socket.ops.filter(op => op.op === "pin").map(op => op.address)).toEqual([lan.address, lan.address]);
    const browse = socket.packets.find(packet => !decodeMessage(packet)?.response)!;
    socket.packets.length = 0;
    socket.emit("message", browse, vpn);
    socket.emit("message", browse, { ...vpn, port: 40000 });
    await vi.advanceTimersByTimeAsync(1);
    expect(socket.packets).toHaveLength(0);
    socket.emit("message", browse, local);
    await vi.advanceTimersByTimeAsync(1);
    expect(socket.packets).toHaveLength(1);
    expect(decodeMessage(socket.packets[0])?.response).toBe(true);
    expect((await start(1, { en0: [], utun1: [tunnel], wg0: [tunnel] })).started).toBe(false);
  });

  it("browses again after rotation and recognizes the same contact by id", async () => {
    const browser = await start(1);
    const other = await start(2);
    async function browse() {
      const packet = browser.socket.packets.findLast(p => !decodeMessage(p)?.response)!;
      other.socket.packets.length = 0;
      other.socket.emit("message", packet, local);
      await vi.advanceTimersByTimeAsync(1);
      const answer = other.socket.packets[0];
      browser.socket.emit("message", answer, local);
      return browser.found.mock.lastCall?.[0];
    }
    const first = await browse();
    expect(first).toMatchObject({ displayName: "Ada R.", rotatingId: expect.any(String), contactId: "friend" });
    browser.socket.packets.length = 0;
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    const second = await browse();
    expect(second.contactId).toBe("friend");
    expect(second.rotatingId).not.toBe(first.rotatingId);
  });

  it("ignores self, tunnel traffic, malformed packets and goodbyes, and flags a namesake as unknown", async () => {
    const { socket, found } = await start(1);
    const other = await start(3);
    const answer = other.socket.packets.find(p => decodeMessage(p)?.response)!;
    socket.emit("message", socket.packets.find(p => decodeMessage(p)?.response), local);
    socket.emit("message", answer, vpn);
    socket.emit("message", answer.subarray(0, -1), local);
    await active[1].stop();
    socket.emit("message", other.socket.packets.at(-1), local);
    expect(found).not.toHaveBeenCalled();
    socket.emit("message", answer, local);
    expect(found).toHaveBeenCalledWith(expect.objectContaining({ displayName: "Ada R.", contactId: null }));
  });

  it("uses its own service without opening phone access or answering pairing queries", async () => {
    const listen = vi.spyOn((await import("node:net")).Server.prototype, "listen");
    const { socket } = await start(1);
    const browse = socket.packets.find(p => !decodeMessage(p)?.response)!;
    expect(decodeMessage(browse)?.questions[0].name).toBe("_sagax-peer._udp.local");
    expect(socket.packets.some(p => p.includes(encodeName(SERVICE_NAME)))).toBe(false);
    socket.packets.length = 0;
    socket.emit("message", query(SERVICE_NAME, TYPE.PTR), local);
    await vi.advanceTimersByTimeAsync(1);
    expect(socket.packets).toHaveLength(0);
    expect(listen).not.toHaveBeenCalled();
  });

  type Options = Parameters<MdnsResponder["discover"]>[0];
  type Table = Record<string, NetworkInterfaceInfoIPv4[]>;
  const PEER_TYPE = "_sagax-peer._udp";
  const EPOCH_MS = 15 * 60_000;
  const key = (fill: number) => Buffer.alloc(32, fill);
  const idFor = (fill: number, epoch = 0) =>
    createHmac("sha256", key(fill)).update("sagax-peer:" + epoch).digest("hex").slice(0, 32);
  const records = (id: string, name: string) => announcement({
    name: id, type: PEER_TYPE, host: id + ".local", port: 5353, addresses: [], txt: ["name=" + name, "id=" + id],
  });
  const announced = (id: string, name: string) => encodeResponse(records(id, name));
  const browseQuery = () => query(PEER_TYPE + ".local", TYPE.PTR);

  function rig(table: Table = { en0: [lan] }, platform: NodeJS.Platform = "darwin") {
    const sockets: FakeSocket[] = [];
    const current = { table };
    const responder = new MdnsResponder({
      platform,
      interfaces: () => current.table,
      socketFactory: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
    });
    active.push(responder);
    const found = vi.fn();
    const discover = (options: Partial<Options> = {}) => responder.discover({
      displayName: "Grace H.", discoveryKey: key(1),
      contacts: [{ contactId: "friend", displayName: "Ada R.", discoveryKey: key(2) }],
      onPeer: found, ...options,
    });
    return { sockets, current, found, discover, responder };
  }

  it("reports a contact under its stored name, with the sender's address", async () => {
    const { sockets, found, discover } = rig();
    await discover();
    sockets[0].emit("message", announced(idFor(2), "Someone else"), local);
    expect(found).toHaveBeenCalledExactlyOnceWith({
      displayName: "Ada R.", address: local.address, rotatingId: idFor(2), contactId: "friend", namesakeOf: null,
    });
  });

  it("on Windows, keeps only private LAN addresses whatever the adapter is called", async () => {
    const { sockets, found, discover } = rig({
      "Ethernet 2": [nic("198.51.100.1")],
      "Ethernet 3": [{ ...nic("10.64.0.9"), netmask: "255.255.255.255", cidr: "10.64.0.9/32" }],
      "Ethernet 4": [nic("100.64.0.9")],
      "Wi-Fi": [nic("192.168.50.4")],
    }, "win32");
    expect(await discover()).toBe(true);
    expect(sockets[0].memberships).toEqual(["192.168.50.4"]);
    sockets[0].emit("message", announced(idFor(2), "Ada R."), vpn);
    expect(found).not.toHaveBeenCalled();
    sockets[0].emit("message", announced(idFor(2), "Ada R."), { address: "192.168.50.5", port: 5353 });
    expect(found).toHaveBeenCalledOnce();
  });

  it("derives the contacts' ids once per epoch, not once per packet", async () => {
    const { sockets, discover } = rig();
    let reads = 0;
    const contact = {
      contactId: "friend", displayName: "Ada R.",
      get discoveryKey() {
        reads++;
        return key(2);
      },
    };
    await discover({ contacts: [contact] });
    const receive = () => sockets[0].emit("message", announced(idFor(9), "Visitor"), local);
    receive();
    const once = reads;
    for (let i = 0; i < 50; i++) receive();
    expect(reads).toBe(once);
    vi.setSystemTime(EPOCH_MS);
    receive();
    expect(reads).toBeGreaterThan(once);
  });

  it("drops a datagram over 9000 bytes", async () => {
    const { sockets, found, discover } = rig();
    await discover();
    const packet = announced(idFor(9), "Visitor");
    const padded = (size: number) => Buffer.concat([packet, Buffer.alloc(size - packet.length)]);
    sockets[0].emit("message", padded(9001), local);
    expect(found).not.toHaveBeenCalled();
    sockets[0].emit("message", padded(9000), local);
    expect(found).toHaveBeenCalledOnce();
  });

  it("reads at most eight peers from one datagram", async () => {
    const { sockets, found, discover } = rig();
    await discover();
    const crowd = Array.from({ length: 12 }, (_, i) => records(idFor(20 + i), "Visitor " + i)).flat();
    sockets[0].emit("message", encodeResponse(crowd), local);
    expect(found).toHaveBeenCalledTimes(8);
  });

  it("survives a callback that throws or rejects, and still reports the next peer", async () => {
    const { sockets, discover } = rig();
    const onPeer = vi.fn()
      .mockImplementationOnce(() => { throw new Error("callback"); })
      .mockImplementationOnce(async () => { throw new Error("async callback"); });
    await discover({ onPeer });
    const packet = encodeResponse([7, 8, 9].flatMap(fill => records(idFor(fill), "Visitor " + fill)));
    expect(() => sockets[0].emit("message", packet, local)).not.toThrow();
    expect(onPeer).toHaveBeenCalledTimes(3);
  });

  it("stops reporting when a callback stops discovery", async () => {
    const { sockets, discover, responder } = rig();
    const onPeer = vi.fn(() => void responder.stop());
    await discover({ onPeer });
    const packet = encodeResponse([7, 8].flatMap(fill => records(idFor(fill), "Visitor " + fill)));
    expect(() => sockets[0].emit("message", packet, local)).not.toThrow();
    expect(onPeer).toHaveBeenCalledOnce();
  });

  it("recognizes a contact, and itself, one epoch either side of its own clock", async () => {
    vi.setSystemTime(5 * EPOCH_MS);
    const { sockets, found, discover } = rig();
    await discover();
    for (const epoch of [3, 4, 5, 6, 7]) {
      sockets[0].emit("message", announced(idFor(2, epoch), "Ada R."), local);
    }
    expect(found.mock.calls.map(([peer]) => peer.contactId)).toEqual([null, "friend", "friend", "friend", null]);
    found.mockClear();
    for (const epoch of [4, 5, 6]) sockets[0].emit("message", announced(idFor(1, epoch), "Grace H."), local);
    expect(found).not.toHaveBeenCalled();
  });

  it("names the contact a stranger shares a display name with", async () => {
    const { sockets, found, discover } = rig();
    await discover();
    sockets[0].emit("message", announced(idFor(9), "ada r."), local);
    expect(found).toHaveBeenLastCalledWith(expect.objectContaining({ contactId: null, namesakeOf: "friend" }));
    sockets[0].emit("message", announced(idFor(9), "Visitor"), local);
    expect(found).toHaveBeenLastCalledWith(expect.objectContaining({ contactId: null, namesakeOf: null }));
  });

  it("refuses a discovery key shorter than 32 bytes", async () => {
    const { sockets, found, discover, responder } = rig();
    expect(await discover({ discoveryKey: Buffer.alloc(31, 1) })).toBe(false);
    expect(responder.advertising).toBe(false);
    expect(sockets).toHaveLength(0);
    // a contact without a full key is never recognized by it
    await discover({ contacts: [{ contactId: "friend", displayName: "Ada R.", discoveryKey: new Uint8Array(0) }] });
    const id = createHmac("sha256", "").update("sagax-peer:0").digest("hex").slice(0, 32);
    sockets[0].emit("message", announced(id, "Visitor"), local);
    expect(found).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ contactId: null }));
  });

  it("cleans and caps a received display name", async () => {
    const { sockets, found, discover } = rig();
    await discover();
    sockets[0].emit("message", announced(idFor(9), "\u202eVi\u0000si\u2066t\u0085or\u200f\n"), local);
    expect(found.mock.lastCall?.[0].displayName).toBe("Visitor");
    sockets[0].emit("message", announced(idFor(9), "\u6f22".repeat(80)), local);
    expect(found.mock.lastCall?.[0].displayName).toBe("\u6f22".repeat(40));
    found.mockClear();
    sockets[0].emit("message", announced(idFor(9), "\u202e\u0007"), local);
    expect(found).not.toHaveBeenCalled();
  });

  it("tells each interface only its own address", async () => {
    const second = nic("203.0.113.1");
    const { sockets, discover, responder } = rig({ en0: [lan], en1: [second] });
    await discover();
    await vi.advanceTimersByTimeAsync(1);
    const socket = sockets[0];
    const carries = (packet: Buffer, address: string) => packet.includes(Buffer.from(address.split(".").map(Number)));
    const check = () => {
      const pins = socket.ops.filter(op => op.op === "pin").map(op => op.address);
      const seen = new Set<string>();
      socket.packets.forEach((packet, i) => {
        if (!decodeMessage(packet)?.response) return;
        for (const nicAddress of [lan.address, second.address]) {
          expect(carries(packet, nicAddress)).toBe(nicAddress === pins[i]);
        }
        seen.add(pins[i]);
      });
      expect(seen.size).toBe(2);
      socket.ops.length = 0;
      socket.packets.length = 0;
    };
    check();
    socket.emit("message", browseQuery(), local);
    await vi.advanceTimersByTimeAsync(1);
    check();
    // a direct reply carries the address on the asker's network
    socket.emit("message", browseQuery(), { address: "203.0.113.9", port: 40000 });
    expect(carries(socket.packets[0], second.address)).toBe(true);
    expect(carries(socket.packets[0], lan.address)).toBe(false);
    socket.ops.length = 0;
    socket.packets.length = 0;
    await responder.stop();
    check();
  });

  it("announces the addresses of the moment it restarts", async () => {
    const { sockets, current, discover } = rig();
    await discover();
    const restarted = discover();
    // the network settles while the first run is still saying goodbye
    current.table = { en0: [nic("203.0.113.1")] };
    expect(await restarted).toBe(true);
    expect(sockets[0].closed).toBe(true);
    expect(sockets[1].memberships).toEqual(["203.0.113.1"]);
  });

  it("leaves one socket and one timer when two starts overlap", async () => {
    const { sockets, discover, responder } = rig();
    expect(await Promise.all([discover(), discover()])).toEqual([false, true]);
    expect(sockets.filter(socket => !socket.closed)).toHaveLength(1);
    expect(responder.advertising).toBe(true);
    await responder.stop();
    expect(sockets.every(socket => socket.closed)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not start after a stop that overtook it", async () => {
    const { sockets, discover, responder } = rig();
    const starting = discover();
    await responder.stop();
    expect(await starting).toBe(false);
    expect(responder.advertising).toBe(false);
    expect(sockets.every(socket => socket.closed)).toBe(true);
  });

  it("limits how many queries it answers per second", async () => {
    const { sockets, discover } = rig();
    await discover();
    await vi.advanceTimersByTimeAsync(5000);
    const socket = sockets[0];
    const ask = () => socket.emit("message", browseQuery(), { ...local, port: 40000 });
    socket.packets.length = 0;
    for (let i = 0; i < 100; i++) ask();
    expect(socket.packets).toHaveLength(10);
    await vi.advanceTimersByTimeAsync(1000);
    ask();
    expect(socket.packets).toHaveLength(11);
  });

  it("does not answer its own query when multicast loops it back", async () => {
    const { sockets, discover } = rig();
    await discover();
    await vi.advanceTimersByTimeAsync(1);
    const socket = sockets[0];
    const own = socket.packets.find(packet => !decodeMessage(packet)?.response)!;
    socket.packets.length = 0;
    socket.emit("message", own, { address: lan.address, port: 5353 });
    await vi.advanceTimersByTimeAsync(1);
    expect(socket.packets).toHaveLength(0);
    socket.emit("message", own, local);
    await vi.advanceTimersByTimeAsync(1);
    expect(socket.packets).toHaveLength(1);
  });
});
