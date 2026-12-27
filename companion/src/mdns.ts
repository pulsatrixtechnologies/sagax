// IPv4 mDNS for phone pairing and independent nearby peer discovery.
// Neither service probes for name conflicts before advertising.
import { createHash, createHmac } from "node:crypto";
import { createSocket } from "node:dgram";
import { hostname, networkInterfaces } from "node:os";

import { isPhysicalLan, lanInterfaces } from "./listener.ts";

const MDNS_ADDRESS = "224.0.0.251";
const MDNS_PORT = 5353;
/** RFC 6762 §10: host records are short-lived, service records are not. */
const TTL_HOST = 120;
const TTL_SERVICE = 4500;
/** RFC 6762 §11 — multicast DNS must not be routed off the link. */
const MULTICAST_TTL = 255;
/** How long shutdown waits for the goodbye datagram to leave the socket. */
const GOODBYE_FLUSH_MS = 250;

/** An IPv4 dotted quad as a 32-bit number, or null if it is not one. */
function toIpv4(address: string): number | null {
  // A udp4 socket can hand back the mapped form on some platforms.
  const plain = address.replace(/^::ffff:/i, "").split("%")[0];
  const parts = plain.split(".");
  if (parts.length !== 4) return null;
  let out = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    out = out * 256 + octet;
  }
  return out >>> 0;
}

/**
 * Is this source address on a network directly attached to this machine?
 *
 * RFC 6762 §5.5 is explicit that a multicast DNS responder answers link-local
 * queries only, and it is not bookkeeping: a responder that replies to
 * anything that can route to port 5353 is an off-link discovery service for
 * whoever asks — it will name this computer, its addresses and its owner to a
 * stranger — and a UDP reflector besides, since §11's answer is larger than
 * the question and goes wherever the source address says, which is trivially
 * forged. Neither is something a companion sidecar should be.
 *
 * Derived from the interface table rather than from a list of private
 * prefixes: the prefixes are a guess at which networks this machine is on,
 * and the netmasks are the answer. Loopback passes, because the internal
 * interface is as directly attached as it gets and the test rig speaks to
 * itself.
 */
export function isOnLink(from: string, interfaces = networkInterfaces()): boolean {
  const source = toIpv4(from);
  if (source === null) return false;
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family !== "IPv4") continue;
      const address = toIpv4(entry.address);
      const mask = toIpv4(entry.netmask);
      if (address === null || mask === null) continue;
      if ((((source ^ address) & mask) >>> 0) === 0) return true;
    }
  }
  return false;
}

export const TYPE = { A: 1, PTR: 12, TXT: 16, SRV: 33, ANY: 255 } as const;
const CLASS_IN = 1;
/** Top bit of a record's class: "this replaces whatever you cached." */
const FLUSH = 0x8000;
/** Top bit of a question's class: "answer me directly, not to the group." */
const QU = 0x8000;
/** The meta-query browsers use to enumerate service types on a network. */
export const SERVICE_ENUMERATION = "_services._dns-sd._udp.local";

// ── wire format ────────────────────────────────────────────────────────

export interface Question {
  name: string;
  type: number;
  /** the QU bit — the asker wants a unicast reply */
  unicast: boolean;
}

export interface DnsMessage {
  id: number;
  /** true for a response */
  response: boolean;
  questions: Question[];
}

/** A record we can answer with. `ResourceRecord`, not `Record` — the latter
 * is TypeScript's own utility type and shadowing it reads terribly. */
export type ResourceRecord =
  | { name: string; type: 1; data: string }
  | { name: string; type: 12; data: string }
  | { name: string; type: 16; data: string[] }
  | { name: string; type: 33; data: { port: number; target: string } };

