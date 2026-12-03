/** What a `client` session may do: everything a person does for themselves
 * and their own bots (chat, rooms, cards, approvals, their vault, secrets,
 * computers, settings and accounts), each handler keeping it to the person.
 * A route not listed here needs `admin`; #4471: such a route must be named in
 * server/auth/admin-routes.ts with its reason, and route-scopes.test.ts fails
 * on a route of the server that is in neither list. Two client-allowed PATCH
 * routes carry a body filter in the handler (bot and room edits: display
 * fields only). Loopback holds both scopes.
 *
 * `owner: "bot"`: the request gate (server/request-pipeline/authenticate.ts)
 * lets a non-admin session through only on a bot it owns or may edit, for a
 * route whose handler does not check that itself. */
export type ClientFeature = "sharedComputers" | "orgPairing" | "orgDirectory" | "serverCatalogue";
export type ClientFeatures = Partial<Record<ClientFeature, boolean>>;
export interface ClientRoute { methods: readonly string[]; path: RegExp; feature?: ClientFeature; owner?: "bot" }
