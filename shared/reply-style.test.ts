import { describe, expect, it } from "vitest";
import { cleanReplyStyle } from "./reply-style.ts";

// QA c1 D6 (#2580): what a bot report must never show.
describe("cleanReplyStyle", () => {
  it("drops a signature emoji at the end of a report", () => {
    expect(cleanReplyStyle("Rapport du jour\n\n- 3 billets fermés\n- 1 en attente\n\nBonne fin de journée ❤️")).toBe("Rapport du jour\n\n- 3 billets fermés\n- 1 en attente\n\nBonne fin de journée");
    expect(cleanReplyStyle("Tout est à jour.\n🖤")).toBe("Tout est à jour.");
  });

  it("drops heart emoji inside a multi-line report", () => {
    expect(cleanReplyStyle("Résumé 🖤\n- billet #12 fermé")).toBe("Résumé\n- billet #12 fermé");
  });

  it("keeps a reply that is only an emoji, and a one-liner's non-heart emoji", () => {
    expect(cleanReplyStyle("👍")).toBe("👍");
    expect(cleanReplyStyle("Le build passe ✅ partout")).toBe("Le build passe ✅ partout");
  });

  it("names a raw ConnectWise ticket link by its number", () => {
    const url = "https://na.myconnectwise.net/v4_6_release/services/system_io/Service/fv_sr100_request.rails?service_recid=297048&companyName=acme";
    expect(cleanReplyStyle(`Source : ${url}`)).toBe("Source : billet #297048");
    expect(cleanReplyStyle(`Billet #297048 (${url})`)).toBe("Billet #297048");
    expect(cleanReplyStyle(`Voir [le billet](${url}).`)).toBe(`Voir [le billet](${url}).`);
  });

  it("never shows a UUID or a hex id prefix", () => {
    expect(cleanReplyStyle("Carte c16f208c en attente de ta réponse.")).toBe("Carte en attente de ta réponse.");
    expect(cleanReplyStyle("Fil 1eff15cf-5d16-4e6f-942b-d4d6c4e03bc9 terminé.")).toBe("Fil terminé.");
    expect(cleanReplyStyle("Agent (a8c8b33e-e843-447e-b7e9-a17037c30c36) prêt.")).toBe("Agent prêt.");
  });

  it("keeps a chart and a nested item inside their list (#11817)", () => {
    const chart = '```chart\n  {"type":"bar","labels":["A"],"series":[{"name":"One","values":[1]}]}\n  ```';
    for (const text of [`- First\n\n  ${chart}\n\n- Second`, `1. First\n\n   ${chart}\n\n2. Second`, "- One\n  - Inside\n    - Deeper\n- Two"]) expect(cleanReplyStyle(text)).toBe(text);
    expect(cleanReplyStyle("- One\n  - Inside  twice")).toBe("- One\n  - Inside twice");
    // an item's own paragraph and its indented code stay too
    const item = "- One\n\n  A paragraph of the item.\n\n      code in the item\n- Two";
    expect(cleanReplyStyle(item)).toBe(item);
    // a removal's gap after the indent is closed
    expect(cleanReplyStyle("- First\n  ❤️ thanks a lot\n- Second")).toBe("- First\n  thanks a lot\n- Second");
  });

  it("never makes a code block out of spaces outside a list (#11817)", () => {
    // outside a list, the spaces that open a line become one, as they always did:
    // four of them, written by the engine or left by a removal, would be a code block
    for (const [text, cleaned] of [
      ["❤️ ❤️ ❤️ ❤️ Thank you for the report.\nSecond line.", " Thank you for the report.\nSecond line."],
      ["Here:\n    - One\n    - Two", "Here:\n - One\n - Two"],
      ["Intro.\n\n    | A | B |\n    | --- | --- |\n    | 1 | 2 |", "Intro.\n\n | A | B |\n | --- | --- |\n | 1 | 2 |"],
      ["Intro.\n\n    > a quote\n\n    # A heading\n\n    A sentence.", "Intro.\n\n > a quote\n\n # A heading\n\n A sentence."],
      ["Carte c16f208c    done\nNext line", "Carte done\nNext line"],
      ["- One\n- Two\n\nAfter the list.\n    indented after the list", "- One\n- Two\n\nAfter the list.\n indented after the list"],
    ] as const) expect(cleanReplyStyle(text), text).toBe(cleaned);
  });

  it("leaves code, inline code and ordinary words alone", () => {
    const code = "```\nid = 1eff15cf-5d16-4e6f-942b-d4d6c4e03bc9 ❤️\n```";
    expect(cleanReplyStyle(`Voici :\n${code}`)).toBe(`Voici :\n${code}`);
    expect(cleanReplyStyle("L'id est `c16f208c`.")).toBe("L'id est `c16f208c`.");
    expect(cleanReplyStyle("Carte deadbeef? non, carte cafe et facture 2026")).toBe("Carte deadbeef? non, carte cafe et facture 2026");
  });
  it("rewrites a key/sentence table as a bulleted list (#2949)", () => {
    const table = "Où on en est :\n\n| Piece | State |\n|---|---|\n| Rules | Live. Messages to you stay clear and short. |\n| Fleet memory | Still the earlier card, waiting for your pick. |";
    expect(cleanReplyStyle(table)).toBe("Où on en est :\n\n- **Rules**: Live. Messages to you stay clear and short.\n- **Fleet memory**: Still the earlier card, waiting for your pick.");
    const data = "| Billet | Date | Heures |\n|---|---|---|\n| #297048 | 2026-11-02 | 1,5 |";
    expect(cleanReplyStyle(data)).toBe(data);
  });
});