export function encodeName(name: string): Buffer {
  const chunks: Buffer[] = [];
  for (const label of name.split(".").filter(Boolean)) {
    const bytes = Buffer.from(label, "utf8");
    if (bytes.length > 63) throw new Error(`label longer than 63 bytes: ${label}`);
    chunks.push(Buffer.from([bytes.length]), bytes);
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
}

/** Read a name, following compression pointers. Returns the offset just
 * past the name *as written here*, which is not where a followed pointer
 * ended up. */
function decodeName(buf: Buffer, start: number): { name: string; offset: number } {
  const labels: string[] = [];
  let pos = start;
  let end = start;
  let jumped = false;
  let hops = 0;

  for (;;) {
    if (pos >= buf.length) throw new Error("truncated name");
    const length = buf[pos];
    if (length === 0) {
      if (!jumped) end = pos + 1;
      break;
    }
    if ((length & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) throw new Error("truncated pointer");
      const target = ((length & 0x3f) << 8) | buf[pos + 1];
      if (!jumped) end = pos + 2;
      jumped = true;
      // a packet is free to point at itself; we are not free to follow it
      if (++hops > 16) throw new Error("compression pointer loop");
      pos = target;
      continue;
    }
    const from = pos + 1;
    if (from + length > buf.length) throw new Error("truncated label");
    labels.push(buf.toString("utf8", from, from + length));
    pos = from + length;
    if (!jumped) end = pos;
  }
  return { name: labels.join("."), offset: end };
}

/** Parse an inbound packet, or null if it is not one we can read. Every
 * byte here arrived from the local network unauthenticated, so a malformed
 * packet must be a `null`, never a throw into the socket handler. */
export function decodeMessage(buf: Buffer): DnsMessage | null {
  return readMessage(buf)?.message ?? null;
}

function readMessage(buf: Buffer) {
  try {
    if (buf.length < 12) return null;
    const id = buf.readUInt16BE(0);
    const flags = buf.readUInt16BE(2);
    const questionCount = buf.readUInt16BE(4);
    const questions: Question[] = [];
    let offset = 12;
    for (let i = 0; i < questionCount; i++) {
      const decoded = decodeName(buf, offset);
      offset = decoded.offset;
      if (offset + 4 > buf.length) return null;
      const type = buf.readUInt16BE(offset);
      const klass = buf.readUInt16BE(offset + 2);
      offset += 4;
      questions.push({ name: decoded.name, type, unicast: (klass & QU) !== 0 });
    }
    return { message: { id, response: (flags & 0x8000) !== 0, questions }, offset };
  } catch {
    return null;
  }
}

/**
 * May this record tell a client to discard what it already holds?
 *
 * The cache-flush bit means "everything else you have cached for this name
 * and type is stale, drop it" (RFC 6762 §10.2), and two rules keep it off a
 * record here:
 *
 * - **Shared records (§10.2).** The PTR of `_openmausbot._tcp.local` is
 *   shared: every computer running the companion answers that same name with
 *   its own instance, and the service-type enumeration PTR is shared wider
 *   still. Flushing one tells the client to throw away the instances the
 *   other machines advertised, so the bit is forbidden on both.
 * - **Legacy-unicast replies (§6.7).** They go to a resolver with no mDNS
 *   cache to invalidate, which reads the top class bit as part of the class,
 *   so nothing in such a response may carry it.
 *
 * The rrtype test below is a shorthand that holds *for the records this file
 * builds*, and not a general rule: §2 defines shared versus unique over the
 * RRset, not over the type, so a PTR is not inherently shared nor an SRV
 * inherently unique. `serviceRecords` emits exactly four RRsets — two shared
 * PTRs, and SRV/TXT/A on names derived from this machine — and no other
 * shared type is constructed anywhere here, which is what makes the
 * shorthand safe. Add a record type and this predicate is the thing to
 * revisit.
 *
 * Nor does "unique" mean *verified* unique: §8.3 and §10.2 want the bit only
 * on a name defended by probing, and this responder deliberately does not
 * probe (see the note at the top of this file). Marking SRV/TXT/A is how a
 * client learns an address changed instead of holding the old one alongside
 * the new for its TTL — but the claim of sole ownership rests on the hashed
 * host name, not on §8.1. That gap predates this function and is unchanged
 * by it; the bit simply stopped going where the RFC forbids it outright.
 */
function mayFlush(record: ResourceRecord, legacy: boolean): boolean {
  return !legacy && record.type !== TYPE.PTR;
}

/** One resource record on the wire. `ttlOverride` is how a goodbye is sent:
 * the same records, TTL 0, meaning "forget what I told you". `flush` is the
 * caller's answer to `mayFlush` — stated at every call site rather than
 * defaulted, because the default that used to be here was "always". */
function encodeRecord(record: ResourceRecord, ttlOverride: number | undefined, flush: boolean): Buffer {
  let rdata: Buffer;
  let ttl: number;
  switch (record.type) {
    case TYPE.A: {
      const octets = record.data.split(".").map(Number);
      if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
        throw new Error(`not an IPv4 address: ${record.data}`);
      }
      rdata = Buffer.from(octets);
      ttl = TTL_HOST;
      break;
    }
    case TYPE.PTR:
      rdata = encodeName(record.data);
      ttl = TTL_SERVICE;
      break;
    case TYPE.TXT: {
      const entries = record.data.map((entry) => {
        const bytes = Buffer.from(entry, "utf8");
        if (bytes.length > 255) throw new Error(`TXT entry longer than 255 bytes: ${entry}`);
        return Buffer.concat([Buffer.from([bytes.length]), bytes]);
      });
      // an empty TXT record is one zero-length string, never zero bytes
      rdata = entries.length ? Buffer.concat(entries) : Buffer.from([0]);
      ttl = TTL_SERVICE;
      break;
    }
    case TYPE.SRV: {
      const header = Buffer.alloc(6);
      header.writeUInt16BE(0, 0); // priority
      header.writeUInt16BE(0, 2); // weight
      header.writeUInt16BE(record.data.port, 4);
      rdata = Buffer.concat([header, encodeName(record.data.target)]);
      ttl = TTL_HOST;
      break;
    }
  }

  const name = encodeName(record.name);
  const fixed = Buffer.alloc(10);
  fixed.writeUInt16BE(record.type, 0);
  fixed.writeUInt16BE(flush ? CLASS_IN | FLUSH : CLASS_IN, 2);
  fixed.writeUInt32BE(ttlOverride ?? ttl, 4);
  fixed.writeUInt16BE(rdata.length, 8);
  return Buffer.concat([name, fixed, rdata]);
}

