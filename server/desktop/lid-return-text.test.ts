// The rows a conversation gets when files come back after a sleep (#8850):
// their words in both languages, and the server side that writes them.
import { expect, it } from "vitest";

import { createLidReturnHost } from "./lid-return-host.ts";
import { lidReturnAskSummary, lidReturnLines } from "./lid-return-text.ts";
import type { LidReturnReport } from "./lid-return.ts";

const report = (over: Partial<LidReturnReport>): LidReturnReport => ({ computer: "Maple", returned: [], keptBoth: [], refused: [], ...over });

it("says what came back, what was kept beside, what was refused and what waits", () => {
  const lines = lidReturnLines(report({
    returned: ["/work/a.txt", "/work/b.txt"],
    keptBoth: [{ existing: "/work/report.md", returned: "/work/report-2.md" }],
    refused: [{ path: "/work/big.txt", reason: "Files are limited to 1 MiB per write" }],
    denied: 2,
  }), "en");
  expect(lines).toEqual([
    { ok: true, text: "Back on Maple after its sleep: /work/a.txt, /work/b.txt." },
    { ok: true, text: "Back on Maple, replacing nothing: /work/report.md was already there and is untouched, the returned file is /work/report-2.md." },
    { ok: false, text: "Not returned to Maple, kept on the server: /work/big.txt (Files are limited to 1 MiB per write)." },
    { ok: false, text: "2 files from this conversation wait on the server: you did not allow the use of Maple. You can decide again the next time it wakes up or reconnects after going offline." },
  ]);
});

it("says it in French to a person who reads French, with no long dash", () => {
  const lines = lidReturnLines(report({
    returned: ["/work/a.txt"],
    keptBoth: [{ existing: "/work/report.md", returned: "/work/report-2.md" }],
    refused: [{ path: "/work/big.txt", reason: "Files are limited to 1 MiB per write" }],
    denied: 1,
  }), "fr-CA");
  expect(lines.map((line) => line.text)).toEqual([
    "De retour sur Maple après sa mise en veille : /work/a.txt.",
    "De retour sur Maple, sans rien remplacer : /work/report.md existait déjà et reste intact, le fichier revenu est /work/report-2.md.",
    "Pas revenu sur Maple, gardé sur le serveur : /work/big.txt (Files are limited to 1 MiB per write).",
    "1 fichier de cette conversation attend sur le serveur : tu n'as pas permis l'utilisation de Maple. Tu pourras choisir de nouveau au prochain réveil ou après une déconnexion prolongée.",
  ]);
  for (const language of ["fr", "en"]) {
    for (const line of lidReturnLines(report({ returned: ["a"], keptBoth: [{ existing: "a", returned: "b" }], refused: [{ path: "a", reason: "b" }], denied: 3 }), language)) {
      expect(line.text).not.toMatch(/[–—]/);
    }
  }
});

it("names ten files and counts the rest, and keeps control characters out of a row", () => {
  const many = Array.from({ length: 13 }, (_, index) => `/work/${index}.txt`);
  const [line] = lidReturnLines(report({ returned: many }), "en");
  expect(line!.text).toBe(`Back on Maple after its sleep: ${many.slice(0, 10).join(", ")}, and 3 more.`);
  expect(lidReturnLines(report({ returned: ["/work/a\nb.txt"], computer: "Ma\u0007ple" }), "en")[0]!.text).toBe("Back on Ma ple after its sleep: /work/a b.txt.");
  expect(lidReturnLines(report({}), "en")).toEqual([]);
});

