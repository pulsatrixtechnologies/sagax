import { expect, it } from "vitest";

import { desktopMutationCapabilities } from "./desktop-mutation-capabilities.ts";

const type = "openmausbot:desktop-mutation-token";
const token = "a".repeat(43);
const companionToken = "b".repeat(43);

it("takes the owner and relay capability pair the desktop app sends", () => {
  expect(desktopMutationCapabilities({ type, token, companionToken })).toEqual({ token, companionToken });
});

it("refuses a half pair, whatever it is missing", () => {
  expect(desktopMutationCapabilities({ type, token })).toBeNull();
  expect(desktopMutationCapabilities({ type, companionToken })).toBeNull();
  expect(desktopMutationCapabilities({ type })).toBeNull();
});

it("refuses a capability that is not the one the app sends", () => {
  expect(desktopMutationCapabilities({ type, token, companionToken: "short" })).toBeNull();
  expect(desktopMutationCapabilities({ type, token: token.slice(0, 42), companionToken })).toBeNull();
  expect(desktopMutationCapabilities({ type, token: `${token}~`, companionToken })).toBeNull();
  expect(desktopMutationCapabilities({ type: "other", token, companionToken })).toBeNull();
  for (const nothing of [null, undefined, "not an object", []]) expect(desktopMutationCapabilities(nothing)).toBeNull();
});