export function encodeResponse(
  answers: ResourceRecord[],
  additionals: ResourceRecord[] = [],
  opts: { id?: number; ttl?: number; questions?: Question[]; legacy?: boolean } = {},
): Buffer {
  const questions = opts.questions ?? [];
  // Carried explicitly rather than inferred from the echoed questions: the
  // echo is what §6.7 asks for, the flush policy is a separate rule of the
  // same section, and tying one to the other hides the second.
  const legacy = opts.legacy ?? false;
  const header = Buffer.alloc(12);
  header.writeUInt16BE(opts.id ?? 0, 0);
  header.writeUInt16BE(0x8400, 2); // QR=1 (response), AA=1 (authoritative)
  header.writeUInt16BE(questions.length, 4);
  header.writeUInt16BE(answers.length, 6);
  header.writeUInt16BE(0, 8);
  header.writeUInt16BE(additionals.length, 10);

  const questionBytes = questions.map((question) => {
    const suffix = Buffer.alloc(4);
    suffix.writeUInt16BE(question.type, 0);
    suffix.writeUInt16BE(CLASS_IN, 2);
    return Buffer.concat([encodeName(question.name), suffix]);
  });

  return Buffer.concat([
    header,
    ...questionBytes,
    ...answers.map((record) => encodeRecord(record, opts.ttl, mayFlush(record, legacy))),
    ...additionals.map((record) => encodeRecord(record, opts.ttl, mayFlush(record, legacy))),
  ]);
}

// ── the service we advertise ───────────────────────────────────────────

/** The service being advertised: what it is called, where it answers, and
 * the addresses that resolve to this machine. */
export interface ServiceInfo {
  /** human-readable instance name — what a picker on the phone shows */
  name: string;
  /** e.g. "_openmausbot._tcp" */
  type: string;
  port: number;
  /** the name our A records claim, e.g. "openmausbot-1a2b3c4d.local" */
  host: string;
  addresses: string[];
  /** DNS-SD key=value pairs */
  txt: string[];
}

const recordKey = (record: ResourceRecord) =>
  `${record.name.toLowerCase()}|${record.type}|${JSON.stringify(record.data)}`;

/** Records, each appearing once, minus any already in `exclude` — an answer
 * repeated in the additional section is wasted bytes in a 1500-byte budget. */
function dedupe(records: ResourceRecord[], exclude: ResourceRecord[] = []): ResourceRecord[] {
  const seen = new Set(exclude.map(recordKey));
  const out: ResourceRecord[] = [];
  for (const record of records) {
    const key = recordKey(record);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(record);
  }
  return out;
}

/** The four records that describe the service, as a browser expects them. */
export function serviceRecords(service: ServiceInfo) {
  const serviceName = `${service.type}.local`;
  const instance = `${service.name}.${serviceName}`;
  return {
    serviceName,
    instance,
    ptr: { name: serviceName, type: TYPE.PTR, data: instance } as ResourceRecord,
    srv: {
      name: instance,
      type: TYPE.SRV,
      data: { port: service.port, target: service.host },
    } as ResourceRecord,
    txt: { name: instance, type: TYPE.TXT, data: service.txt } as ResourceRecord,
    addresses: service.addresses.map(
      (address) => ({ name: service.host, type: TYPE.A, data: address }) as ResourceRecord,
    ),
  };
}

/** Everything we shout when we arrive (and, with ttl 0, when we leave). */
export function announcement(service: ServiceInfo): ResourceRecord[] {
  const { ptr, srv, txt, addresses } = serviceRecords(service);
  return [ptr, srv, txt, ...addresses];
}

/** What to answer a query with — the whole protocol decision, kept pure so
 * it can be read and tested without a socket.
 *
 * A PTR question is answered with SRV, TXT and A in the additional section
 * (RFC 6763 §12): browsing then resolves in one round trip instead of three,
 * which is the difference between a picker that fills in instantly and one
 * that looks broken for a second. */
export function answersFor(
  message: DnsMessage,
  service: ServiceInfo,
): { answers: ResourceRecord[]; additionals: ResourceRecord[] } {
  if (message.response) return { answers: [], additionals: [] };
  const { serviceName, instance, ptr, srv, txt, addresses } = serviceRecords(service);
  const answers: ResourceRecord[] = [];
  const additionals: ResourceRecord[] = [];

  for (const question of message.questions) {
    const name = question.name.toLowerCase();
    const asks = (type: number) => question.type === type || question.type === TYPE.ANY;

    if (name === SERVICE_ENUMERATION && asks(TYPE.PTR)) {
      answers.push({ name: SERVICE_ENUMERATION, type: TYPE.PTR, data: serviceName });
    } else if (name === serviceName.toLowerCase() && asks(TYPE.PTR)) {
      answers.push(ptr);
      additionals.push(srv, txt, ...addresses);
    } else if (name === instance.toLowerCase()) {
      if (asks(TYPE.SRV)) {
        answers.push(srv);
        additionals.push(...addresses);
      }
      if (asks(TYPE.TXT)) answers.push(txt);
    } else if (name === service.host.toLowerCase() && asks(TYPE.A)) {
      answers.push(...addresses);
    }
  }

  const deduped = dedupe(answers);
  return { answers: deduped, additionals: dedupe(additionals, deduped) };
}

