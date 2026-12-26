// The rows a conversation gets when files come back after a sleep (#8850):
// their words in both languages, and the server side that writes them.
import { expect, it } from "vitest";

import { createLidReturnHost } from "./lid-return-host.ts";
import { lidReturnLines } from "./lid-return-text.ts";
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
    { ok: false, text: "Not returned to Maple: /work/big.txt (Files are limited to 1 MiB per write)." },
    { ok: false, text: "2 files from this conversation wait on the server: you did not allow the use of Maple. Set this computer to Always allow in My devices, and they come back at its next connection." },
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
    "Pas revenu sur Maple : /work/big.txt (Files are limited to 1 MiB per write).",
    "1 fichier de cette conversation attend sur le serveur : tu n'as pas permis l'utilisation de Maple. Mets cet ordinateur à « Toujours permettre » dans Mes appareils, et il revient à sa prochaine connexion.",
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

function server(options: { language?: string; readable?: boolean; room?: boolean; task?: boolean; bot?: boolean } = {}) {
  const rows: Array<{ threadId: string; message: unknown }> = [];
  const host = createLidReturnHost(() => ({
    store: {
      bot: (id: string) => (options.bot === false ? undefined : { id }),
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
    { threadId: "thread-9", message: { role: "bot", kind: "activity", tool: { name: "Not returned to Maple: /work/b.txt (no).", ok: false } } },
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
  expect(room.rows).toHaveLength(1);
});
