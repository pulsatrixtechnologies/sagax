// Option 3 (where projects live), pure function: the pin wins over the
// bot's Works on, over Auto; the thread's folder wins over the bot's; a
// computer is named by the person's own label, else its device name, and
// never by its id. Neutral data only: Ada, Nimbus, /Users/ada/projets/nimbus.
import { describe, expect, it } from "vitest";

import { projectFolderPlaces, projectPlace, type ProjectPlaceContext } from "./project-place";

const CLOUD_CONTEXT: ProjectPlaceContext = {
  userId: "ada",
  placeLabels: {},
  desktops: [],
  currentDesktopId: null,
};

const THREAD = { projectId: "nimbus", surface: undefined, cwd: undefined };

describe("projectPlace", () => {
  it("reads the conversation pin before the bot's Works on", () => {
    const place = projectPlace(
      { ...THREAD, surface: "cloud" },
      { computer: "local", cwd: "/Users/ada/projets/nimbus" },
      CLOUD_CONTEXT,
    );
    expect(place.kind).toBe("cloud");
    expect(place.name).toBe(null);
  });

  it("falls back to the bot's Works on without a pin", () => {
    const place = projectPlace(THREAD, { computer: "vm" }, CLOUD_CONTEXT);
    expect(place.kind).toBe("vm");
  });

  it("reads a saved Off as Auto, and no choice at all as Auto", () => {
    expect(projectPlace(THREAD, { computer: "off" }, CLOUD_CONTEXT).kind).toBe("auto");
    expect(projectPlace(THREAD, {}, CLOUD_CONTEXT).kind).toBe("auto");
  });

  it("Auto never carries a name", () => {
    const place = projectPlace({ ...THREAD, cwd: "/Users/ada/projets/nimbus" }, {}, CLOUD_CONTEXT);
    expect(place.kind).toBe("auto");
    expect(place.name).toBe(null);
  });

  it("names this computer by the person's own label first", () => {
    const context: ProjectPlaceContext = {
      userId: "ada",
      placeLabels: { "desktop:desk-1": "Studio d'Ada" },
      desktops: [{ id: "desk-1", name: "Mac de Ada" }],
      currentDesktopId: "desk-1",
    };
    expect(projectPlace(THREAD, { computer: "local" }, context)).toMatchObject({
      kind: "local",
      name: "Studio d'Ada",
      known: true,
    });
  });

  it("names it by the device name when the person has no label", () => {
    const context: ProjectPlaceContext = {
      userId: "ada",
      placeLabels: {},
      desktops: [{ id: "desk-1", name: "Mac de Ada" }],
      currentDesktopId: "desk-1",
    };
    expect(projectPlace(THREAD, { computer: "local" }, context)).toMatchObject({
      kind: "local",
      name: "Mac de Ada",
      known: true,
    });
  });

  it("never shows an id for a computer this device does not know", () => {
    const context: ProjectPlaceContext = {
      userId: "ada",
      placeLabels: {},
      desktops: [],
      currentDesktopId: "desk-9",
    };
    const place = projectPlace(THREAD, { computer: "local" }, context);
    expect(place.kind).toBe("local");
    expect(place.name).toBe(null);
    expect(place.known).toBe(false);
  });

  it("keeps the kind and drops the name while the desktop bridge has not answered", () => {
    const place = projectPlace(THREAD, { computer: "local" }, { ...CLOUD_CONTEXT, userId: "ada" });
    expect(place.kind).toBe("local");
    expect(place.name).toBe(null);
    expect(place.known).toBe(false);
  });

  it("shows nowhere for a bot on another person's computer, with no name and no path", () => {
    const place = projectPlace(
      { ...THREAD, cwd: "/Users/ada/projets/nimbus" },
      { computer: "local", cwd: "/Users/ada/projets/nimbus", host: { kind: "machine", userId: "bo", deviceId: "desk-b" } },
      CLOUD_CONTEXT,
    );
    expect(place.kind).toBe("elsewhere");
    expect(place.name).toBe(null);
    expect(place.folder).toBe(null);
  });

  it("treats the person's own machine host as this person's bot", () => {
    const context: ProjectPlaceContext = {
      userId: "ada",
      placeLabels: {},
      desktops: [{ id: "desk-1", name: "Mac de Ada" }],
      currentDesktopId: "desk-1",
    };
    const place = projectPlace(
      THREAD,
      { computer: "local", host: { kind: "machine", userId: "ada", deviceId: "desk-1" } },
      context,
    );
    expect(place.kind).toBe("local");
    expect(place.name).toBe("Mac de Ada");
  });

  it("reads browser and cloud places without a computer name", () => {
    expect(projectPlace(THREAD, { computer: "browser" }, CLOUD_CONTEXT)).toMatchObject({ kind: "browser", name: null });
  });

  it("takes the folder from the thread first, then the bot", () => {
    expect(projectPlace(
      { ...THREAD, cwd: "/Users/ada/projets/nimbus/docs" },
      { cwd: "/Users/ada/projets/nimbus" },
      CLOUD_CONTEXT,
    ).folder).toBe("/Users/ada/projets/nimbus/docs");
    expect(projectPlace(THREAD, { cwd: "/Users/ada/projets/nimbus" }, CLOUD_CONTEXT).folder).toBe("/Users/ada/projets/nimbus");
  });

  it("reads the bot's private workspace folder as no folder", () => {
    expect(projectPlace({ ...THREAD, cwd: null }, {}, CLOUD_CONTEXT).folder).toBe(null);
  });

  it("takes the place the project chose before anything else, and names its computer", () => {
    const context: ProjectPlaceContext = {
      userId: "ada",
      placeLabels: {},
      desktops: [{ id: "desk-1", name: "Mac de Ada" }],
      currentDesktopId: "desk-1",
    };
    const place = projectPlace(
      THREAD,
      { computer: "cloud", cwd: "/Users/ada/projets/nimbus", project: { place: { where: "this_computer", device: "desk-1", folder: "/Users/ada/projets/nimbus" } } },
      context,
    );
    expect(place).toEqual({ kind: "local", name: "Mac de Ada", known: true, folder: "/Users/ada/projets/nimbus", deviceKnown: true });
  });

  // The plan (section 6, "Montrer") reads the project's place first and
  // the conversation's pin only under Auto: the project is the order the
  // person gave for its conversations.
  it("reads the project's place over the conversation's own pin", () => {
    const place = projectPlace(
      { ...THREAD, surface: "cloud" },
      { computer: "local", project: { place: { where: "local_vm" } } },
      CLOUD_CONTEXT,
    );
    // The wire says "local_vm"; the place reads as the one VM kind the
    // rest of the app already uses ("vm").
    expect(place.kind).toBe("vm");
  });

  it("reads the project's cloud and vm places", () => {
    expect(projectPlace(THREAD, { project: { place: { where: "cloud" } } }, CLOUD_CONTEXT).kind).toBe("cloud");
    expect(projectPlace(THREAD, { project: { place: { where: "local_vm" } } }, CLOUD_CONTEXT).kind).toBe("vm");
  });

  it("reads a project's browser place, with no computer name", () => {
    const place = projectPlace(THREAD, { project: { place: { where: "browser" } } }, CLOUD_CONTEXT);
    expect(place).toEqual({ kind: "browser", name: null, known: true, folder: null });
  });

  it("reads the project's Auto as Auto, the bot still choosing per task", () => {
    const place = projectPlace(
      THREAD,
      { computer: "local", project: { place: { where: "auto" } } },
      CLOUD_CONTEXT,
    );
    expect(place.kind).toBe("auto");
  });

  // A machine the bridge does not name: still the project's machine (the
  // person chose it), read without a device name, never the bot's place.
  it("keeps the project's machine when the bridge does not know it", () => {
    const place = projectPlace(
      THREAD,
      { computer: "vm", project: { place: { where: "this_computer", device: "desk-9" } } },
      CLOUD_CONTEXT,
    );
    expect(place.kind).toBe("local");
    expect(place.deviceKnown).toBe(false);
  });

  it("falls through to the bot's Works on when the project chose no place", () => {
    expect(projectPlace(THREAD, { computer: "vm", project: { updatedAt: 5 } }, CLOUD_CONTEXT).kind).toBe("vm");
    expect(projectPlace(THREAD, { computer: "vm", project: {} }, CLOUD_CONTEXT).kind).toBe("vm");
  });

  // A pinned folder stays pinned: a moved conversation keeps its own
  // folder, so the project's folder reads only when the conversation
  // has none to keep (null is the bot's private workspace, not a pin).
  it("takes the folder from the project when the conversation has none", () => {
    const place = projectPlace(
      THREAD,
      { computer: "local", cwd: "/Users/ada/work", project: { place: { where: "this_computer", device: "desk-1", folder: "/Users/ada/projets/nimbus" } } },
      { ...CLOUD_CONTEXT, desktops: [{ id: "desk-1", name: "Mac de Ada" }], currentDesktopId: "desk-1" },
    );
    expect(place.folder).toBe("/Users/ada/projets/nimbus");
    const pinned = projectPlace(
      { ...THREAD, cwd: "/Users/ada/elsewhere" },
      { computer: "local", project: { place: { where: "this_computer", folder: "/Users/ada/projets/nimbus" } } },
      CLOUD_CONTEXT,
    );
    expect(pinned.folder).toBe("/Users/ada/elsewhere");
  });

  it("takes the folder from the project under Auto too", () => {
    const place = projectPlace(
      THREAD,
      { project: { place: { where: "auto", folder: "/Users/ada/projets/nimbus" } } },
      CLOUD_CONTEXT,
    );
    expect(place.folder).toBe("/Users/ada/projets/nimbus");
  });

  it("shows a project on a computer this device does not know by the person's label, never its id", () => {
    const context: ProjectPlaceContext = {
      userId: "ada",
      placeLabels: { "desktop:desk-7": "Mac de Ada" },
      desktops: [],
      currentDesktopId: null,
    };
    const place = projectPlace(THREAD, { project: { place: { where: "this_computer", device: "desk-7" } } }, context);
    // A machine this device cannot place: the person's label names it,
    // known (they named it) but not the bridge's device; never its id.
    expect(place).toEqual({ kind: "local", name: "Mac de Ada", known: true, folder: null, deviceKnown: false });
    expect(JSON.stringify(place)).not.toContain("desk-7");
  });

  it("reads a project on a computer the device knows through the bridge as local", () => {
    const context: ProjectPlaceContext = {
      userId: "ada",
      placeLabels: {},
      desktops: [{ id: "desk-1", name: "Mac de Ada" }],
      currentDesktopId: "desk-1",
    };
    const place = projectPlace(THREAD, { project: { place: { where: "this_computer", device: "desk-1" } } }, context);
    expect(place).toMatchObject({ kind: "local", name: "Mac de Ada", known: true, deviceKnown: true });
  });

  it("shows a project of another person's bot as elsewhere, with no name and no path", () => {
    const place = projectPlace(
      THREAD,
      { computer: "local", cwd: "/Users/bo/projets/secret", host: { kind: "machine", userId: "bo", deviceId: "desk-b" }, project: { place: { where: "this_computer", folder: "/Users/bo/projets/secret" } } },
      CLOUD_CONTEXT,
    );
    expect(place.kind).toBe("elsewhere");
    expect(place.folder).toBe(null);
    expect(JSON.stringify(place)).not.toContain("bo");
  });
});