// ── naming ─────────────────────────────────────────────────────────────

/** One DNS label: no dots (they would split it into two labels), no control
 * characters, and inside the 63-byte limit even in UTF-8. */
export function dnsLabel(text: string, fallback = "Sagax"): string {
  let label = text
    // oxlint-disable-next-line no-control-regex -- control characters are not valid in a DNS label
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\./g, " ")
    .trim();
  label = clampBytes(label, 63).trimEnd();
  return label || fallback;
}

/** Clamp to a byte budget without splitting a character.
 *
 * Both limits in DNS-SD are byte counts — 63 for a label, 255 for a TXT entry
 * — and `String.prototype.slice` counts UTF-16 code units instead. Two hundred
 * CJK characters are six hundred bytes, so a name measured the wrong way
 * produces a record that is not truncated but malformed, and discovery stops
 * working silently for exactly the people whose names are not Latin.
 *
 * Iterating the string yields whole code points, so an emoji or a surrogate
 * pair is kept or dropped entire rather than cut in half. */
export function clampBytes(text: string, limit: number): string {
  if (Buffer.byteLength(text, "utf8") <= limit) return text;
  let out = "";
  let size = 0;
  for (const character of text) {
    const width = Buffer.byteLength(character, "utf8");
    if (size + width > limit) break;
    out += character;
    size += width;
  }
  return out;
}

/** A host name nothing else on the network claims.
 *
 * Deliberately not `<hostname>.local`: on macOS the system responder owns
 * that name and defends it, and picking a fight with mDNSResponder over the
 * user's own machine name is a bad trade for a companion feature. */
export function defaultHostName(machine = hostname()): string {
  const digest = createHash("sha256").update(machine).digest("hex").slice(0, 8);
  return `openmausbot-${digest}.local`;
}

/** macOS point-to-point tunnels: utun (every VPN, Tailscale, tun2socks),
 * ipsec, ppp. Multicast cannot cross them, and on macOS 27 closing a socket
 * that held memberships on a utun that came or went hung the kernel and
 * panicked the Mac. Typed-address and tailnet pairing do not use mDNS.
 * Upstream #4802. */
const MAC_TUNNEL_INTERFACE = /^(utun|ipsec|ppp)\d*$/i;

/**
 * Every IPv4 address worth publishing.
 *
 * This is `lanAddresses()` under a name that says why mDNS wants it. It used
 * to be a second copy of the same filter, which is the kind of duplication
 * that stays correct right up until one side learns about a new interface
 * type and the other does not — and the failure then is a phone that
 * discovers the computer but cannot reach it. A Mac's tunnels are left out.
 */
export function advertisableAddresses(interfaces = networkInterfaces(), platform = process.platform): string[] {
  return lanInterfaces(interfaces)
    .filter((entry) => platform !== "darwin" || !MAC_TUNNEL_INTERFACE.test(entry.name))
    .map((entry) => entry.address);
}


const PEER_TYPE = "_sagax-peer._udp";
const PEER_SERVICE = PEER_TYPE + ".local";
const ROTATION_MS = 15 * 60_000;
const MIN_KEY_BYTES = 32;
/** RFC 6762 §17: no mDNS message is larger, headers included. */
const MAX_DATAGRAM_BYTES = 9000;
const MAX_PEERS_PER_DATAGRAM = 8;
const MAX_PEER_NAME_BYTES = 120;
const MAX_ANSWERS_PER_SECOND = 10;

const currentEpoch = () => Math.floor(Date.now() / ROTATION_MS);

export interface DiscoveredPeer {
  /** The stored name for a contact, the announced one for anybody else. */
  displayName: string;
  /** Where the announcement came from. */
  address: string;
  rotatingId: string;
  contactId: string | null;
  /** The contact whose display name this peer announces without being that
   * contact: same name, different id. Null for a contact. */
  namesakeOf: string | null;
}

export interface PeerContact {
  contactId: string;
  displayName: string;
  discoveryKey: Uint8Array;
}

export interface PeerDiscovery {
  displayName: string;
  /** Dedicated random discovery material shared with existing contacts. */
  discoveryKey: Uint8Array;
  /** Read once per rotation: call `discover` again when the list changes. */
  contacts: readonly PeerContact[];
  /** A discovery hint only. The contact transport still authenticates the peer. */
  onPeer(peer: DiscoveredPeer): void | Promise<void>;
}

function peerId(key: Uint8Array, epoch: number): string {
  return createHmac("sha256", key).update("sagax-peer:" + epoch).digest("hex").slice(0, 32);
}

