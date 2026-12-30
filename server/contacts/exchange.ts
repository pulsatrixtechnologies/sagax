// Server-only exchange (#10244). Each endpoint belongs to an authenticated
// owner. Only the offer (also the QR payload) and link are wire data. Keep
// callbacks on the issuing side, discard them on logout or account deletion.
// A transport must authenticate the peer key before acting on its behalf.
import { createHash, randomBytes } from "node:crypto";

import { isActiveContact, isContactId, type ContactCard, type ContactLevel } from "../../shared/contacts.ts";
import type { ContactKeyStore } from "./keys.ts";
import { ContactError, type ContactStore, type NewContact } from "./store.ts";

type Offer = Readonly<{ id: string; card: Readonly<ContactCard> }>;
type Link = Readonly<{ id: string; secret: string; reach: string }>;

function requireExchange(ok: boolean): asserts ok {
  if (!ok) throw new ContactError("invalid_contact", "This contact exchange is not valid.");
}

function comparison(first: string, second: string): string {
  requireExchange(isContactId(second) && first !== second);
  const digest = createHash("sha256")
    .update("contact-comparison-v1\0")
    .update([first, second].sort().join("."))
    .digest("hex");
  return digest.slice(0, 24).match(/.{4}/g)!.join(" ");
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
    const current = this.keys.identity(this.owner);
    requireExchange(!current.removedBy && current.person === this.offer.id);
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
      redeem: (presented: Link, peer: ContactExchange, peerLevel: ContactLevel) => {
        requireExchange(!used && this.now() < expiresAt && presented.id === link.id &&
          presented.reach === reach && presented.secret === link.secret);
        const commit = this.prepare(peer, level, peerLevel, { via: "link" });
        used = true;
        commit();
      },
    };
  }

  introduce(first: ContactExchange, second: ContactExchange) {
    const check = () => {
      this.checkIdentity();
      requireExchange(first.offer.id !== second.offer.id);
      for (const party of [first, second]) {
        requireExchange(this.knows(party) && party.knows(this));
      }
    };
    check();
    const accepted = new Map<ContactExchange, ContactLevel>();
    return (party: ContactExchange, level: ContactLevel) => {
      requireExchange((party === first || party === second) && !accepted.has(party));
      check();
      party.checkIdentity();
      accepted.set(party, level);
      if (accepted.size === 2) {
        first.prepare(second, accepted.get(first)!, accepted.get(second)!, {
          via: "introduction", by: this.offer.id,
        })();
      }
    };
  }

  private knows(peer: ContactExchange): boolean {
    const contact = this.store.get(this.owner, peer.offer.id);
    return !!contact && isActiveContact(contact);
  }

  private prepare(peer: ContactExchange, level: ContactLevel, peerLevel: ContactLevel, origin: NewContact["origin"]) {
    requireExchange(this.offer.id !== peer.offer.id);
    this.checkIdentity();
    peer.checkIdentity();
    const here = { ...peer.offer, level, origin };
    const there = { ...this.offer, level: peerLevel, origin };
    this.store.checkAdd(this.owner, here);
    peer.store.checkAdd(peer.owner, there);
    return () => {
      this.store.add(this.owner, here);
      peer.store.add(peer.owner, there);
    };
  }
}
