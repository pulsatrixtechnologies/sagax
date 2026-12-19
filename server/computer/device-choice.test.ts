import { describe, expect, it } from "vitest";

import {
  chooseComputer,
  computerListLine,
  namedComputerIn,
  namesOfPersonComputers,
  normalizeDeviceName,
  offlineComputerText,
  pinnedDesktopId,
  shellFileDesktopId,
  turnComputersOf,
  type TurnComputer,
} from "./device-choice.ts";

// Neutral fixtures (Ada, Lin, Nimbus): the repository is public.
const mac: TurnComputer = { key: "mac-mini-dada", name: "Mac mini d'Ada", platform: "macos", online: true, access: "always" };
const pc: TurnComputer = { key: "pc-de-nimbus", name: "PC de Nimbus", platform: "windows", online: true, access: "always" };
const asleep: TurnComputer = { key: "portable-dada", name: "Portable d'Ada", platform: "macos", online: false, access: "always" };
const ask: TurnComputer = { key: "studio-du-bureau", name: "Studio du bureau", platform: "linux", online: true, access: "ask" };
const locked: TurnComputer = { key: "serveur-dada", name: "Serveur d'Ada", platform: "linux", online: true, access: "never" };
const several = [mac, pc, asleep, ask, locked];

// The case the reviewer put: two computers, one asleep, whose names are made
// of ordinary English words ("Work laptop", "Home PC").
const work: TurnComputer = { key: "work-laptop", name: "Work laptop", platform: "windows", online: false, access: "always" };
const home: TurnComputer = { key: "home-pc", name: "Home PC", platform: "windows", online: true, access: "always" };
const office: TurnComputer = { key: "office-pc", name: "Office PC", platform: "windows", online: true, access: "always" };
const pro: TurnComputer = { key: "pro-station", name: "Pro station", platform: "linux", online: true, access: "always" };
const ordinaryWords = [work, home, office, pro];