/** A display name fit to show: no control or bidirectional control
 * characters, and a bounded length. */
function peerName(text: string): string {
  const plain = text
    // oxlint-disable-next-line no-control-regex -- control characters do not belong in a name
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, "")
    .trim();
  return clampBytes(plain, MAX_PEER_NAME_BYTES).trimEnd();
}

const nameKey = (name: string) => peerName(name).normalize("NFKC").toLowerCase();

interface KnownIds {
  epoch: number;
  own: Set<string>;
  contacts: Map<string, PeerContact>;
  names: Map<string, string>;
}

/** Every id worth recognizing during one epoch, so that a received peer costs
 * a lookup. The epochs before and after are included as clock tolerance
 * between two computers, nothing more. */
function knownIds(options: PeerDiscovery, epoch: number): KnownIds {
  const epochs = [epoch, epoch - 1, epoch + 1];
  const contacts = new Map<string, PeerContact>();
  const names = new Map<string, string>();
  for (const contact of options.contacts) {
    const name = nameKey(contact.displayName);
    if (name && !names.has(name)) names.set(name, contact.contactId);
    const key = contact.discoveryKey;
    if (key.byteLength < MIN_KEY_BYTES) continue;
    for (const at of epochs) {
      const id = peerId(key, at);
      if (!contacts.has(id)) contacts.set(id, contact);
    }
  }
  return { epoch, own: new Set(epochs.map(at => peerId(options.discoveryKey, at))), contacts, names };
}

function peerService(options: PeerDiscovery, addresses: string[], epoch: number): ServiceInfo {
  const name = peerId(options.discoveryKey, epoch);
  return {
    name, addresses, type: PEER_TYPE, host: name + ".local", port: MDNS_PORT,
    txt: ["name=" + peerName(options.displayName), "id=" + name],
  };
}

const BROWSE_QUERY = (() => {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(1, 4);
  return Buffer.concat([header, encodeName(PEER_SERVICE), Buffer.from([0, TYPE.PTR, 0, CLASS_IN])]);
})();

// A browse answer carries PTR and TXT in either order, often in separate
// sections. Only report complete pairs from the same validated datagram.
function readPeers(buf: Buffer, offset: number) {
  const instances = new Set<string>();
  const names = new Map<string, string>();
  try {
    const count = buf.readUInt16BE(6) + buf.readUInt16BE(8) + buf.readUInt16BE(10);
    for (let i = 0; i < count; i++) {
      const owner = decodeName(buf, offset);
      const name = owner.name.toLowerCase();
      const type = buf.readUInt16BE(owner.offset);
      const klass = buf.readUInt16BE(owner.offset + 2) & ~FLUSH;
      const ttl = buf.readUInt32BE(owner.offset + 4);
      let pos = owner.offset + 10;
      offset = pos + buf.readUInt16BE(owner.offset + 8);
      if (offset > buf.length) return [];
      if (klass !== CLASS_IN || !ttl) continue;
      if (type === TYPE.PTR && name === PEER_SERVICE) {
        const target = decodeName(buf, pos);
        if (target.offset !== offset) return [];
        instances.add(target.name.toLowerCase());
      } else if (type === TYPE.TXT && name.endsWith("." + PEER_SERVICE)) {
        let id = "";
        let displayName = "";
        while (pos < offset) {
          const length = buf[pos++];
          if (pos + length > offset) return [];
          const field = buf.toString("utf8", pos, pos + length);
          if (field.startsWith("name=")) displayName = peerName(field.slice(5));
          if (field.startsWith("id=")) id = field.slice(3);
          pos += length;
        }
        if (/^[a-f0-9]{32}$/.test(id) && name === id + "." + PEER_SERVICE && displayName) {
          names.set(id, displayName);
        }
      }
    }
  } catch {
    return [];
  }
  return Array.from(names, ([rotatingId, displayName]) => ({ rotatingId, displayName }))
    .filter(peer => instances.has(peer.rotatingId + "." + PEER_SERVICE))
    .slice(0, MAX_PEERS_PER_DATAGRAM);
}

function physicalNetworks(interfaces: ReturnType<typeof networkInterfaces>, platform: NodeJS.Platform) {
  return Object.fromEntries(Object.entries(interfaces).map(([name, entries]) =>
    [name, entries?.filter(entry => isPhysicalLan(name, entry, platform))]));
}

/** The announced addresses that share a network with `from`. */
function addressesFacing(from: string, addresses: string[], interfaces: ReturnType<typeof networkInterfaces>) {
  return addresses.filter(address => isOnLink(from, {
    lan: Object.values(interfaces).flatMap(entries => entries ?? []).filter(entry => entry.address === address),
  }));
}

/** An announcement, or a goodbye with ttl 0. A peer announcement says on each
 * interface only the address that interface has. */
function announce(service: ServiceInfo, perInterface: boolean, ttl?: number): Buffer | ((address: string) => Buffer) {
  if (!perInterface) return encodeResponse(announcement(service), [], { ttl });
  return address => encodeResponse(announcement({ ...service, addresses: [address] }), [], { ttl });
}