it("says which rule keeps a file on the server, whose it is, and whether the person answered its card", () => {
  const ruled: NonNullable<LidReturnReport["ruled"]> = [
    { path: "/work/a.txt", id: "r1", rule: "never write in /work", own: true },
    { path: "/work/b.txt", id: "orule_1", rule: "writing files in /work", org: true },
    { path: "/work/c-2.txt", id: "r2", rule: "ask before\nany write", asked: true },
    { path: "/work/d.txt", id: "orule_2", rule: "x".repeat(300), org: true, asked: true },
  ];
  expect(lidReturnLines(report({ refused: [{ path: "/work/big.txt", reason: "no space left" }], ruled }), "en")).toEqual([{
    ok: false,
    text: `Not returned to Maple, kept on the server: /work/big.txt (no space left); /work/a.txt (your rule "never write in /work" refuses it); /work/b.txt (your organization's rule "writing files in /work" refuses it); /work/c-2.txt (you answered no to the card of your rule "ask before any write"); /work/d.txt (you answered no to the card of your organization's rule "${"x".repeat(120)}").`,
  }]);
  expect(lidReturnLines(report({ ruled }), "fr").map((line) => line.text)).toEqual([
    `Pas revenu sur Maple, gardé sur le serveur : /work/a.txt (ta règle « never write in /work » le refuse); /work/b.txt (la règle de ton organisation « writing files in /work » le refuse); /work/c-2.txt (tu as répondu non à la carte de ta règle « ask before any write »); /work/d.txt (tu as répondu non à la carte de la règle de ton organisation « ${"x".repeat(120)} »).`,
  ]);
  for (const language of ["fr", "en"]) expect(lidReturnLines(report({ ruled }), language)[0]!.text).not.toMatch(/[–—]/);
});

it("words the Ask first card: the write, the computer and the rule that asks", () => {
  expect(lidReturnAskSummary({ path: "/work/a.txt", computer: "Maple", rule: "writing files in /work" }, "en"))
    .toBe('Write /work/a.txt on Maple, a file that returns after its sleep. Your rule "writing files in /work" asks first.');
  expect(lidReturnAskSummary({ path: "/work/a.txt", computer: "Maple", rule: "writing files in /work", org: true }, "en"))
    .toBe('Write /work/a.txt on Maple, a file that returns after its sleep. Your organization\'s rule "writing files in /work" asks first.');
  expect(lidReturnAskSummary({ path: "/work/a.txt", computer: "Maple", rule: "écrire dans /work" }, "fr-CA"))
    .toBe("Écrire /work/a.txt sur Maple, un fichier qui revient après sa mise en veille. Ta règle « écrire dans /work » demande d'abord.");
  expect(lidReturnAskSummary({ path: "/work/a.txt", computer: "Maple", rule: "écrire dans /work", org: true }, "fr"))
    .toBe("Écrire /work/a.txt sur Maple, un fichier qui revient après sa mise en veille. La règle de ton organisation « écrire dans /work » demande d'abord.");
  // A long path or rule never pushes the computer's name or the rule out of the card.
  const long = lidReturnAskSummary({ path: `/work/${"p".repeat(600)}`, computer: "Ma\u0007ple", rule: "r".repeat(400) }, "en");
  expect(long.length).toBeLessThan(500);
  expect(long).toContain("on Ma ple, a file");
  expect(long).toContain(`"${"r".repeat(120)}" asks first.`);
});

function server(options: { language?: string; readable?: boolean; room?: boolean; task?: boolean; bot?: boolean } = {}) {
  const rows: Array<{ threadId: string; message: unknown }> = [];
  const host = createLidReturnHost(() => ({
    store: {
      bot: (id: string) => (options.bot === false ? undefined : { id, name: "Scribe" }),
      taskByThread: () => (options.task === false ? undefined : { threadId: "t" }),
      groupByThread: () => (options.room ? { id: "room" } : undefined),
      appendMessage: (threadId: string, message: unknown) => { rows.push({ threadId, message }); },
    },
    languageOfPerson: () => options.language ?? "en",
    botThreadReadable: () => options.readable !== false,
    groupVisible: () => options.readable !== false,
  }));
  return { rows, host };
}

