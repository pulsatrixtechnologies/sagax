import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { PROFILE_SECTIONS, PROFILE_VIEWS, profileViewParent } from "../lib/profile-views";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const native = read("ios/Sources/CompanionCore/MyProfile.swift");
const swiftCases = (text: string) => [...text.matchAll(/^\s*case (\w+) = "([^"]+)"/gm)].map((match) => [match[1], match[2]] as const);

describe("My profile native parity", () => {
  it("shares view ids, parent links and section order", () => {
    const [views, sections] = native.split("public enum MyProfileSections");
    const cases = swiftCases(views);
    const names = new Map(cases);
    expect(cases.map(([, name]) => name)).toEqual(PROFILE_VIEWS);
    const explicitParents = new Map([...views.matchAll(/case ([.\w, ]+): (nil|\.\w+)/g)].flatMap(
      ([, children, parent]) => children.split(", ").map((child) => [child.slice(1), parent] as const),
    ));
    const fallback = views.match(/default: \.(\w+)/)?.[1];
    expect(fallback).toBeDefined();
    for (const [nativeName, view] of cases) {
      const parent = explicitParents.get(nativeName) ?? `.${fallback}`;
      expect(parent === "nil" ? null : names.get(parent.slice(1)), view).toBe(profileViewParent(view as (typeof PROFILE_VIEWS)[number]));
    }
    expect(swiftCases(sections).map(([, name]) => name)).toEqual(PROFILE_SECTIONS);
  });

  it("registers every view in both capture runners before page lots land", () => {
    const swift = read("ios/App/ParityLaunch.swift");
    const desktop = read("ios/parity/desktop/surfaces.mjs");
    const ids = [
      "my-profile-blocks",
      ...PROFILE_VIEWS.map((view) => view.startsWith("profile") ? `my-${view}` : `my-profile-${view}`),
    ];
    expect(swiftCases(swift).map(([, name]) => name).filter((id) => id.startsWith("my-profile"))).toEqual(ids);
    expect([...desktop.matchAll(/^\s*\["(my-profile[^"]*)", (?:null|"[^"]+")(?:, \w+)?\],/gm)].map((match) => match[1])).toEqual(ids);
  });
});