// ── the responder ──────────────────────────────────────────────────────

/** The slice of `dgram.Socket` the responder drives. A structural seam
 * rather than the concrete class, because the multicast behaviour that
 * matters most — every group send pinned to each advertised interface —
 * is observable only from the socket's side of the call, and CI runners
 * rarely route multicast at all. The real socket satisfies this shape. */
export interface ResponderSocket {
  on(event: "error", listener: (error: Error) => void): void;
  on(event: "message", listener: (message: Buffer, remote: { address: string; port: number }) => void): void;
  once(event: "error", listener: (error: Error) => void): void;
  bind(port: number, callback?: () => void): void;
  setMulticastTTL(ttl: number): void;
  addMembership(group: string, membershipInterface?: string): void;
  setMulticastInterface(multicastInterface: string): void;
  send(packet: Buffer, port: number, address: string, callback?: (error: Error | null) => void): void;
  close(callback?: () => void): void;
  address(): { port: number };
}

/** Bind port and mode. All of these exist for tests: the real thing is 5353,
 * multicast, on a real socket, and has no reason to be anything else. */
export interface ResponderOptions {
  /** Test rigs bind an ephemeral port and skip the group join; the packet
   * handling below is the same code either way. */
  port?: number;
  multicast?: boolean;
  /** Test rigs substitute a recording socket: interface pinning never
   * reaches the wire in CI, so the socket is where it can be asserted. */
  socketFactory?: () => ResponderSocket;
  platform?: NodeJS.Platform;
  interfaces?: typeof networkInterfaces;
}

/** A Bonjour responder, small enough to read: it announces one service, and
 * answers questions about that service from the local link. No dependency,
 * because a discovery nicety is not worth a supply chain. */