describe("a shell or file tool names one computer", () => {
  const ids = new Map([[mac.key, "desk-mac"], [pc.key, "desk-pc"], [asleep.key, "device-not-connected"]]);
  const lookup = (key: string) => ids.get(key);
  it("returns that computer's desktop, including one that is offline", () => {
    expect(shellFileDesktopId(several, lookup, "Mac mini d'Ada")).toBe("desk-mac");
    expect(shellFileDesktopId(several, lookup, "Nimbus")).toBe("desk-pc");
    expect(shellFileDesktopId(several, lookup, "portable d'ada")).toBe("device-not-connected");
  });
  it("refuses an unknown name, a closed computer, and a desktop the rows no longer have", () => {
    expect(() => shellFileDesktopId(several, lookup, "Orbit")).toThrow(/No computer of theirs/);
    expect(() => shellFileDesktopId(several, lookup, "Serveur d'Ada")).toThrow(/Never allow/);
    expect(() => shellFileDesktopId(several, () => undefined, "Mac mini d'Ada")).toThrow(/Mac mini d'Ada/);
  });
});

describe("normalizing a computer name", () => {
  it("drops accents, case, punctuation and the words that name no machine", () => {
    expect(normalizeDeviceName("Écrans  de  Lin!")).toBe("ecrans lin");
    expect(normalizeDeviceName("Mon Mac")).toBe("mac");
    expect(normalizeDeviceName("my computer")).toBe("");
    expect(normalizeDeviceName("le poste de travail")).toBe("travail");
    expect(normalizeDeviceName("mon portable")).toBe("portable");
  });
});

describe("the names a host computer call compares with the person's computers", () => {
  const mac = { key: "mac-mini-dada", name: "Mac mini d'Ada", platform: "macos", online: true, kind: "computer", access: null };
  const phone = { key: "phone-dada", name: "Phone", platform: "ios", online: true, kind: "phone", access: null };
  const remembered = [{ name: "Remembered" }];
  it("uses the live computers when the turn names a person", () => {
    expect(namesOfPersonComputers({ decision: { principal: "ada" }, computers: remembered }, () => [mac, phone])).toEqual(["Mac mini d'Ada"]);
  });
  it("uses the computers the workplace remembered when the turn has no person", () => {
    expect(namesOfPersonComputers({ decision: { principal: null }, computers: remembered }, () => {
      throw new Error("devices are not read without a person");
    })).toEqual(["Remembered"]);
  });
  it("uses the remembered computers when the live rows have no computer", () => {
    expect(namesOfPersonComputers({ decision: { principal: "ada" }, computers: remembered }, () => [phone])).toEqual(["Remembered"]);
  });
});

describe("the person's own computers, from their device rows", () => {
  it("keeps their computers and drops their phone, with the access their rows carry", () => {
    expect(turnComputersOf([
      { key: "mac-mini-dada", name: "Mac mini d'Ada", platform: "macos", online: true, kind: "computer", access: null },
      { key: "iphone-dada", name: "iPhone d'Ada", platform: "ios", online: true, kind: "phone", access: null },
      { key: "pc-de-nimbus", name: "PC de Nimbus", platform: "windows", online: false, kind: "computer", access: "ask" },
    ])).toEqual([
      { key: "mac-mini-dada", name: "Mac mini d'Ada", platform: "macos", online: true, access: "always" },
      { key: "pc-de-nimbus", name: "PC de Nimbus", platform: "windows", online: false, access: "ask" },
    ]);
  });
});

describe("choosing the computer a name refers to", () => {
  it("takes the person's own words for one of their computers", () => {
    expect(chooseComputer(several, "mon Mac").ok).toBe(true);
    expect((chooseComputer(several, "mon Mac") as { computer: TurnComputer }).computer.key).toBe(mac.key);
    expect((chooseComputer(several, "the PC of Nimbus") as { computer: TurnComputer }).computer.key).toBe(pc.key);
  });

  it("takes the exact computer name and the device key alike", () => {
    expect((chooseComputer(several, "STUDIO DU BUREAU") as { computer: TurnComputer }).computer.key).toBe(ask.key);
    expect((chooseComputer(several, "pc-de-nimbus") as { computer: TurnComputer }).computer.key).toBe(pc.key);
  });

  it("takes a device key as that one computer, even when its name sits inside another's", () => {
    const nimbus: TurnComputer = { key: "nimbus", name: "Nimbus", platform: "windows", online: true, access: "always" };
    expect((chooseComputer([nimbus, pc], "nimbus") as { computer: TurnComputer }).computer.key).toBe(nimbus.key);
    expect((chooseComputer([nimbus, pc], "pc-de-nimbus") as { computer: TurnComputer }).computer.key).toBe(pc.key);
  });

  it("lets a computer that sleeps be named, so the turn says it is offline", () => {
    const choice = chooseComputer(several, "mon portable");
    expect(choice.ok).toBe(true);
    expect((choice as { computer: TurnComputer }).computer.online).toBe(false);
  });

  it("refuses a computer set to Never allow and names the ones it may use", () => {
    const choice = chooseComputer(several, "le serveur");
    expect(choice.ok).toBe(false);
    const error = (choice as { error: string }).error;
    expect(error).toContain("Never allow");
    expect(error).toContain(mac.name);
  });

  it("refuses a name that could be two of their computers, and lists them", () => {
    const two: TurnComputer[] = [mac, { ...asleep, name: "Mac du studio", online: true }];
    const choice = chooseComputer(two, "mon Mac");
    expect(choice.ok).toBe(false);
    expect((choice as { error: string }).error).toContain("more than one");
    expect((choice as { names: string }).names).toContain("Mac mini d'Ada");
  });

  it("refuses a name that is not one of theirs, with their real names", () => {
    const choice = chooseComputer([mac, pc], "la tour de la salle");
    expect(choice.ok).toBe(false);
    expect((choice as { error: string }).error).toContain("No computer of theirs");
    expect((choice as { names: string }).names).toContain("PC de Nimbus");
  });

  it("asks which one when nothing was said, instead of guessing", () => {
    const choice = chooseComputer(several, "  ");
    expect(choice.ok).toBe(false);
    expect((choice as { error: string }).error).toContain("Which computer did you mean");
  });

  it("takes the kind of computer for a Mac whose name does not say Mac, and only when no name answers", () => {
    // 2026-12-06: macOS names a computer after its network, "ADA-MBP.localdomain".
    const named: TurnComputer = { key: "ada-mbp.localdomain", name: "ADA-MBP.localdomain", platform: "darwin", online: true, access: "always" };
    expect((chooseComputer([named, pc], "mon Mac") as { computer: TurnComputer }).computer.key).toBe(named.key);
    expect((chooseComputer([named, pc], "the MacBook Pro") as { computer: TurnComputer }).computer.key).toBe(named.key);
    expect((chooseComputer([named, pc], "Windows") as { computer: TurnComputer }).computer.key).toBe(pc.key);
    // a Mac whose name says Mac still wins over another Mac of theirs
    expect((chooseComputer([mac, named], "mon Mac") as { computer: TurnComputer }).computer.key).toBe(mac.key);
    // two Macs and no name to tell them apart: ask, never guess
    const other: TurnComputer = { ...named, key: "lin-mbp.lan", name: "LIN-MBP.lan" };
    expect(chooseComputer([named, other], "mon Mac").ok).toBe(false);
    // a Mac set to Never allow stays closed, by name
    const closed = chooseComputer([{ ...named, access: "never" }, pc], "mon Mac");
    expect(closed.ok).toBe(false);
    expect((closed as { error: string }).error).toContain("Never allow");
  });

  it("will not match on two letters alone", () => {
    const choice = chooseComputer([mac, { ...pc, name: "Poste de Lin" }], "po");
    expect(choice.ok).toBe(false);
  });
});

describe("the computer named in the person's own words", () => {
  it("reads their message and picks their machine, with no magic phrase", () => {
    expect(namedComputerIn("Ouvre mes notes sur mon Mac, tu?", several)?.key).toBe(mac.key);
    expect(namedComputerIn("Lance le build sur PC de Nimbus", several)?.key).toBe(pc.key);
    expect(namedComputerIn("mets à jour le Studio du bureau", several)?.key).toBe(ask.key);
  });

  it("names the machine when their words say the whole of its name", () => {
    expect(namedComputerIn("run the build on Work Laptop", ordinaryWords)?.key).toBe(work.key);
    expect(namedComputerIn("ouvre mes notes sur Mac mini d'Ada", several)?.key).toBe(mac.key);
  });

  it("names nothing when one ordinary word of a name is all their message says", () => {
    // The sleeping computer must not pin the turn: none of these is about a
    // computer, and pinning one of them would refuse the connected one.
    expect(namedComputerIn("can you work on my report", ordinaryWords)).toBeNull();
    expect(namedComputerIn("give me a mini recap", several)).toBeNull();
    expect(namedComputerIn("compare the pro plan prices", ordinaryWords)).toBeNull();
    expect(namedComputerIn("what are the office hours", ordinaryWords)).toBeNull();
    expect(namedComputerIn("can you work on my report", [work, home])).toBeNull();
  });

  it("names nothing on a word that only says whose it is, or machine", () => {
    const desk: TurnComputer = { key: "poste-de-travail", name: "Mon poste de travail", platform: "windows", online: true, access: "always" };
    expect(namedComputerIn("donne moi ça sur mon autre machine", [desk, work])).toBeNull();
    expect(namedComputerIn("ouvre ça sur mon poste de travail", [desk, work])?.key).toBe(desk.key);
  });

  it("names the machine when their words point at it", () => {
    expect(namedComputerIn("open that on my work laptop", ordinaryWords)?.key).toBe(work.key);
    expect(namedComputerIn("install it on the Home PC", ordinaryWords)?.key).toBe(home.key);
    expect(namedComputerIn("éteins le portable", several)?.key).toBe(asleep.key);
  });

  it("names nothing when two of their computers could answer", () => {
    const two: TurnComputer[] = [mac, { ...asleep, name: "Mac du bureau", online: true }];
    expect(namedComputerIn("copie ça sur mon Mac", two)).toBeNull();
    expect(namedComputerIn("ouvre ça sur le pc", ordinaryWords)).toBeNull();
  });

  it("names their Mac by its kind when its name does not say Mac", () => {
    const named: TurnComputer = { key: "ada-mbp.localdomain", name: "ADA-MBP.localdomain", platform: "darwin", online: true, access: "always" };
    expect(namedComputerIn("Sur mon Mac, lance uname", [named, pc])?.key).toBe(named.key);
    expect(namedComputerIn("open it on my MacBook", [named, home])?.key).toBe(named.key);
    // a name said wins over the kind; the kind alone never pins a computer
    expect(namedComputerIn("ouvre ça sur mon Mac", [mac, named])?.key).toBe(mac.key);
    expect(namedComputerIn("is a Mac better than a PC", [named, pc])).toBeNull();
    expect(namedComputerIn("sur mon Mac", [{ ...named, access: "never" }, pc])).toBeNull();
  });

  it("names nothing when their words name none of them", () => {
    expect(namedComputerIn("quel temps fait il", several)).toBeNull();
    expect(namedComputerIn("", several)).toBeNull();
  });

  it("never names a computer set to Never allow", () => {
    expect(namedComputerIn("redemarre le Serveur d'Ada", several)).toBeNull();
  });
});

describe("the sentence that says one of their computers is not connected", () => {
  it("says it in the language of the person, and lists their computers", () => {
    expect(offlineComputerText(asleep, several, "en")).toContain("Portable d'Ada is not connected right now");
    const french = offlineComputerText(asleep, several, "fr");
    expect(french).toContain("Portable d'Ada n'est pas connecté");
    expect(french).toContain("Mac mini d'Ada");
    expect(french).not.toContain("is not connected");
  });
});

describe("a pinned computer the rows do not contain", () => {
  it("answers not connected instead of another computer, and leaves an unpinned turn alone", () => {
    expect(pinnedDesktopId(undefined, "ghost", "device-not-connected")).toBe("device-not-connected");
    expect(pinnedDesktopId("desk-1", "laptop", "device-not-connected")).toBe("desk-1");
    expect(pinnedDesktopId(undefined, undefined, "device-not-connected")).toBeUndefined();
    expect(pinnedDesktopId(undefined, "", "device-not-connected")).toBeUndefined();
  });
});

describe("the line that shows their computers", () => {
  it("says which machine is which, and which one is not connected", () => {
    const line = computerListLine([mac, asleep, ask, locked]);
    expect(line).toContain("Mac mini d'Ada (macos, always allow)");
    expect(line).toContain("Portable d'Ada (macos, not connected, always allow)");
    expect(line).toContain("ask every time");
    expect(line).toContain("never allow");
  });
});
