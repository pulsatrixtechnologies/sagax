import { expect, it } from "vitest";
import { parkedFilesKey, takeParkedFiles } from "./parked-files.ts";

type Parked = { kind: "audio" | "image"; path: string };

it("takes a settling turn's own files and any the thread parked under another turn, and leaves other threads' alone", () => {
  const one: Parked = { kind: "audio", path: "/a/1.mp3" };
  const two: Parked = { kind: "image", path: "/a/2.png" };
  const three: Parked = { kind: "audio", path: "/a/3.mp3" };
  const other: Parked = { kind: "audio", path: "/a/4.mp3" };
  const parked = new Map<string, Parked[]>([
    [parkedFilesKey("th", "t2"), [one]],
    [parkedFilesKey("th"), [two]],
    [parkedFilesKey("th", "t1"), [three]],
    [parkedFilesKey("th-2", "t9"), [other]],
  ]);
  expect(takeParkedFiles(parked, "th", "t2")).toEqual({ files: [one, two, three], strays: ["active", "t1"] });
  expect([...parked.keys()]).toEqual([parkedFilesKey("th-2", "t9")]);
  expect(takeParkedFiles(parked, "th", "t3")).toEqual({ files: [], strays: [] });
});