export class MdnsResponder {
  private socket: ResponderSocket | null = null;
  private service: ServiceInfo | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];
  /** Multicast sends, strictly one after another — see `send`. */
  private sendQueue: Promise<void> = Promise.resolve();
  private readonly port: number;
  private readonly multicast: boolean;
  private readonly socketFactory: () => ResponderSocket;
  private readonly interfaces: typeof networkInterfaces;
  private discovery?: PeerDiscovery;
  private known?: KnownIds;
  /** Bumped by every start and stop, so that a start still binding its socket
   * can tell it has been overtaken. */
  private run = 0;
  private answered = { since: 0, count: 0 };
  private refresh?: ReturnType<typeof setInterval>;
  private readonly platform: NodeJS.Platform;

  constructor(options: ResponderOptions = {}) {
    this.port = options.port ?? MDNS_PORT;
    this.multicast = options.multicast ?? true;
    this.socketFactory = options.socketFactory ?? (() => createSocket({ type: "udp4", reuseAddr: true }));
    this.interfaces = options.interfaces ?? networkInterfaces;
    this.platform = options.platform ?? process.platform;
  }

  /** Whether the socket is up. False is normal and not an error. */
  get advertising(): boolean {
    return this.socket !== null;
  }

  /** The bound port — ephemeral ports make this the only way to find it. */
  address(): number | null {
    try {
      return this.socket?.address().port ?? null;
    } catch {
      return null;
    }
  }

  /** Start advertising. Resolves false when mDNS could not start, which is
   * never fatal: pairing by typed address still works, and a companion
   * feature must not take the harness down because port 5353 was busy. */
  async advertise(service: ServiceInfo): Promise<boolean> {
    return this.start(() => service);
  }

  /** Start a standalone UDP responder and browser, independent of phone access.
   * Call it again after a network change: it replaces the previous run and
   * announces the addresses of that moment. Resolves false, with nothing
   * running, for a key under 32 bytes or when no LAN is available, and false
   * for a start that a later one replaced. */
  async discover(options: PeerDiscovery): Promise<boolean> {
    if (options.discoveryKey.byteLength < MIN_KEY_BYTES) {
      await this.stop();
      return false;
    }
    return this.start(() => {
      const networks = physicalNetworks(this.interfaces(), this.platform);
      return peerService(options, advertisableAddresses(networks, this.platform), currentEpoch());
    }, options);
  }

  /** `describe` runs once the previous run is over, so it sees the network
   * as it is then. */
  private async start(describe: () => ServiceInfo, discovery?: PeerDiscovery): Promise<boolean> {
    const run = ++this.run;
    await this.teardown();
    if (run !== this.run) return false;
    const service = describe();
    if (!service.addresses.length) return false;

    const socket = this.socketFactory();
    // Bind errors arrive as events, and an unhandled 'error' on a socket
    // is an uncaught exception that would take the harness with it.
    // Only the socket in use may stop the responder.
    socket.on("error", () => {
      if (this.socket === socket) void this.stop();
    });
    socket.on("message", (buf, remote) => this.handle(buf, remote.address, remote.port));

    try {
      await new Promise<void>((resolve, reject) => {
        socket.once("error", reject);
        socket.bind(this.port, () => resolve());
      });
    } catch {
      try {
        socket.close();
      } catch {
        /* never bound */
      }
      return false;
    }
    if (run !== this.run) {
      try {
        socket.close();
      } catch {
        /* already closed */
      }
      return false;
    }

    if (this.multicast) {
      try {
        socket.setMulticastTTL(MULTICAST_TTL);
      } catch {
        /* not fatal — the default TTL still reaches the local link */
      }
      // Join on each interface explicitly: the default route is not
      // necessarily the network the phone is on.
      let joined = false;
      for (const address of service.addresses) {
        try {
          socket.addMembership(MDNS_ADDRESS, address);
          joined = true;
        } catch {
          /* interface went away, or already joined */
        }
      }
      if (!joined) {
        // On a Mac the default route may be a VPN tunnel (see
        // MAC_TUNNEL_INTERFACE), so there is no fallback: with no group
        // joined, discovery is not running.
        if (discovery || this.platform === "darwin") {
          try {
            socket.close();
          } catch {
            /* already closed */
          }
          return false;
        }
        try {
          socket.addMembership(MDNS_ADDRESS);
        } catch {
          /* no multicast here; announcements below will simply go nowhere */
        }
      }
    }

    this.socket = socket;
    this.service = service;
    this.discovery = discovery;
    this.known = undefined;
    if (discovery) {
      this.refresh = setInterval(() => this.announce(), 60_000);
      this.refresh.unref?.();
    }
    // RFC 6762 §8.3: announce more than once, spaced out, because the first
    // packet is the one most likely to be lost.
    for (const delay of [0, 1000, 3000]) {
      const timer = setTimeout(() => this.announce(), delay);
      timer.unref?.();
      this.timers.push(timer);
    }
    return true;
  }

  /** Stop advertising, telling the network to forget us rather than letting
   * the records rot in caches for 75 minutes (RFC 6762 §10.1). */
  async stop(): Promise<void> {
    this.run++;
    await this.teardown();
  }

  private async teardown(): Promise<void> {
    clearInterval(this.refresh);
    const discovering = this.discovery !== undefined;
    this.discovery = undefined;
    for (const timer of this.timers.splice(0)) clearTimeout(timer);
    const socket = this.socket;
    const service = this.service;
    this.socket = null;
    this.service = null;
    if (!socket) return;
    if (service) {
      // Wait for the datagram to actually leave. `send` is asynchronous and
      // `close` does not flush a queued one, so firing the goodbye and
      // closing in the same tick discards it — and the records it was meant
      // to withdraw sit in every cache on the network for 75 minutes,
      // pointing a phone at a computer that has stopped answering. Bounded,
      // because shutdown must not hang on a network that is already gone.
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        const timer = setTimeout(finish, GOODBYE_FLUSH_MS);
        timer.unref?.();
        try {
          this.send(socket, announce(service, discovering, 0), service.addresses, () => {
            clearTimeout(timer);
            finish();
          });
        } catch {
          clearTimeout(timer);
          finish();
        }
      });
    }
    await new Promise<void>((resolve) => {
      try {
        socket.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }

  private rotate() {
    if (!this.discovery || !this.socket || !this.service) return;
    const next = peerService(this.discovery, this.service.addresses, currentEpoch());
    if (next.name === this.service.name) return;
    this.send(this.socket, announce(this.service, true, 0), next.addresses);
    this.service = next;
  }

  /** Say we are here, unprompted. Sent a few times, because the first packet
   * is the one most likely to be lost (RFC 6762 §8.3). */
  private announce() {
    if (!this.socket || !this.service) return;
    try {
      this.rotate();
      const discovering = this.discovery !== undefined;
      const packet = announce(this.service, discovering, discovering ? TTL_HOST : undefined);
      this.send(this.socket, packet, this.service.addresses);
      if (discovering) this.send(this.socket, BROWSE_QUERY, this.service.addresses);
    } catch {
      /* the interface may have gone away between timer and send */
    }
  }

  /** Answer one query, if it is about us and came from somewhere local. */
  private handle(buf: Buffer, from: string, fromPort: number) {
    if (!this.socket || !this.service) return;
    // RFC 6762 §5.5 and §11: a responder answers the local link. Answering
    // anyone makes this socket a reflector — a spoofed source address turns
    // a small query into a larger answer aimed wherever the attacker likes,
    // and the answer is bigger than the question, which is the whole trick.
    // Dropped before decoding, so a packet from off-link costs nothing.
    if (this.discovery && buf.length > MAX_DATAGRAM_BYTES) return;
    const interfaces = this.interfaces();
    if (!isOnLink(from, this.discovery ? physicalNetworks(interfaces, this.platform) : interfaces)) return;
    const parsed = readMessage(buf);
    if (!parsed) return;
    const { message, offset } = parsed;
    if (message.response) {
      if (fromPort === MDNS_PORT) this.report(readPeers(buf, offset), from);
      return;
    }
    if (!message.questions.length) return;
    // Multicast loops back: our own browse query is not a question to us.
    if (
      this.discovery && fromPort === MDNS_PORT && this.service.addresses.includes(from) && buf.equals(BROWSE_QUERY)
    ) return;
    this.rotate();
    const service = this.service;
    if (!answersFor(message, service).answers.length) return;
    if (this.discovery && !this.mayAnswer()) return;

    // RFC 6762 §6.7: a query from a port other than 5353 is a legacy
    // resolver, and its reply goes back to that port, echoing the id and
    // the question it asked. The QU bit asks for the same directness.
    const legacy = fromPort !== MDNS_PORT;
    const unicast = legacy || message.questions.some((question) => question.unicast);
    const ttl = this.discovery ? TTL_HOST : undefined;
    const answer = (addresses: string[]) => {
      const { answers, additionals } = answersFor(message, { ...service, addresses });
      return encodeResponse(answers, additionals, {
        ttl,
        ...(legacy ? { id: message.id, questions: message.questions, legacy: true } : {}),
      });
    };
    try {
      // A unicast answer goes back the way the question came — the kernel
      // routes it like any datagram, and pinning it to an advertised
      // interface would be exactly wrong. Only group sends are pinned.
      if (unicast) {
        const addresses = this.discovery ? addressesFacing(from, service.addresses, interfaces) : service.addresses;
        this.socket.send(answer(addresses), fromPort, from);
      } else {
        const packet = this.discovery ? (address: string) => answer([address]) : answer(service.addresses);
        this.send(this.socket, packet, service.addresses);
      }
    } catch {
      /* a send failure is one lost answer; the asker retries */
    }
  }

  /** A plain ceiling on answers; announcements are on their own timer. */
  private mayAnswer(): boolean {
    const now = Date.now();
    const elapsed = now - this.answered.since;
    if (elapsed >= 1000 || elapsed < 0) this.answered = { since: now, count: 0 };
    return ++this.answered.count <= MAX_ANSWERS_PER_SECOND;
  }

  /** Hand the peers of one datagram to the caller, contacts recognized. */
  private report(peers: ReturnType<typeof readPeers>, address: string) {
    const discovery = this.discovery;
    if (!discovery || !peers.length) return;
    const epoch = currentEpoch();
    if (this.known?.epoch !== epoch) this.known = knownIds(discovery, epoch);
    const { own, contacts, names } = this.known;
    for (const { rotatingId, displayName } of peers) {
      // the callback may have stopped or restarted discovery
      if (this.discovery !== discovery) return;
      if (own.has(rotatingId)) continue;
      const contact = contacts.get(rotatingId);
      void this.notify(discovery, {
        displayName: contact?.displayName ?? displayName,
        address,
        rotatingId,
        contactId: contact?.contactId ?? null,
        namesakeOf: contact ? null : names.get(nameKey(displayName)) ?? null,
      });
    }
  }

  /** A failing callback, synchronous or not, loses its own peer only. */
  private async notify(discovery: PeerDiscovery, peer: DiscoveredPeer) {
    try {
      await discovery.onPeer(peer);
    } catch {
      /* the caller's failure; discovery goes on */
    }
  }

  /** Multicast a packet to the group, once per advertised interface.
   *
   * Always to 5353, whatever port this responder is bound to: the destination
   * is where mDNS listens, not where we happen to be. Using the bind port
   * sent announcements to a port with nobody on it — and threw outright when
   * that port was 0, which is what an ephemeral bind gives you.
   *
   * Once per interface, because a bare group send leaves on whichever single
   * interface the kernel routes 224.0.0.251 to — with a VPN or a VM bridge
   * up, that can be a network the phone is not on, and the responder then
   * believes it is advertising while nobody can hear it. Joining the group
   * per interface (in `advertise`) only fixes the receive side; the send
   * side is pinned here with `setMulticastInterface`.
   *
   * And strictly serialized, because `setMulticastInterface` redirects every
   * *subsequent* send on the socket while `send` itself completes a tick
   * later: two bursts running interleaved could race their pins and both
   * leave on whichever interface was pinned last. One queue, pin, wait for
   * the datagram out, pin the next.
   *
   * Unicast mode has no group to announce to, so there is nothing to send;
   * it exists for tests, which ask directly and are answered in `handle`. */
  private send(
    socket: ResponderSocket,
    packet: Buffer | ((address: string) => Buffer),
    addresses: string[],
    done?: (error: Error | null) => void,
  ) {
    if (!this.multicast) {
      done?.(null);
      return;
    }
    this.sendQueue = this.sendQueue.then(async () => {
      for (const address of addresses) {
        await new Promise<void>((resolve) => {
          try {
            socket.setMulticastInterface(address);
          } catch {
            // the interface vanished between enumeration and send — sleep,
            // VPN drop, cable pulled. Its packet is lost either way; the
            // remaining interfaces still matter, so skip rather than throw.
            resolve();
            return;
          }
          try {
            const bytes = typeof packet === "function" ? packet(address) : packet;
            socket.send(bytes, MDNS_PORT, MDNS_ADDRESS, () => resolve());
          } catch {
            resolve();
          }
        });
      }
      done?.(null);
    });
  }
}
