import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PhoneSetupFlowView, type CompanionState, type PhoneSetupController } from "./PhoneSetupFlow";

// Linux with ufw on and its default "deny incoming": the phone's connection to the device port is dropped, and the
// phone can only say it couldn't reach the computer.
const state: CompanionState = {
  enabled: true,
  keepAwake: false,
  port: 8810,
  devices: [],
  pairing: { code: "123456", token: `sgx_pair_${"a".repeat(43)}`, expiresAt: Date.now() + 120_000 },
  lan: "192.168.1.40",
  hostFirewall: "ufw",
};

const noop = () => {};
const controller = (over: Partial<PhoneSetupController>): PhoneSetupController => ({
  state,
  account: null,
  phase: "qr",
  email: "",
  code: "",
  codeSent: false,
  busy: false,
  accountBusy: false,
  error: null,
  accountError: null,
  pairingLink: "sagax://pair?address=192.168.1.40%3A8810",
  secondsLeft: 120,
  address: "192.168.1.40",
  pairingPort: 8810,
  addressText: "192.168.1.40:8810",
  hostedReady: false,
  localFallback: true,
  tailscaleFallback: false,
  tailscaleAvailable: false,
  pairingExpired: false,
  setupTimedOut: false,
  setEmail: noop,
  setCode: noop,
  changeEmail: noop,
  start: noop,
  useLocal: noop,
  useTailscale: noop,
  refreshTailscale: noop,
  requestCode: noop,
  verifyCode: noop,
  retryAccount: noop,
  cancel: noop,
  refreshCode: noop,
  finish: noop,
  skip: noop,
  act: async () => {},
  accountAct: async () => {},
  ...over,
});

const render = (over: Partial<PhoneSetupController>) =>
  renderToStaticMarkup(createElement(PhoneSetupFlowView, { controller: controller(over), variant: "settings" }));

describe("the pairing panel when ufw likely drops the phone", () => {
  it("says so and gives the exact command for the device port", () => {
    const html = render({});
    expect(html).toContain("data-host-firewall");
    expect(html).toContain("This computer&#x27;s firewall (ufw) may block your phone on Wi-Fi.");
    expect(html).toContain("secure HTTPS access");
    expect(html).toContain("sudo ufw allow 8810/tcp");
  });

  it("says nothing when ufw lets it in, the QR is hosted or the code expired", () => {
    for (const over of [{ state: { ...state, hostFirewall: undefined } }, { localFallback: false }, { pairingExpired: true }]) {
      expect(render(over)).not.toContain("data-host-firewall");
    }
  });

  it("still shows the Windows Public-network note through the same panel", () => {
    const html = render({ state: { ...state, hostFirewall: undefined, publicNetwork: "Wi-Fi" } });
    expect(html).toContain("set to Public");
    expect(html).not.toContain("data-host-firewall");
  });
});
