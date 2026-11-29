import { describe, expect, it } from "vitest";
import {
  desktopCapArgs,
  desktopRootIsHostRoot,
  dockerSecurityIsHardened,
  guestIdsFor,
  podmanSecurityIsHardened,
} from "./container-isolation.ts";

describe("container desktop isolation", () => {
  it("adds package-install caps so apt can run as root inside the desktop", () => {
    const docker = desktopCapArgs("docker").join(" ");
    expect(docker).toContain("--cap-drop ALL");
    for (const cap of ["CHOWN", "DAC_OVERRIDE", "FOWNER", "FSETID", "SETGID", "SETUID"]) {
      expect(docker).toContain(`--cap-add ${cap}`);
    }
    expect(docker).not.toContain("SYS_CHROOT");
    expect(desktopCapArgs("podman").join(" ")).toContain("--cap-add SYS_CHROOT");
  });

  it("accepts either the supervisor-only or the package-install hardened cap set", () => {
    const base = {
      CapDrop: ["ALL"],
      CapAdd: ["SETUID", "SETGID"],
      Privileged: false,
      IpcMode: "private",
      CgroupnsMode: "private",
      AutoRemove: false,
      RestartPolicy: { Name: "no" },
    };
    expect(dockerSecurityIsHardened(base)).toBe(true);
    expect(dockerSecurityIsHardened({
      ...base,
      CapAdd: ["CHOWN", "DAC_OVERRIDE", "FOWNER", "FSETID", "SETGID", "SETUID"],
    })).toBe(true);
    expect(dockerSecurityIsHardened({ ...base, CapAdd: ["SETUID"] })).toBe(false);
  });

  it("maps a non-root Docker host user into the guest, never uid 0", () => {
    expect(guestIdsFor("docker", "linux", { uid: 501, gid: 20 })).toEqual({ uid: 501, gid: 20 });
    expect(guestIdsFor("docker", "linux", { uid: 0, gid: 0 })).toBeNull();
    expect(guestIdsFor("docker", "linux", { uid: 1000, gid: 1000 })).toBeNull();
    expect(guestIdsFor("podman", "linux", { uid: 501, gid: 20 })).toBeNull();
    expect(desktopRootIsHostRoot("docker", "linux", { uid: 501, gid: 20 })).toBe(true);
    expect(desktopRootIsHostRoot("podman", "linux", { uid: 501, gid: 20 })).toBe(false);
    expect(desktopRootIsHostRoot("podman", "linux", { uid: 0, gid: 0 })).toBe(true);
  });

  it("accepts Podman package-install caps with chroot", () => {
    const config = {
      CapDrop: ["ALL"],
      CapAdd: [],
      Privileged: false,
      IpcMode: "private",
      CgroupnsMode: "private",
      AutoRemove: false,
      RestartPolicy: { Name: "no" },
      UsernsMode: "keep-id:uid=1000,gid=1000",
    };
    const caps = ["CAP_CHOWN", "CAP_DAC_OVERRIDE", "CAP_FOWNER", "CAP_FSETID", "CAP_SETGID", "CAP_SETUID", "CAP_SYS_CHROOT"];
    expect(podmanSecurityIsHardened(config, caps, caps)).toBe(true);
  });
});
