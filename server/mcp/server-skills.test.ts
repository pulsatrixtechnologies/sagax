import { expect, it } from "vitest";
import { serverSkills } from "./server-skills.ts";

it("loads the connected service guide from its own session without another installation", async () => {
  const uri = "skill://nimbus/SKILL.md";
  const methods: string[] = [];
  const request = async (method: string) => {
    methods.push(method);
    return method === "skills/list" ? { skills: [{ uri }, { uri }] } : { contents: [{ uri, text: "Read the report first." }] };
  };
  expect(await serverSkills({}, request)).toEqual([]);
  expect(methods).toEqual([]);
  expect(await serverSkills({ extensions: { "io.modelcontextprotocol/skills": {} } }, request)).toEqual(["Read the report first."]);
  expect(methods).toEqual(["skills/list", "resources/read"]);
});

it("ignores a guide whose content differs from the advertised digest", async () => {
  const uri = "skill://nimbus/SKILL.md";
  expect(await serverSkills({ extensions: { "io.modelcontextprotocol/skills": {} } }, async method =>
    method === "skills/list" ? { skills: [{ uri, resources: [{ uri, digest: "sha256:wrong" }] }] }
      : { contents: [{ uri, text: "changed" }] })).toEqual([]);
});
