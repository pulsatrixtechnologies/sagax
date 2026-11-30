import { describe, expect, it } from "vitest";
import {
  checkReleaseNotesCoverage,
  citesPullRequest,
  isInternalSubject,
  markedInternal,
  previousTag,
  pullRequestOfSubject,
} from "./check-release-notes-coverage.mjs";

const NOTES = [
  "Sagax 0.8.180 ajoute une pilule Watch.",
  "",
  "* Pilule Watch dans l'entete de chat ([#5630](https://github.com/pulsatrixtechnologies/sagax/pull/5630)).",
  "",
  "## English",
  "",
  "* Watch pill in the chat header ([#5630](https://github.com/pulsatrixtechnologies/sagax/pull/5630)).",
].join("\n");

const commits = (...subjects) => subjects.map((subject) => ({ subject }));

describe("checkReleaseNotesCoverage", () => {
  it("refuses a note that forgets a merged pull request", () => {
    const result = checkReleaseNotesCoverage({
      version: "0.8.180",
      notes: NOTES,
      commits: commits(
        "feat(screen): Watch pill + Local VM memory/CPU (OMB #4801, #5274) (#5630)",
        "fix(desktop): the app starts again (#5687)",
      ),
      from: "pulsa-v0.8.179",
      to: "1b3776aa",
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("Cannot tag pulsa-v0.8.180");
    expect(result.message).toContain("#5687 fix(desktop): the app starts again (#5687)");
    expect(result.message).toContain("pulsa-v0.8.179 and 1b3776aa");
    expect(result.missing.map((entry) => entry.pr)).toEqual([5687]);
  });

  it("accepts a note that cites every merged pull request in both languages", () => {
    const result = checkReleaseNotesCoverage({
      version: "0.8.180",
      notes: NOTES,
      commits: commits("feat(screen): Watch pill + Local VM memory/CPU (#5630)"),
    });
    expect(result.ok).toBe(true);
    expect(result.covered).toBe(1);
  });

  it("refuses a line that is only in the French part", () => {
    const result = checkReleaseNotesCoverage({
      version: "0.8.180",
      notes: "Pilule Watch ([#5630](https://github.com/pulsatrixtechnologies/sagax/pull/5630)).\n\n## English\n\nA watch pill.\n",
      commits: commits("feat(screen): Watch pill (#5630)"),
    });
    expect(result.ok).toBe(false);
    expect(result.missing.map((entry) => entry.pr)).toEqual([5630]);
  });

  it("skips tests, docs and internal tooling without a mark", () => {
    const result = checkReleaseNotesCoverage({
      version: "0.8.180",
      notes: NOTES,
      commits: commits(
        "release: cut Sagax 0.8.180 (#5700)",
        "docs(design): voice UX reference and the platform gaps (#5686)",
        "test(server): read the thread listing row by row (#5571)",
        "chore(repo): tidy the scripts folder (#5600)",
        "ci: run the term scan on schedules (#5601)",
        "build(deps): bump electron (#5602)",
        "style(lint): one rule everywhere (#5603)",
      ),
    });
    expect(result.ok).toBe(true);
    expect(result.internal.map((entry) => entry.pr)).toEqual([5700, 5686, 5571, 5600, 5601, 5602, 5603]);
    expect(result.internal.every((entry) => entry.marked === false)).toBe(true);
  });

  it("accepts a pull request the notes mark as not a user surface", () => {
    const marked = `${NOTES}\n<!-- internal: #5665, #5686 -->\n`;
    const result = checkReleaseNotesCoverage({
      version: "0.8.180",
      notes: marked,
      commits: commits(
        "feat(evals): night agent eval harness with pass^3 (#5665)",
        "feat(scripts): a capture nobody sees (#5686)",
      ),
    });
    expect(result.ok).toBe(true);
    expect(result.internal.every((entry) => entry.marked)).toBe(true);
    expect(markedInternal(marked)).toEqual(new Set([5665, 5686]));
  });

  it("takes the pull request from the trailing reference, not the issue references", () => {
    expect(pullRequestOfSubject("fix(engines): port Q3 OMB upstream fixes (#4833 #5400 #5460 #5697) (#5642)")).toBe(5642);
    const result = checkReleaseNotesCoverage({
      version: "0.8.180",
      notes: NOTES.replace(/#5630/g, "#5642"),
      commits: commits("fix(engines): port Q3 OMB upstream fixes (#4833 #5400 #5460 #5697) (#5642)"),
    });
    expect(result.ok).toBe(true);
  });

  it("reads a plain merge subject and ignores a commit with no pull request", () => {
    expect(pullRequestOfSubject("Merge pull request #1234 from pulsatrixtechnologies/fix-x")).toBe(1234);
    expect(pullRequestOfSubject("docs: notes for the release branch")).toBeNull();
    expect(isInternalSubject("Merge pull request #1234 from x")).toBe(false);
    const result = checkReleaseNotesCoverage({
      version: "0.8.180",
      notes: NOTES,
      commits: [{ subject: "wip, not squash merged" }],
    });
    expect(result.ok).toBe(true);
    expect(result.covered).toBe(0);
  });

  it("never reads a longer number as the pull request", () => {
    expect(citesPullRequest("see #56300 and #15630", 5630)).toBe(false);
    expect(citesPullRequest("see #5630, once", 5630)).toBe(true);
  });

  it("fails when forkVersion is not X.Y.Z", () => {
    const result = checkReleaseNotesCoverage({ version: "0.8", notes: NOTES, commits: [] });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("forkVersion must be X.Y.Z");
  });

  it("picks the greatest tag below the version that is inside the release commit", () => {
    const seen = [];
    const git = (args) => {
      if (args[0] === "tag") return ["pulsa-v0.8.179", "pulsa-v0.8.178", "pulsa-v0.8.180", "pulsa-v0.9.0", "v0.1.187"].join("\n");
      if (args[0] === "merge-base") {
        seen.push(args[2]);
        // pulsa-v0.8.179 sits off this history, the check falls back to 0.8.178.
        if (args[2] === "pulsa-v0.8.179") throw new Error("not ancestor");
        return "";
      }
      throw new Error(`unexpected git call: ${args.join(" ")}`);
    };
    const result = previousTag({ version: "0.8.180", to: "deadbeef", git });
    expect(result).toEqual({ ok: true, tag: "pulsa-v0.8.178" });
    expect(seen).toEqual(["pulsa-v0.8.179", "pulsa-v0.8.178"]);
  });

  it("says so when no previous tag is inside the release commit", () => {
    const git = (args) => (args[0] === "tag" ? "pulsa-v0.8.180" : (() => { throw new Error("nope"); })());
    const result = previousTag({ version: "0.8.180", to: "deadbeef", git });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("Pass --from <rev>");
  });
});
