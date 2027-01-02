// Server-only exchange (#10244). Each endpoint belongs to an authenticated
// owner. Only data crosses the wire. Keep callbacks local and
// discard them on logout or account deletion. Authenticate the issuer's reply,
// each participant's answer and the introducer's decision before delivery.
// Authenticate the redeeming offer against the connected peer as well.
import { createHash, randomBytes } from "node:crypto";

import { isActiveContact, isContactId, type ContactCard, type ContactLevel } from "../../shared/contacts.ts";
import type { ContactKeyStore } from "./keys.ts";
import { ContactError, type ContactStore, type NewContact } from "./store.ts";

type Offer = Readonly<{ id: string; card: Readonly<ContactCard> }>;
type Link = Readonly<{ id: string; secret: string; reach: string }>;

type Redemption = Readonly<{ issuer: Offer; recipient: string }>;
type Proposal = Readonly<{ token: string; by: string; first: Offer; second: Offer }>;
type Acceptance = Readonly<{ token: string; by: string; id: string; other: string }>;
type Decision = Readonly<{ token: string; by: string; accepted: readonly [string, string] }>;

function requireExchange(ok: boolean): asserts ok {
  if (!ok) throw new ContactError("invalid_contact", "This contact exchange is not valid.");
}

function comparison(first: string, second: string): string {
  requireExchange(isContactId(second) && first !== second);
  const digest = createHash("sha256")
    .update("contact-comparison-v1\0")
    .update([first, second].sort().join("."))
    .digest("hex");
  return digest.slice(0, 48).match(/.{4}/g)!.join(" ");
}

export class ContactExchange {
  readonly offer: Offer;
  private readonly owner: string;
  private readonly store: ContactStore;
  private readonly keys: ContactKeyStore;
  private readonly now: () => number;

  constructor(owner: string, card: ContactCard, store: ContactStore, keys: ContactKeyStore, now = Date.now) {
    this.owner = owner;
    this.store = store;
    this.keys = keys;
    this.now = now;
    this.offer = Object.freeze({ id: keys.identity(owner).person, card: Object.freeze({ ...card }) });
  }

  private checkIdentity(): void {
    requireExchange(this.keys.holdsIdentity(this.owner, this.offer.id));
  }

  compare(peer: Offer, level: ContactLevel) {
    const { id, card } = peer;
    const value = comparison(this.offer.id, id);
    const input = { id, card: { ...card }, level, origin: { via: "in_person" } } as const;
    let pending = true;
    return {
      value,
      confirm: (matches: true) => {
        requireExchange(pending && matches === true);
        pending = false;
        this.checkIdentity();
        const known = this.store.get(this.owner, id);
        if (!known) return this.store.add(this.owner, input);
        requireExchange(isActiveContact(known));
        return this.store.markVerified(this.owner, id);
      },
    };
  }

  invite(level: ContactLevel, reach: string, expiresAt: number) {
    this.checkIdentity();
    requireExchange(typeof reach === "string" && !!reach.trim() && Number.isSafeInteger(expiresAt) && expiresAt > this.now());
    const link: Link = Object.freeze({ id: this.offer.id, secret: randomBytes(32).toString("base64url"), reach });
    let used = false;
    return {
      link,
      redeem: (presented: Link, peer: Offer) => {
        requireExchange(!used && this.now() < expiresAt && presented.id === link.id &&
          presented.reach === reach && presented.secret === link.secret);
        this.checkIdentity();
        requireExchange(peer.id !== link.id);
        this.store.add(this.owner, { id: peer.id, card: peer.card, level, origin: { via: "link" } });
        used = true;
        return { issuer: this.offer, recipient: peer.id };
      },
    };
  }

  /** Check locally before presenting the link. Finish only on a successful reply. */
  requestLink(link: Link, issuer: Offer, level: ContactLevel) {
    const id = link.id;
    requireExchange(id === issuer.id && id !== this.offer.id);
    this.checkIdentity();
    const origin = { via: "link" } as const;
    this.store.checkAdd(this.owner, { id, card: issuer.card, level, origin });
    return {
      offer: this.offer,
      finish: ({ issuer, recipient }: Redemption) => {
        requireExchange(issuer.id === id && recipient === this.offer.id);
        this.checkIdentity();
        return this.store.add(this.owner, { id, card: issuer.card, level, origin });
      },
    };
  }

  introduce(first: Offer, second: Offer) {
    const by = this.offer.id;
    const token = randomBytes(32).toString("base64url");
    const ids = [first.id, second.id] as const;
    requireExchange(ids[0] !== ids[1]);
    const check = () => {
      this.checkIdentity();
      for (const id of ids) this.requireContact(id);
    };
    check();
    const accepted = new Set<string>();
    return {
      proposal: { token, by, first, second },
      accept: (answer: Acceptance): Decision | undefined => {
        const { id, other } = answer;
        requireExchange(answer.token === token && answer.by === by && !accepted.has(id) &&
          ((id === ids[0] && other === ids[1]) || (id === ids[1] && other === ids[0])));
        check();
        accepted.add(id);
        if (accepted.size === 2) return { token, by, accepted: ids };
      },
    };
  }

  acceptIntroduction({ token, by, first, second }: Proposal, level: ContactLevel) {
    const id = this.offer.id;
    requireExchange(first.id !== second.id && (id === first.id || id === second.id));
    const peer = id === first.id ? second : first;
    const other = peer.id;
    requireExchange(by !== id && by !== other);
    const input: NewContact = { id: other, card: { ...peer.card }, level, origin: { via: "introduction", by } };
    const check = () => {
      this.checkIdentity();
      this.requireContact(by);
      this.store.checkAdd(this.owner, input);
    };
    check();
    return {
      answer: { token, by, id, other },
      // Check readiness at both endpoints before dispatching the final writes.
      ready: check,
      finish: (decision: Decision) => {
        const [one, two] = decision.accepted;
        requireExchange(decision.token === token && decision.by === by &&
          ((one === id && two === other) || (two === id && one === other)));
        check();
        return this.store.add(this.owner, input);
      },
    };
  }

  private requireContact(id: string): void {
    const contact = this.store.get(this.owner, id);
    requireExchange(!!contact && isActiveContact(contact));
  }
}