it("writes the rows as activity rows of the bot, in that conversation and in the person's language", () => {
  const input = { person: "ada", botId: "bot-1", threadId: "thread-9", report: report({ returned: ["/work/a.txt"], refused: [{ path: "/work/b.txt", reason: "no" }] }) };
  const english = server();
  english.host.announce(input);
  expect(english.rows).toEqual([
    { threadId: "thread-9", message: { role: "bot", kind: "activity", tool: { name: "Back on Maple after its sleep: /work/a.txt.", ok: true } } },
    { threadId: "thread-9", message: { role: "bot", kind: "activity", tool: { name: "Not returned to Maple, kept on the server: /work/b.txt (no).", ok: false } } },
  ]);
  const french = server({ language: "fr" });
  french.host.announce(input);
  expect((french.rows[0]!.message as { tool: { name: string } }).tool.name).toBe("De retour sur Maple après sa mise en veille : /work/a.txt.");
});

it("says nothing in a conversation that is gone or no longer this person's", () => {
  const input = { person: "ada", botId: "bot-1", threadId: "thread-9", report: report({ returned: ["/work/a.txt"] }) };
  for (const options of [{ bot: false }, { task: false }, { readable: false }, { room: true, readable: false }]) {
    const gone = server(options);
    expect(gone.host.threadOpen(input)).toBe(false);
    gone.host.announce(input);
    expect(gone.rows).toEqual([]);
  }
  // A room's conversation is no bot task: it is open while the person sees the room.
  const room = server({ room: true, task: false });
  expect(room.host.threadOpen(input)).toBe(true);
  room.host.announce(input);
  // The person can recover files privately. Paths never become group activity.
  expect(room.rows).toEqual([]);
  room.host.announce({ ...input, report: report({ refused: [{ path: "/work/private.txt", reason: "ENOSPC" }] }) });
  expect(room.rows).toEqual([]);
});

it.each(["en", "fr"])("states a grouped refusal once and counts omitted files in %s", language => {
  const ruled = Array.from({ length: 20 }, (_, i) => ({ path: `/work/${i}.txt`, id: "r1", rule: "reports", asked: true as const }));
  const text = lidReturnLines(report({ ruled }), language)[0]!.text;
  expect(text.match(/reports/g)).toHaveLength(1);
  expect(text).toContain("/work/9.txt");
  expect(text).toContain(language === "fr" ? "et 10 de plus" : "and 10 more");
});

it("names the bot in room activity and explains why an update is required", () => {
  const { host, rows } = server({ room: true });
  host.announce({ person: "ada", botId: "bot-1", threadId: "t", report: report({ updateRequired: true }) });
  expect(rows[0]?.message).toMatchObject({ from: { botId: "bot-1", name: "Scribe" }, kind: "text", text: expect.stringMatching(/update/i) });
  expect(JSON.stringify(rows)).not.toContain("Maple");
});

it.each(["de", "es", "hi", "ja", "pt-BR", "uk", "zh", "zh-TW"])("uses the app language %s for every activity and card", language => {
  const input = report({ returned: ["a"], keptBoth: [{ existing: "a", returned: "b" }], refused: [{ path: "c", reason: "EIO" }], denied: 1, updateRequired: true });
  const english = lidReturnLines(input, "en");
  lidReturnLines(input, language).forEach(({ text }, i) => {
    expect(text).not.toBe(english[i]?.text);
    expect(text).toContain("Maple");
  });
  const ask = { path: "a", rule: "R", computer: "Maple" };
  expect(lidReturnAskSummary(ask, language)).not.toBe(lidReturnAskSummary(ask, "en"));
});

it("groups translated refusals and counts files instead of reasons", () => {
  const ruled = Array.from({ length: 20 }, (_, i) => ({ path: "/work/" + i, id: "r", rule: "reports" }));
  const text = lidReturnLines(report({ ruled }), "de")[0]!.text;
  expect(text.match(/reports/g)).toHaveLength(1);
  expect(text).toContain("10 weitere");
});

it("keeps personal sleep waits out of the room like file return activity", () => {
  const room = server({ room: true, task: false });
  for (const expired of [false, true]) {
    room.host.waitNotice?.({ person: "ada", botId: "bot-1", threadId: "thread-9", limitMs: 900_000, expired });
  }
  expect(room.rows).toEqual([]);
});
