import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  checkReleaseNotesCoverage,
  citesPullRequest,
  coverageStart,
  isInternalSubject,
  markedInternal,
  previousTag,
  pullRequestOfSubject,
  pullRequestsOfSubject,
  releaseCoverage,
  sinceOfNotes,
  versionCutCommits,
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

  it("reads the approved pull requests of a merge queue batch, not the batch itself", () => {
    const batch = "Integrate approved Sagax changes (#7184 #7187 #7189) (#7191)";
    expect(pullRequestsOfSubject(batch)).toEqual([7184, 7187, 7189]);
    expect(pullRequestsOfSubject("Integrate approved Sagax changes (#7188) (#7190)")).toEqual([7188]);
    expect(pullRequestsOfSubject("fix(chat): keep the draft when switching threads (#6101 #6102) (#6110)")).toEqual([6110]);
    expect(pullRequestsOfSubject("docs: notes for the release branch")).toEqual([]);
    const notes = "Une ligne ([#7184](x)) et ([#7187](x))\n<!-- internal: #7189 -->\n\n## English\n\nA line ([#7184](x)) and ([#7187](x))\n";
    const covered = checkReleaseNotesCoverage({ version: "0.8.201", notes, commits: [{ subject: batch }] });
    expect(covered.ok).toBe(true);
    const forgot = checkReleaseNotesCoverage({ version: "0.8.201", notes: notes.replace(/\(\[#7187\]\(x\)\)/g, ""), commits: [{ subject: batch }] });
    expect(forgot.ok).toBe(false);
    expect(forgot.missing.map((entry) => entry.pr)).toEqual([7187]);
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
      // A stray tag is not the head of a short release branch (issue #1709).
      if (args[0] === "for-each-ref") return "";
      throw new Error(`unexpected git call: ${args.join(" ")}`);
    };
    const result = previousTag({ version: "0.8.180", to: "deadbeef", git });
    expect(result).toEqual({ ok: true, tag: "pulsa-v0.8.178" });
    expect(seen).toEqual(["pulsa-v0.8.179", "pulsa-v0.8.178"]);
  });

  it("refuses to skip a short release tag that is not in this history", () => {
    const git = (args) => {
      if (args[0] === "tag") return ["pulsa-v0.8.215", "pulsa-v0.8.214", "pulsa-v0.8.200"].join("\n");
      if (args[0] === "merge-base") {
        if (args[2] === "pulsa-v0.8.215") throw new Error("not ancestor");
        return "";
      }
      if (args[0] === "for-each-ref" && args[1] === "--contains" && args[2] === "pulsa-v0.8.215") {
        return "refs/remotes/origin/release/0.8.215-hotfix\nrefs/remotes/origin/release/0.8.215\n";
      }
      throw new Error(`unexpected git call: ${args.join(" ")}`);
    };
    const result = previousTag({ version: "0.8.216", to: "deadbeef", git });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("pulsa-v0.8.215");
    expect(result.message).toContain("release/0.8.215");
    expect(result.message).not.toContain("hotfix");
    expect(result.message).toContain("Merge");
    expect(result.message).toContain("into main");
    expect(result.message).toContain("version files");
    expect(result.message).not.toContain("pulsa-v0.8.214");
    expect(result.message).not.toContain("pulsa-v0.8.200");
  });

  it("says so when no previous tag is inside the release commit", () => {
    const git = (args) => (args[0] === "tag" ? "pulsa-v0.8.180" : (() => { throw new Error("nope"); })());
    const result = previousTag({ version: "0.8.180", to: "deadbeef", git });
    expect(result.ok).toBe(false);
    expect(result.message).toContain("Pass --from <rev>");
  });
});

// The two parts below read a real history: what makes a commit the version cut
// is what it changes, and where the range starts is a tag, so a list of
// subjects cannot show either.
const directories = [];
afterAll(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** A throwaway repository: one commit per step, tagged when the step says so. */
function history(steps) {
  const repo = mkdtempSync(join(tmpdir(), "sagax-notes-coverage-"));
  directories.push(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "test@example.invalid");
  git(repo, "config", "user.name", "Test");
  git(repo, "config", "commit.gpgsign", "false");
  for (const step of steps) {
    for (const [path, text] of Object.entries(step.files)) {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), text);
    }
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", step.subject);
    if (step.tag) git(repo, "tag", step.tag);
  }
  return repo;
}

const packageJson = (forkVersion) => `${JSON.stringify({ name: "sagax", version: "0.1.107", forkVersion }, null, 2)}\n`;
const iosProject = (version) => `settings:\n  MARKETING_VERSION: "${version}"\n`;
/** What a version cut changes, and nothing else. */
const cutFiles = (version) => ({
  "package.json": packageJson(version),
  "ios/project.yml": iosProject(version),
  [`docs/releases/${version}.md`]: `Sagax ${version}\n\n## English\n\nSagax ${version}\n`,
});
/** Notes that cite the given pull requests in both parts, after the hidden lines. */
const notesCiting = (prs, hidden = "") => {
  const line = prs.map((pr) => `([#${pr}](x))`).join(" ");
  return `<!-- date: 2026-12-14 -->\n${hidden}\nUne ligne ${line}\n\n## English\n\nA line ${line}\n`;
};

describe("the version cut, known by what it changes", () => {
  const previous = { subject: "release: Sagax 0.8.204 (#7457)", files: cutFiles("0.8.204"), tag: "pulsa-v0.8.204" };
  const work = { subject: "fix(chat): keep the draft when switching threads (#7900)", files: { "src/chat.ts": "export {};\n" } };

  it("skips the cut the merge queue landed alone under its batch subject", () => {
    // The cut of 0.8.205: "does not cover one pull request ... #7919".
    const repo = history([
      previous,
      work,
      { subject: "Integrate approved Sagax changes (#7919) (#7926)", files: cutFiles("0.8.205") },
    ]);
    const cuts = versionCutCommits("pulsa-v0.8.204..HEAD", { cwd: repo });
    expect([...cuts]).toEqual([git(repo, "rev-parse", "HEAD").trim()]);
    const result = releaseCoverage({ version: "0.8.205", notes: notesCiting([7900]), cwd: repo });
    expect(result.ok).toBe(true);
    expect(result.from).toBe("pulsa-v0.8.204");
    expect(result.internal).toEqual([{ pr: 7919, subject: "Integrate approved Sagax changes (#7919) (#7926)", marked: false }]);
  }, 30_000);

  it("still asks for the other pull request of a batch that carries the cut", () => {
    // The commit changes a file of the app beside the version files, so it is
    // not a cut: nothing in it is skipped, the version pull request included.
    const repo = history([
      previous,
      work,
      {
        subject: "Integrate approved Sagax changes (#7919 #7921) (#7926)",
        files: { ...cutFiles("0.8.205"), "src/voice.ts": "export {};\n" },
      },
    ]);
    expect(versionCutCommits("pulsa-v0.8.204..HEAD", { cwd: repo }).size).toBe(0);
    const result = releaseCoverage({ version: "0.8.205", notes: notesCiting([7900]), cwd: repo });
    expect(result.ok).toBe(false);
    expect(result.missing.map((entry) => entry.pr)).toEqual([7919, 7921]);
    const marked = releaseCoverage({ version: "0.8.205", notes: notesCiting([7900], "<!-- internal: #7919 -->"), cwd: repo });
    expect(marked.missing.map((entry) => entry.pr)).toEqual([7921]);
  }, 30_000);

  it("does not take a commit that sets the version and adds no notes file for the cut", () => {
    const { "docs/releases/0.8.205.md": _notes, ...bumpOnly } = cutFiles("0.8.205");
    const repo = history([
      previous,
      work,
      { subject: "Integrate approved Sagax changes (#7919) (#7926)", files: bumpOnly },
    ]);
    expect(versionCutCommits("pulsa-v0.8.204..HEAD", { cwd: repo }).size).toBe(0);
    const result = releaseCoverage({ version: "0.8.205", notes: notesCiting([7900]), cwd: repo });
    expect(result.ok).toBe(false);
    expect(result.missing.map((entry) => entry.pr)).toEqual([7919]);
  }, 30_000);

  it("does not take a commit that adds notes without setting the version for the cut", () => {
    const repo = history([
      previous,
      work,
      {
        subject: "Integrate approved Sagax changes (#7919) (#7926)",
        files: { "docs/releases/0.8.205.md": cutFiles("0.8.205")["docs/releases/0.8.205.md"] },
      },
    ]);
    expect(versionCutCommits("pulsa-v0.8.204..HEAD", { cwd: repo }).size).toBe(0);
  }, 30_000);
});

describe("notes that start from the last official release", () => {
  // 0.8.201 is the last official release. 0.8.202 and 0.8.203 were
  // pre-releases nobody was offered, and the queue landed the second cut.
  let repo;
  const sinceHistory = () => {
    repo ??= history([
      { subject: "release: Sagax 0.8.201 (#7193)", files: cutFiles("0.8.201"), tag: "pulsa-v0.8.201" },
      { subject: "feat(voice): a call button in the chat header (#7300)", files: { "src/voice.ts": "export {};\n" } },
      { subject: "release: Sagax 0.8.202 (#7374)", files: cutFiles("0.8.202"), tag: "pulsa-v0.8.202" },
      { subject: "fix(chat): the draft stays when switching threads (#7400)", files: { "src/chat.ts": "export {};\n" } },
      { subject: "Integrate approved Sagax changes (#7457) (#7460)", files: cutFiles("0.8.203"), tag: "pulsa-v0.8.203" },
      { subject: "feat(memory): a search field (#7900)", files: { "src/memory.ts": "export {};\n" } },
      { subject: "Integrate approved Sagax changes (#7919) (#7926)", files: cutFiles("0.8.205") },
    ]);
    return repo;
  };
  const check = (notes) => releaseCoverage({ version: "0.8.205", notes, cwd: sinceHistory() });

  it("keeps the range of the previous tag when the notes have no since line", () => {
    const result = check(notesCiting([7900]));
    expect(result.ok).toBe(true);
    expect(result.from).toBe("pulsa-v0.8.203");
    expect(result.covered).toBe(2);
    expect(coverageStart({ version: "0.8.205", notes: notesCiting([7900]), cwd: sinceHistory() }))
      .toEqual({ ok: true, from: "pulsa-v0.8.203", since: null });
  }, 30_000);

  it("starts at the tag the since line names and finds what the pre-releases shipped", () => {
    const result = check(notesCiting([7900], "<!-- since: 0.8.201 -->"));
    expect(result.ok).toBe(false);
    expect(result.from).toBe("pulsa-v0.8.201");
    // Neither earlier cut is asked for: #7374 by its subject, #7457 by what it changes.
    expect(result.missing.map((entry) => entry.pr)).toEqual([7400, 7300]);
    expect(result.message).toContain("merged between pulsa-v0.8.201 and HEAD");
    const covered = check(notesCiting([7900, 7400, 7300], "<!-- since: 0.8.201 -->"));
    expect(covered.ok).toBe(true);
    expect(covered.from).toBe("pulsa-v0.8.201");
  }, 30_000);

  it("reads a since line that names the previous tag as today's range", () => {
    const result = check(notesCiting([7900], "<!-- since: 0.8.203 -->"));
    expect(result.ok).toBe(true);
    expect(result.from).toBe("pulsa-v0.8.203");
  }, 30_000);

  it("refuses a since line that names a version with no tag", () => {
    const result = check(notesCiting([7900], "<!-- since: 0.8.150 -->"));
    expect(result.ok).toBe(false);
    expect(result.message).toBe("Cannot tag pulsa-v0.8.205: docs/releases/0.8.205.md says <!-- since: 0.8.150 -->, but there is no pulsa-v0.8.150 tag. Name a version that was released.");
  }, 30_000);

  it("refuses a since line that names a version newer than the previous tag", () => {
    // pulsa-v0.8.204 exists, off this history (issue #1709): the previous tag is 0.8.203.
    const cwd = sinceHistory();
    git(cwd, "checkout", "-q", "-b", "side", "pulsa-v0.8.202");
    git(cwd, "commit", "-q", "--allow-empty", "-m", "release: Sagax 0.8.204 (#7500)");
    git(cwd, "tag", "pulsa-v0.8.204");
    git(cwd, "checkout", "-q", "main");
    const result = check(notesCiting([7900], "<!-- since: 0.8.204 -->"));
    expect(result.ok).toBe(false);
    expect(result.message).toContain("says <!-- since: 0.8.204 -->, but the previous tag is pulsa-v0.8.203, which is older.");
    expect(result.message).toContain("name 0.8.203 or an older release, or remove the line.");
  }, 30_000);

  it("refuses a since line that names the version being cut", () => {
    const result = check(notesCiting([7900], "<!-- since: 0.8.205 -->"));
    expect(result.ok).toBe(false);
    expect(result.message).toContain("says <!-- since: 0.8.205 -->, but that is the version being cut.");
  }, 30_000);

  it("refuses two since lines, and one that names no version", () => {
    expect(sinceOfNotes(notesCiting([7900]))).toEqual({ ok: true, since: null });
    expect(sinceOfNotes(notesCiting([7900], "<!-- since: 0.8.201 -->"))).toEqual({ ok: true, since: "0.8.201" });
    const twice = check(notesCiting([7900], "<!-- since: 0.8.201 -->\n<!-- since: 0.8.202 -->"));
    expect(twice.ok).toBe(false);
    expect(twice.message).toContain('docs/releases/0.8.205.md has 2 "since" lines');
    const vague = check(notesCiting([7900], "<!-- since: 0.8 -->"));
    expect(vague.ok).toBe(false);
    expect(vague.message).toContain("Write it as <!-- since: X.Y.Z -->.");
  }, 30_000);
});
