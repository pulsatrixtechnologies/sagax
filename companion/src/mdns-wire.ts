/** RFC 6762 §10: host records are short-lived, service records are not. */
export const TTL_HOST = 120;
const TTL_SERVICE = 4500;

export const TYPE = { A: 1, PTR: 12, TXT: 16, SRV: 33, ANY: 255 } as const;
export const CLASS_IN = 1;
/** Top bit of a record's class: "this replaces whatever you cached." */
export const FLUSH = 0x8000;
/** Top bit of a question's class: "answer me directly, not to the group." */
const QU = 0x8000;
/** The meta-query browsers use to enumerate service types on a network. */
export const SERVICE_ENUMERATION = "_services._dns-sd._udp.local";

// ── wire format ────────────────────────────────────────────────────────

export interface Question {
  name: string;
  type: number;
  /** the QU bit - the asker wants a unicast reply */
  unicast: boolean;
}

export interface DnsMessage {
  id: number;
  /** true for a response */
  response: boolean;
  questions: Question[];
}

/** A record we can answer with. `ResourceRecord`, not `Record` - the latter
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
export function decodeName(buf: Buffer, start: number): { name: string; offset: number } {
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

export function readMessage(buf: Buffer) {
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
 * inherently unique. `serviceRecords` emits exactly four RRsets - two shared
 * PTRs, and SRV/TXT/A on names derived from this machine - and no other
 * shared type is constructed anywhere here, which is what makes the
 * shorthand safe. Add a record type and this predicate is the thing to
 * revisit.
 *
 * Nor does "unique" mean *verified* unique: §8.3 and §10.2 want the bit only
 * on a name defended by probing, and this responder deliberately does not
 * probe (see the note at the top of this file). Marking SRV/TXT/A is how a
 * client learns an address changed instead of holding the old one alongside
 * the new for its TTL - but the claim of sole ownership rests on the hashed
 * host name, not on §8.1. That gap predates this function and is unchanged
 * by it; the bit simply stopped going where the RFC forbids it outright.
 */
function mayFlush(record: ResourceRecord, legacy: boolean): boolean {
  return !legacy && record.type !== TYPE.PTR;
}

/** One resource record on the wire. `ttlOverride` is how a goodbye is sent:
 * the same records, TTL 0, meaning "forget what I told you". `flush` is the
 * caller's answer to `mayFlush` - stated at every call site rather than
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
