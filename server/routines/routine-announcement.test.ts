import { describe, expect, it } from "vitest";
import { routineEndsOnAnnouncement, routineItemGone } from "./routine-announcement.ts";

describe("Routine announcements", () => {
  it("tells an announcement from a report", () => {
    expect(routineEndsOnAnnouncement("Je vais vérifier les factures en retard.")).toBe(true);
    expect(routineEndsOnAnnouncement("Let me check the backups first.")).toBe(true);
    expect(routineEndsOnAnnouncement("Okay, I'll start with the agreements.")).toBe(true);
    expect(routineEndsOnAnnouncement("I'll note it: done, 3 invoices sent.")).toBe(false);
    expect(routineEndsOnAnnouncement("Checked 12 invoices; 2 lack a PO.")).toBe(false);
    expect(routineEndsOnAnnouncement("Je vais te laisser savoir : aucune facture en retard.")).toBe(false);
    expect(routineEndsOnAnnouncement(`I'll summarize. ${"x".repeat(400)}`)).toBe(false);
    expect(routineEndsOnAnnouncement(undefined)).toBe(false);
    // #3990: leaving an item is a decision, the run's outcome
    expect(routineEndsOnAnnouncement("I'll leave it: nothing urgent, and it is no longer in the inbox.")).toBe(false);
    expect(routineEndsOnAnnouncement("I'll let it be for now.")).toBe(false);
    expect(routineEndsOnAnnouncement("Je vais le laisser : rien d'urgent.")).toBe(false);
    expect(routineEndsOnAnnouncement("Je vais laisser ça là. Il n'est plus dans la boîte.")).toBe(false);
    // a leave or let followed by work still announces it
    for (const said of [
      "I'll let them know.",
      "I'll let them know about the overdue invoices.",
      "Je vais laisser un commentaire sur le billet.",
      "Je vais les laisser savoir.",
      "I'll let it run and check back later.",
      "Je vais le laisser rouler puis je reviens.",
      "Ok, I'll let that finish then send the report.",
    ]) expect(routineEndsOnAnnouncement(said), said).toBe(true);
  });

  it("#3990: a run that decides there is nothing to do, or asks the person to say, announces nothing", () => {
    for (const said of [
      "I'll skip it: nothing urgent, and it is no longer in the inbox.",
      "I'll ignore this one: it needs no answer from me.",
      "I'll pass on this one.",
      "I'll keep watching.",
      "I'll check again at the next run.",
      "I'll wait for the next message.",
      "Let me know if you need anything else.",
      "Ok, let me know if the client calls back.",
      "Laisse-moi savoir si tu veux que je relance le client.",
      "Je vais m'abstenir : rien d'urgent.",
      "Je vais ignorer ce message.",
      "Je vais ne rien faire de plus.",
      "Je vais continuer à surveiller.",
      "Je vais revérifier à la prochaine passe.",
      "Je vais attendre la suite.",
    ]) expect(routineEndsOnAnnouncement(said), said).toBe(false);
    // a skip or a wait followed by work still announces it
    for (const said of [
      "I'll skip the duplicates and send the rest.",
      "I'll wait for the backup to finish, then report.",
      "Let me check the backups first.",
      "Je vais attendre la fin de la copie puis envoyer le rapport.",
      "Je vais ignorer les doublons et traiter le reste.",
    ]) expect(routineEndsOnAnnouncement(said), said).toBe(true);
  });

  it("recognizes an item that disappeared", () => {
    expect(routineItemGone("ErrorItemNotFound: The specified object was not found in the store.")).toBe(true);
    expect(routineItemGone("403 Forbidden")).toBe(false);
  });
});
