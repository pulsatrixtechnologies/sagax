// Whether the person a piece of work speaks for has no account any more:
// erased, or their deletion started and is not complete (the next start
// finishes it). Read where a start takes up what the last stop cut, so none
// of it goes on, or is written, in the name of someone who is gone.
import { PendingErasures } from "./account-erasure-pending.ts";

interface PersonGoneHost {
  DATA_DIR: string;
  principals?: { byId(id: string): { erasedAt?: number } | null };
}

export function personGone(host: PersonGoneHost, personId: string | undefined): boolean {
  const person = personId?.trim().toLowerCase();
  if (!person || !host.principals) return false;
  return host.principals.byId(person)?.erasedAt !== undefined || new PendingErasures(host.DATA_DIR).people().includes(person);
}
