// What a phone line says of who is there reaches a turn by one way only (server/bots/telephony-event.ts, senderProven).
// A number can be shown by anybody: a new reader of `authenticated`, or a new place where the server says that a person
// wrote a line, fails here until it is read and shown to be about a proven person.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { parseTelephonyEvent, provesCaller, senderProven, TELEPHONY_EVENTS } from "./telephony-event.ts";

const SERVER = fileURLToPath(new URL("..", import.meta.url));

function codeOf(path: string): string {
  return readFileSync(join(SERVER, path), "utf8").split("\n").filter((line) => !/^\s*(\/\/|\/?\*)/.test(line)).map((line) => line.replace(/\s\/\/ .*$/, "")).join("\n");
}
function files(): string[] {
  return readdirSync(SERVER, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts") && !/\.test\.ts$|\.d\.ts$/.test(entry.name))
    .map((entry) => relative(SERVER, join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
    .filter((path) => !/(^|\/)(testing|fixtures|node_modules)\//.test(path));
}
const counts = (pattern: RegExp) => Object.fromEntries(files().flatMap((path) => {
  const found = codeOf(path).match(pattern)?.length ?? 0;
  return found ? [[path, found]] : [];
}));

it("the server says a person wrote a line in these places only", () => {
  expect(counts(/\btyped: true\b/g)).toEqual({
    // the caller of a Live call, and a line said while the person listens: both signed in to the app
    "host/calls-wiring.ts": 1,
    "host/voice-wiring.ts": 1,
    // a person of the phone line, when they are proven to be there
    "mail/inbound-area.ts": 1,
    // a chat message a meeting's own page was given: no line of a conversation
    "meetings/meet-scripts.ts": 1,
  });
  expect(codeOf("mail/inbound-area.ts")).toContain("...(proven ? { typed: true } : { unproven: via, unprovenBy: unprovenSourceOf(from, via) })");
});

it("what the phone service calls authenticated is read by the one rule, and to know a text's number", () => {
  const readers = counts(/\b(?:event|input)\.authenticated\b/g);
  expect(readers).toEqual({ "bots/telephony-event.ts": 1, "bots/bot-inbound-telephony.ts": 1, "sms-conversation.ts": 1 });
});

it("nothing but the carrier's full attestation, the PIN or a call the line placed proves a caller, and nothing a text", () => {
  for (const by of ["attested", "pin", "dialed"]) expect(provesCaller(by), by).toBe(true);
  for (const by of [undefined, null, "", "caller_id", "Attested", "attested ", "something", "constructor", "__proto__", true, 1, ["pin"]]) expect(provesCaller(by), String(by)).toBe(false);
  for (const event of TELEPHONY_EVENTS) {
    expect(senderProven({ event, authenticated: true, identifiedBy: "pin" }), event).toBe(event !== "sms");
    expect(senderProven({ event, authenticated: false, identifiedBy: "pin" }), event).toBe(false);
    expect(senderProven({ event, authenticated: true }), event).toBe(false);
  }
});

it("a way the phone service recognizes people that is not known here is taken in, and proves nothing", () => {
  const body = {
    contract: "perspicax-voice/1", event: "call_request", eventId: "call_request:CA1", receivedAt: "2026-12-22T14:05:09Z", line: { id: "l", number: "+15145550199" },
    from: "+15145550100", authenticated: true, person: { id: "u_1", name: "Ada" }, content: { trust: "caller", text: "Hi" }, botId: "bot_abc",
    directives: { thirdPartyCall: "card", clientPhoneSource: "provided" },
  };
  for (const identifiedBy of ["something", "x".repeat(500), 1, null]) {
    const event = parseTelephonyEvent({ ...body, identifiedBy });
    expect(event, String(identifiedBy)).not.toBeNull();
    expect(senderProven(event!), String(identifiedBy)).toBe(false);
  }
});
