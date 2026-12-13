import { expect, it } from "vitest";
import { rebaseFields, rebasePath } from "./restore-paths.ts";

it("moves a Linux home even when only the case changes, keeping other homes intact", () => {
  const bot = { cwd: "/home/Fern/work", tasks: [{ pinnedCwd: "/home/Fern/.sagax/jobs" }],
    attachments: [{ path: "/home/Fern/notes.txt" }], home: "/home/FERN", cli: "/home/Fernwood/bin" };
  rebaseFields(bot, "/home/Fern/.sagax", "/home/fern/.sagax");
  expect(bot.cwd.replaceAll("\\", "/")).toBe("/home/fern/work");
  expect(bot.tasks[0]!.pinnedCwd.replaceAll("\\", "/")).toBe("/home/fern/.sagax/jobs");
  expect(bot.attachments[0]!.path.replaceAll("\\", "/")).toBe("/home/fern/notes.txt");
  expect(bot.home).toBe("/home/FERN");
  expect(bot.cli).toBe("/home/Fernwood/bin");
});

it("only migrates working folders between matching kinds of default homes", () => {
  const old = "/home/reed/.sagax";
  const work = "/home/reed/con/notes";
  expect(rebasePath(work, old, "/home/moss/.sagax").replaceAll("\\", "/")).toBe("/home/moss/con/notes");
  expect(rebasePath("c:/users/reed/work", "C:/Users/Reed/.sagax", "D:/Users/Moss/.sagax").replaceAll("\\", "/")).toBe("D:/Users/Moss/work");
  for (const target of ["/srv/moss/.sagax", "/home/moss/custom", "D:/Users/Moss/.sagax"]) {
    expect(rebasePath(work, old, target)).toBe(work);
  }
  for (const path of ["/home/reed/../work", "/home/reed/.sagax/con", "/home/reed/.sagax/../notes"]) {
    expect(rebasePath(path, old, "/home/moss/.sagax")).toBe(path);
  }
});
