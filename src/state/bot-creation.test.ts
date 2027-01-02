import { loadLocale, setLocale } from "@/lib/i18n";
import { catalogTemplates } from "@/lib/bot-catalog";
import { createElement, type Dispatch } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { botRole, roleProfilePatch } from "@/lib/bot-roles";
import { createBotWithRole, initialState, reducer, StoreProvider, useStore, type Action, type Bot } from "./store";

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const deferred = () => {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return { promise, resolve };
};
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

// Capture the real command handler without mounting live event effects.
function mount(request: typeof fetch) {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("window", {});
  let dispatch!: Dispatch<Action>;
  function Capture() { dispatch = useStore().dispatch; return null; }
  renderToStaticMarkup(createElement(StoreProvider, null, createElement(Capture)));
  return dispatch;
}
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("bot presets", () => {
  const bot = { id: "created", name: "Scout", messages: [] };

  it("keeps the creation language through the patch and later language changes", async () => {
    await loadLocale("fr");
    try {
      const role = botRole("research")!;
      const request = vi.fn().mockImplementationOnce(() => {
        setLocale("en");
        return { bot };
      }).mockImplementationOnce((_, init) => ({ bot: JSON.parse(init.body) }));
      const created = await createBotWithRole(role, request);
      const expected = { name: "Scout", title: "Recherche", description: expect.stringContaining("cite ses sources") };
      expect(JSON.parse(request.mock.calls[0]![1].body)).toMatchObject(expected);
      expect(created.bot).toMatchObject({ ...expected, soul: role.soul });
      expect(role.title).toBe("Researcher");
    } finally { setLocale("en"); }
  });


  it("creates a social video planner with distinct directions for both platforms", async () => {
    const template = catalogTemplates([]).find(entry => entry.id === "role:social-video");
    expect(template?.role).toBeDefined();
    expect(template?.category).toBe("marketing");
    const role = template!.role!;
    expect(role.apps).toEqual([]);
    const request = vi.fn().mockResolvedValueOnce({ bot }).mockResolvedValueOnce({ bot: roleProfilePatch(role) });
    const created = await createBotWithRole(role, request);
    expect(request).toHaveBeenCalledTimes(2);
    const { soul } = JSON.parse(request.mock.calls[1]![1].body);
    expect(created.bot.soul).toBe(soul);
    expect(soul).toMatch(/Instagram.*visual/i);
    expect(soul).toMatch(/Facebook.*context/i);
    expect(soul).toMatch(/each scene.*seconds.*caption/i);
    expect(soul).toMatch(/total duration/i);
    expect(soul).toMatch(/do not publish/i);
  });

  it("creates a prompt writer from the catalog preview without extra access", async () => {
    const template = catalogTemplates([]).find(entry => entry.id === "role:prompt-writer");
    expect(template?.role).toBeDefined();
    const role = template!.role!;
    expect(role.apps).toEqual([]);
    expect(template!.description).toMatch(/objective.*context.*format/i);
    expect(template!.soul).toMatch(/objective.*context.*format/is);

    const request = vi.fn().mockResolvedValueOnce({ bot }).mockResolvedValueOnce({ bot: roleProfilePatch(role) });
    const created = await createBotWithRole(role, request);
    expect(created.bot.soul).toBe(template!.soul);
    expect(request).toHaveBeenCalledTimes(2);
    expect(JSON.parse(request.mock.calls[0]![1].body)).toEqual({ name: role.name, title: role.title, description: role.description });
    expect(JSON.parse(request.mock.calls[1]![1].body)).toEqual(roleProfilePatch(role));
  });

  it("creates a blank bot with just one request", async () => {
    const request = vi.fn().mockResolvedValue({ bot });
    expect(await createBotWithRole(undefined, request)).toEqual({ bot });
    expect(request).toHaveBeenCalledExactlyOnceWith("/api/bots", { method: "POST" });
  });

  it("applies a preset only to the bot returned by creation", async () => {
    const role = botRole("research")!;
    const request = vi.fn().mockResolvedValueOnce({ bot }).mockResolvedValueOnce({ bot: { ...roleProfilePatch(role) } });
    const created = await createBotWithRole(role, request);
    expect(JSON.parse(request.mock.calls[0]![1].body)).toEqual({ name: role.name, title: role.title, description: role.description });
    expect(request).toHaveBeenLastCalledWith("/api/bots/created", { method: "PATCH", body: JSON.stringify(roleProfilePatch(role)) });
    expect(created.bot).toMatchObject({ id: "created", soul: role.soul, messages: [] });
  });

  it("creates directly in the selected team in the first POST", async () => {
    const request = vi.fn().mockResolvedValue({ bot: { ...bot, section: "Studio" } });
    const created = await createBotWithRole(undefined, request, undefined, "Studio");
    expect(request).toHaveBeenCalledExactlyOnceWith("/api/bots", { method: "POST", body: JSON.stringify({ section: "Studio" }) });
    expect(created.bot.section).toBe("Studio");
  });

  it("retains the already-created bot if its optional preset fails, without creating another", async () => {
    const request = vi.fn().mockResolvedValueOnce({ bot }).mockRejectedValueOnce(new Error("profile unavailable"));
    expect(await createBotWithRole(botRole("research"), request)).toEqual({ bot, profileError: "profile unavailable" });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("sends the settings a member's permissions open on the follow-up patch (#1076)", async () => {
    const request = vi.fn().mockResolvedValueOnce({ bot }).mockResolvedValueOnce({ bot: { approvalMode: "ask", proactiveMode: "off" } });
    const created = await createBotWithRole(undefined, request, undefined, undefined, { approvalMode: "ask", proactiveMode: "off" });
    expect(request).toHaveBeenLastCalledWith("/api/bots/created", { method: "PATCH", body: JSON.stringify({ approvalMode: "ask", proactiveMode: "off" }) });
    expect(created.bot).toMatchObject({ id: "created", approvalMode: "ask", proactiveMode: "off" });
  });

  it("sends the chosen name in the create so the greeting uses it (#2802)", async () => {
    const request = vi.fn().mockResolvedValueOnce({ bot }).mockResolvedValueOnce({ bot: { name: "Gaston" } });
    await createBotWithRole(undefined, request, undefined, undefined, { name: " Gaston ", color: "green" });
    expect(JSON.parse(request.mock.calls[0]![1].body)).toEqual({ name: "Gaston" });
    expect(request).toHaveBeenLastCalledWith("/api/bots/created", { method: "PATCH", body: JSON.stringify({ name: " Gaston ", color: "green" }) });
  });

  it("creates a restricted bot already restricted, in the one create request", async () => {
    const request = vi.fn().mockResolvedValue({ bot });
    await createBotWithRole(undefined, request, "admins");
    expect(request).toHaveBeenCalledExactlyOnceWith("/api/bots", { method: "POST", body: JSON.stringify({ visibility: "admins" }) });
    const role = botRole("research")!;
    const withRole = vi.fn().mockResolvedValueOnce({ bot }).mockResolvedValueOnce({ bot: { ...roleProfilePatch(role) } });
    await createBotWithRole(role, withRole, { people: ["ada@example.test"] });
    expect(JSON.parse(withRole.mock.calls[0]![1].body)).toEqual({ name: role.name, title: role.title, description: role.description, visibility: { people: ["ada@example.test"] } });
    // "everyone" is the default: nothing extra is sent
    const open = vi.fn().mockResolvedValue({ bot });
    await createBotWithRole(undefined, open, "everyone");
    expect(open).toHaveBeenCalledExactlyOnceWith("/api/bots", { method: "POST" });
  });

  it("does not apply a profile after failed creation", async () => {
    const request = vi.fn().mockRejectedValue(new Error("offline"));
    await expect(createBotWithRole(botRole("research"), request)).rejects.toThrow("offline");
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("shared bot creation guard", () => {
  const bot = { id: "created", name: "Scout", messages: [] };

  it.each([false, true])("blocks duplicates across dismissal through preset completion (profile failure: %s)", async (profileFails) => {
    const post = deferred();
    const profile = deferred();
    const request = vi.fn<typeof fetch>().mockReturnValueOnce(post.promise).mockReturnValueOnce(profile.promise).mockResolvedValue(response({ bot }));
    const dispatch = mount(request);
    const onCreated = vi.fn();
    const onError = vi.fn();
    dispatch({ type: "newBot", role: botRole("research"), onCreated, onError });
    dispatch({ type: "toggleNewBot", open: false });
    dispatch({ type: "toggleNewBot", open: true });
    dispatch({ type: "newBot" });
    expect(request).toHaveBeenCalledTimes(1);
    post.resolve(response({ bot }));
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    dispatch({ type: "newBot" });
    expect(request).toHaveBeenCalledTimes(2);
    profile.resolve(response(profileFails ? { error: "profile unavailable" } : { bot }, profileFails ? 500 : 200));
    await flush();
    expect(onCreated).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
    dispatch({ type: "newBot" });
    await flush();
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("releases the guard after POST failure so a fresh attempt can succeed", async () => {
    const request = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(response({ bot }));
    const dispatch = mount(request);
    const onError = vi.fn();
    const onCreated = vi.fn();
    dispatch({ type: "newBot", onError, onCreated });
    dispatch({ type: "newBot" });
    await flush();
    expect(request).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledWith("offline");
    expect(onCreated).not.toHaveBeenCalled();
    dispatch({ type: "newBot", onCreated });
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    expect(onCreated).toHaveBeenCalledOnce();
  });
});

describe("setup navigation", () => {
  it.each([false, true])("preserves the current selection only for nested team creation (%s)", preserveSelection => {
    const bot = { id: "created", name: "Scout", messages: [] } as unknown as Bot;
    const state = { ...initialState, activeView: "team-map" as const, selectedId: "existing" };
    const next = reducer(state, { type: "botAdded", bot, preserveSelection });
    expect(next.bots).toContain(bot);
    expect(next.activeView).toBe(preserveSelection ? "team-map" : "chat");
    expect(next.selectedId).toBe(preserveSelection ? "existing" : "created");
    expect(reducer(state, { type: "botAdded", bot })).toMatchObject({ activeView: "chat", selectedId: "created" });
  });

  it("keeps creation pending through close/reopen until the request settles", () => {
    const pending = reducer(initialState, { type: "botCreationPending", on: true });
    const closed = reducer(pending, { type: "toggleNewBot", open: false });
    const reopened = reducer(closed, { type: "toggleNewBot", open: true });
    // Lot 4: New bot is the creation view (botWizard), not newBotOpen.
    expect(reopened).toMatchObject({ botWizard: { botId: null }, newBotOpen: false, botCreationPending: true });
    expect(reducer(reopened, { type: "botCreationPending", on: false })).toMatchObject({ botWizard: { botId: null }, botCreationPending: false });
  });

  it("opens the creation view for a read-only person (note in place); Create still opens for others", () => {
    const readOnly = { ...initialState, config: { viewer: { operator: false, principalId: null, email: "", name: "", role: "member", canCreateBots: false, botsReadOnly: true } } } as unknown as typeof initialState;
    expect(reducer(readOnly, { type: "toggleNewBot", open: true }).botWizard).toEqual({ botId: null });
    expect(reducer(readOnly, { type: "toggleNewBot" }).botWizard).toEqual({ botId: null });
    expect(reducer(initialState, { type: "toggleNewBot", open: true }).botWizard).toEqual({ botId: null });
  });

  it("opens the creation view and closes competing overlays", () => {
    const start = { ...initialState, settingsOpen: true, appSettingsOpen: true, pluginsOpen: true, shortcutsOpen: true, computerOpen: true };
    const next = reducer(start, { type: "toggleNewBot", open: true });
    expect(next).toMatchObject({ botWizard: { botId: null }, newBotOpen: false, settingsOpen: false, appSettingsOpen: false, pluginsOpen: false, shortcutsOpen: false, computerOpen: true });
    expect(reducer(next, { type: "toggleNewBot", open: false })).toMatchObject({ botWizard: null, settingsOpen: false, pluginsOpen: false });
  });

  it("opens the requested Plugins surface once; a later plain open is the home (#3910)", () => {
    const next = reducer({ ...initialState, settingsOpen: true }, { type: "togglePlugins", open: true, surface: "mcp" });
    expect(next).toMatchObject({ pluginsOpen: true, pluginsSurface: "mcp", settingsOpen: false });
    // a change while open keeps the surface
    expect(reducer(next, { type: "togglePlugins", open: true, focusApps: ["x"] })).toMatchObject({ pluginsSurface: "mcp" });
    const closed = reducer(next, { type: "togglePlugins", open: false });
    expect(reducer(closed, { type: "togglePlugins", open: true })).toMatchObject({ pluginsSurface: "apps" });
    expect(reducer(closed, { type: "togglePlugins", open: true, botId: "bot-a" })).toMatchObject({ pluginsSurface: "apps", pluginsBotId: "bot-a" });
  });
});
