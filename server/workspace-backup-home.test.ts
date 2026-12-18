import { describe, expect, it } from "vitest";
import { movedHome } from "./workspace-backup-home.ts";
import { rebasePath } from "./workspace-backup.ts";

const slashes = (value: string) => value.replaceAll("\\", "/");

describe("restored working folders", () => {
  it("moves a working folder in the old home folder to the new one", () => {
    expect(slashes(rebasePath("/Users/ada/site", "/Users/ada/.sagax", "/Users/bo/.sagax"))).toBe("/Users/bo/site");
    expect(slashes(rebasePath("/Users/ada/.sagax/task-workspaces/bot/w", "/Users/ada/.sagax", "/Users/bo/.sagax"))).toBe("/Users/bo/.sagax/task-workspaces/bot/w");
    expect(slashes(rebasePath("/Users/ada/con/site", "/Users/ada/.sagax", "/Users/bo/.sagax"))).toBe("/Users/bo/con/site");
    expect(slashes(rebasePath("/home/ada/site", "/home/ada/.sagax", "/home/bo/.sagax"))).toBe("/home/bo/site");
    expect(slashes(rebasePath("c:\\users\\ada\\Projects\\site", "C:\\Users\\Ada\\.sagax", "D:\\Users\\Bo\\.sagax"))).toBe("D:/Users/Bo/Projects/site");
    expect(movedHome("C:\\users\\Ada\\.sagax", "D:\\Users\\Bo\\.sagax")).toEqual(["C:\\users\\Ada", "D:\\Users\\Bo"]);
  });

  it("leaves paths outside that home, and a home that did not change", () => {
    expect(rebasePath("/Users/adar/site", "/Users/ada/.sagax", "/Users/bo/.sagax")).toBe("/Users/adar/site");
    expect(rebasePath("/Volumes/work/site", "/Users/ada/.sagax", "/Users/bo/.sagax")).toBe("/Volumes/work/site");
    expect(rebasePath("/Users/ada/../root/site", "/Users/ada/.sagax", "/Users/bo/.sagax")).toBe("/Users/ada/../root/site");
    expect(slashes(rebasePath("/srv/app/files/a", "/srv/app/files", "/srv/new/files"))).toBe("/srv/new/files/a");
    expect(rebasePath("/Users/ada/site", "/Users/ada/.sagax", "/Users/ada/.sagax")).toBe("/Users/ada/site");
    expect(slashes(rebasePath("/Users/ada/data/work", "/Users/ada/data", "/Users/bo/data"))).toBe("/Users/bo/data/work");
    expect(rebasePath("/Users/ada/site", "/Users/ada/data", "/Users/bo/data")).toBe("/Users/ada/site");
    expect(rebasePath("/Users/ada/site", "/Users/ada/.sagax", "/var/lib/sagax/ada/.sagax")).toBe("/Users/ada/site");
    expect(rebasePath("/Users/ada/site", "/Users/ada/.sagax", "/home/ada/.sagax")).toBe("/Users/ada/site");
    expect(rebasePath("C:\\Users\\Ada\\site", "C:\\Users\\Ada\\.sagax", "/Users/ada/.sagax")).toBe("C:\\Users\\Ada\\site");
    expect(movedHome("/Users/ada/.sagax", "/Users/ada/.sagax")).toBeNull();
    expect(movedHome("/Users/ada/.sagax", "/Users/Ada/.sagax")).toBeNull();
    expect(movedHome("/Users/ada/.sagax", "/var/lib/sagax/ada/.sagax")).toBeNull();
    expect(movedHome("/Users/ada/.sagax", "/home/ada/.sagax")).toBeNull();
    expect(movedHome("C:\\Users\\Ada\\.sagax", "/Users/ada/.sagax")).toBeNull();
    expect(movedHome("/Users/ada/data", "/Users/bo/data")).toBeNull();
    expect(movedHome("/home/ada/.sagax", "/home/bo/.sagax")).toEqual(["/home/ada", "/home/bo"]);
  });
});
