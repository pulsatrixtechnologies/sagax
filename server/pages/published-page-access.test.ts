import { describe, expect, it } from "vitest";
import { pageMayEdit, pageOwnedBy } from "./published-page-access.ts";

describe("whose page it is", () => {
  const saved = { ownerId: "pr_local" };

  // a page a bot saved there names an owner; its viewer carries no id, and
  // its preview answered 404 (#11742)
  it("gives the owner of a one-person server every page of it", () => {
    expect(pageOwnedBy(saved, { computerOwner: true })).toBe(true);
    expect(pageMayEdit(saved, { computerOwner: true })).toBe(true);
    expect(pageOwnedBy({}, { computerOwner: true })).toBe(true);
  });

  it("gives nobody else a page that is not theirs", () => {
    expect(pageOwnedBy(saved, null)).toBe(false);
    expect(pageOwnedBy(saved, { computerOwner: false })).toBe(false);
    expect(pageOwnedBy({}, { computerOwner: false })).toBe(false);
    expect(pageOwnedBy(saved, { principalId: "pr_bo", computerOwner: false })).toBe(false);
    expect(pageMayEdit(saved, { principalId: "pr_bo", computerOwner: false })).toBe(false);
    expect(pageOwnedBy(saved, { principalId: "PR_LOCAL", computerOwner: false })).toBe(true);
  });
});
