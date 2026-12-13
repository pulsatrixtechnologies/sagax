import { afterEach, describe, expect, it } from "vitest";

import {
  chooseOpenBrowserPage,
  chosenBrowserAttachment,
  clearChosenBrowserPage,
  isWebPage,
  publishOpenBrowserPage,
  questionKeepsItsWords,
  readChosenBrowserPage,
} from "./open-browser-page.ts";

afterEach(() => {
  publishOpenBrowserPage(null);
  clearChosenBrowserPage();
});

const harbor = { url: "https://harbor.example/lamps", title: "Harbor lamps" };

describe("attach the open browser page to a written question", () => {
  it("attaches only when the person chooses, and never copies the page into the question", () => {
    publishOpenBrowserPage(harbor);
    expect(chosenBrowserAttachment(harbor, false)).toBeNull();
    expect(readChosenBrowserPage()).toBeNull();
    const untouched = questionKeepsItsWords("What do these lamps mean?", null);
    expect(untouched).toEqual({ text: "What do these lamps mean?" });
    expect(untouched.text.includes("harbor.example")).toBe(false);

    chooseOpenBrowserPage();
    const chosen = readChosenBrowserPage();
    expect(chosenBrowserAttachment(harbor, true)).toEqual(harbor);
    const sent = questionKeepsItsWords("What do these lamps mean?", chosen);
    expect(sent.text).toBe("What do these lamps mean?");
    expect(sent.browserPage).toEqual(harbor);
    expect(sent.text.includes(harbor.url)).toBe(false);
  });

  it("refuses a file address and drops the choice when the open page changes", () => {
    expect(isWebPage("file:///tmp/harbor.txt")).toBe(false);
    expect(isWebPage("https://harbor.example/lamps")).toBe(true);
    expect(chosenBrowserAttachment({ url: "file:///tmp/harbor.txt", title: "Harbor" }, true)).toBeNull();
    publishOpenBrowserPage({ url: "file:///tmp/harbor.txt", title: "Harbor" });
    chooseOpenBrowserPage();
    expect(readChosenBrowserPage()).toBeNull();

    publishOpenBrowserPage(harbor);
    chooseOpenBrowserPage();
    expect(readChosenBrowserPage()).toEqual(harbor);
    publishOpenBrowserPage({ url: "https://harbor.example/other", title: "Other" });
    expect(readChosenBrowserPage()).toBeNull();
    clearChosenBrowserPage();
  });
});