describe("projectFolderPlaces", () => {
  const ADA: ProjectPlaceContext = { userId: "ada", placeLabels: {}, desktops: [], currentDesktopId: null };

  it("counts each place a folder's conversations live in", () => {
    const bots = {
      nimbusCloud: { computer: "cloud" as const },
      nimbusLocal: { computer: "local" as const },
    };
    const folders = projectFolderPlaces(
      [
        { projectId: "nimbus", surface: "cloud" },
        { projectId: "nimbus", surface: "cloud" },
        { projectId: "nimbus", surface: "cloud" },
        { projectId: "nimbus", surface: "local" },
        { projectId: "nimbus", surface: "local" },
      ],
      (thread) => thread.surface === "cloud" ? bots.nimbusCloud : bots.nimbusLocal,
      ADA,
    );
    expect(folders).toHaveLength(1);
    expect(folders[0].projectId).toBe("nimbus");
    expect(folders[0].several).toBe(true);
    expect(folders[0].places.map((entry) => [entry.place.kind, entry.count])).toEqual([["cloud", 3], ["local", 2]]);
  });

  it("stays single when a folder lives in one place only", () => {
    const folders = projectFolderPlaces(
      [{ projectId: "nimbus" }, { projectId: "nimbus" }],
      () => ({ computer: "local" as const }),
      ADA,
    );
    expect(folders[0].several).toBe(false);
    expect(folders[0].places).toHaveLength(1);
    expect(folders[0].places[0].count).toBe(2);
  });

  it("skips threads with no folder and produces nothing for an empty one", () => {
    const folders = projectFolderPlaces(
      [{ projectId: undefined }, { projectId: "" }, { projectId: null }, { projectId: "  " }],
      () => ({ computer: "cloud" as const }),
      ADA,
    );
    expect(folders).toEqual([]);
  });

  it("never leaks an id through a folder's place entries", () => {
    const context: ProjectPlaceContext = {
      userId: "ada",
      placeLabels: {},
      desktops: [],
      currentDesktopId: null,
    };
    const folders = projectFolderPlaces(
      [{ projectId: "nimbus", surface: "local" }],
      () => ({ computer: "local" as const, host: { kind: "machine" as const, userId: "bo", deviceId: "desk-secret" } }),
      context,
    );
    const dumped = JSON.stringify(folders);
    expect(dumped).not.toContain("desk-secret");
    expect(dumped).not.toContain("bo");
  });
});