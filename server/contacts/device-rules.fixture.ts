// What the two files of random sequences over server/contacts/device-rules.ts
// share: keys that are only names, lists with no real signature, one contact
// and the reader's clock.
import type { DeviceList, KnownDevices, SignedDeviceList } from "../../shared/contacts.ts";
import { applyList, deviceVerdict, type Applied, type DeviceRules } from "./device-rules.ts";

export const DAY = 24 * 60 * 60 * 1000;
export const NOW = Date.UTC(2026, 11, 24);
export const key = (name: string) => name.padEnd(43, "A");
const PERSON = key("person");
const SIGNATURE = "A".repeat(86);

export interface Change { removed?: string[]; recovery?: string; recoveredAt?: number; second?: string; expiresAt?: number }
export function made(signer: string, version: number, devices: string[], { removed = [], recovery, recoveredAt, second, expiresAt = version + 400 * DAY }: Change = {}): SignedDeviceList {
  const list: DeviceList = { person: PERSON, version, signer, devices: devices.map((id) => ({ id, expiresAt })), removed: removed.filter((id) => !devices.includes(id)) };
  if (recovery) list.recovery = recovery;
  if (recoveredAt !== undefined) list.recoveredAt = recoveredAt;
  return { list, personSignature: SIGNATURE, signerSignature: SIGNATURE, ...(second ? { second: { device: second, signature: SIGNATURE } } : {}) };
}
export const bySheet = (sheet: string, version: number, devices: string[]) => made(sheet, version, devices, { recovery: sheet, recoveredAt: version });

export class Contact {
  known: KnownDevices | undefined;
  clock = NOW;
  rules: DeviceRules;
  /** Everything ever delivered, to deliver again. */
  given: SignedDeviceList[] = [];
  constructor(rules: DeviceRules, first: SignedDeviceList) {
    this.rules = rules;
    this.give(first);
  }
  give(signed: SignedDeviceList): Applied {
    const applied = applyList(this.known, signed, this.clock, this.rules);
    this.known = applied.known;
    this.given.push(signed);
    return applied;
  }
  /** The same contact, to try something without a trace. */
  fork(): Contact {
    const copy = Object.assign(Object.create(Contact.prototype) as Contact, this);
    copy.known = structuredClone(this.known);
    copy.given = [...this.given];
    return copy;
  }
  ok(ids: readonly string[]): string[] {
    return ids.filter((id) => deviceVerdict(this.known!, id, this.clock, this.rules) === "ok");
  }
}
