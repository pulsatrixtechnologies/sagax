import { BlockList } from "node:net";
import { describe, expect, it } from "vitest";

import { addressClass, allowList, browserEgressConfigSchema, namesThisMachine, parseAllowEntry, REFUSAL_TEXT, refusalFor, refusalText, refusedAddress, type EgressHost, type EgressRules } from "./policy.ts";

// A public address this machine holds, and its LAN address.
const own = new BlockList();
own.addAddress("198.51.100.7", "ipv4");
own.addAddress("192.168.1.5", "ipv4");

const rules = (host: EgressHost, over: Partial<EgressRules> = {}): EgressRules => ({
  host,
  ownPort: (port) => port === 8799,
  botPort: async (port) => port === 3000,
  localNetwork: true,
  allowed: () => false,
  ...over,
});

const decide = (host: EgressHost, target: string, addresses: string[], over: Partial<EgressRules> = {}) => {
  const [name, port] = target.split(/:(?=\d+$)/);
  return refusalFor({ host: name!, port: Number(port) }, addresses.map((address) => ({ address })), rules(host, over), own);
};

describe("address classes", () => {
  it.each([
    ["93.184.215.14", "public"],
    ["2606:2800:21f:cb07:6820:80da:af6b:8b2c", "public"],
    ["127.0.0.1", "loopback"],
    ["127.5.6.7", "loopback"],
    ["::1", "loopback"],
    ["::ffff:7f00:1", "loopback"],
    ["::ffff:127.0.0.1", "loopback"],
    ["0.0.0.0", "reserved"],
    ["::", "reserved"],
    ["::7f00:1", "reserved"],
    ["198.18.0.1", "reserved"],
    ["224.0.0.251", "reserved"],
    ["255.255.255.255", "reserved"],
    ["ff02::1", "reserved"],
    ["2001::1", "reserved"],
    ["64:ff9b:1::1", "reserved"],
    ["169.254.169.254", "metadata"],
    ["fd00:ec2::254", "metadata"],
    ["100.100.100.200", "metadata"],
    ["168.63.129.16", "metadata"],
    ["169.254.1.1", "link-local"],
    ["fe80::1", "link-local"],
    ["fe80::1%en0", "link-local"],
    ["10.1.2.3", "private"],
    ["172.16.0.1", "private"],
    ["192.168.0.1", "private"],
    ["100.64.0.7", "private"],
    ["fd12:3456::1", "private"],
    ["fdaa::1", "private"],
    ["::ffff:10.0.0.1", "private"],
    ["198.51.100.7", "this-machine"],
    ["::ffff:c633:6407", "this-machine"],
    ["192.168.1.5", "this-machine"],
    // NAT64 and 6to4 stand for the IPv4 address they carry; a public one stays public.
    ["64:ff9b::7f00:1", "loopback"],
    ["64:ff9b::a00:1", "private"],
    ["64:ff9b::5db8:d70e", "public"],
    ["2002:7f00:1::1", "loopback"],
    ["2002:a9fe:a9fe::1", "metadata"],
    ["not an address", "reserved"],
  ])("%s is %s", (address, expected) => {
    expect(addressClass(address, own)).toBe(expected);
  });
});

describe("what each host lets a bot's browser reach", () => {
  it("lets every host reach the public internet", async () => {
    for (const host of ["desktop", "server", "cloud"] as const) {
      expect(await decide(host, "example.com:443", ["93.184.215.14", "2606:2800:21f:cb07:6820:80da:af6b:8b2c"])).toBeNull();
    }
  });

  it("never reaches upstream's own ports, on loopback or on this machine's own addresses", async () => {
    for (const host of ["desktop", "server", "cloud"] as const) {
      for (const [target, address] of [["127.0.0.1:8799", "127.0.0.1"], ["localhost:8799", "::1"], ["::ffff:7f00:1:8799", "::ffff:7f00:1"], ["192.168.1.5:8799", "192.168.1.5"], ["198.51.100.7:8799", "198.51.100.7"]]) {
        expect(await decide(host, target!, [address!], { allowed: () => true, botPort: async () => true }), `${host} ${target}`).toBe("omb");
      }
    }
  });

  it("never reaches cloud metadata, link-local or reserved addresses, whatever the allow-list says", async () => {
    for (const host of ["desktop", "server", "cloud"] as const) {
      const open = { allowed: () => true, localNetwork: true };
      expect(await decide(host, "169.254.169.254:80", ["169.254.169.254"], open)).toBe("metadata");
      expect(await decide(host, "metadata.google.internal:80", ["169.254.169.254"], open)).toBe("metadata");
      expect(await decide(host, "fd00:ec2::254:80", ["fd00:ec2::254"], open)).toBe("metadata");
      expect(await decide(host, "100.100.100.200:80", ["100.100.100.200"], open)).toBe("metadata");
      expect(await decide(host, "printer:631", ["169.254.7.7"], open)).toBe("link-local");
      expect(await decide(host, "0.0.0.0:8080", ["0.0.0.0"], open)).toBe("reserved");
      expect(await decide(host, "224.0.0.1:80", ["224.0.0.1"], open)).toBe("reserved");
    }
  });

  it("lets the desktop reach dev servers on this machine by name or address, never through a public name", async () => {
    expect(await decide("desktop", "localhost:5173", ["127.0.0.1", "::1"])).toBeNull();
    expect(await decide("desktop", "app.localhost:5173", ["127.0.0.1"])).toBeNull();
    expect(await decide("desktop", "127.0.0.1:3000", ["127.0.0.1"])).toBeNull();
    expect(await decide("desktop", "192.168.1.5:3000", ["192.168.1.5"])).toBeNull();
    expect(await decide("desktop", "rebind.example:3000", ["127.0.0.1"])).toBe("rebinding");
    expect(await decide("desktop", "rebind.example:3000", ["93.184.215.14", "127.0.0.1"])).toBe("rebinding");
  });

  it("lets the desktop reach the local network unless the person turned it off", async () => {
    expect(await decide("desktop", "nas.local:443", ["192.168.1.20"])).toBeNull();
    expect(await decide("desktop", "[fd12::5]:443", ["fd12::5"])).toBeNull();
    expect(await decide("desktop", "nas.local:443", ["192.168.1.20"], { localNetwork: false })).toBe("local-network");
  });

  it("lets a server reach only the loopback ports a bot's own processes opened, or that an admin allowed", async () => {
    expect(await decide("server", "localhost:3000", ["127.0.0.1"])).toBeNull();
    expect(await decide("server", "localhost:3001", ["127.0.0.1"])).toBe("this-computer");
    expect(await decide("server", "127.0.0.1:9000", ["127.0.0.1"], { allowed: (address, port) => address === "127.0.0.1" && port === 9000 })).toBeNull();
    expect(await decide("cloud", "localhost:3000", ["127.0.0.1"])).toBeNull();
    expect(await decide("cloud", "localhost:9000", ["127.0.0.1"], { allowed: () => true })).toBe("this-computer");
  });

  it("keeps a server off the local network unless an admin allowed it, and Cloud off it always", async () => {
    expect(await decide("server", "nas:443", ["10.0.0.20"])).toBe("local-network");
    expect(await decide("server", "nas:443", ["10.0.0.20"], { allowed: (address) => address === "10.0.0.20" })).toBeNull();
    for (const address of ["10.0.0.20", "172.20.0.2", "192.168.0.10", "100.64.1.1", "fdaa:0:1::3", "fd12::1"]) {
      expect(await decide("cloud", `peer:443`, [address], { allowed: () => true, localNetwork: true }), address).toBe("local-network");
    }
  });

  it("keeps our own ports shut inside an allow entry that covers a private range, and opens the rest of it", async () => {
    // A container's host gateway: this machine under an address none of its own interfaces holds.
    const entry = { allowed: () => true, localNetwork: false };
    expect(await decide("server", "172.18.0.1:8799", ["172.18.0.1"], entry)).toBe("omb");
    expect(await decide("server", "gateway.internal:8799", ["93.184.215.14", "172.18.0.1"], entry)).toBe("omb");
    expect(await decide("server", "172.18.0.1:5432", ["172.18.0.1"], entry)).toBeNull();
    // Without an entry the range stays what it was: the local network, refused as such.
    expect(await decide("server", "172.18.0.1:8799", ["172.18.0.1"])).toBe("local-network");
    // The desktop's local network switch is the person's own and is unchanged.
    expect(await decide("desktop", "nas.local:8799", ["192.168.1.20"])).toBeNull();
  });

  // A private address is not this machine as far as Sagax can tell, so what the person named there is another
  // machine's service, whatever its port number: only a bare range keeps the numbers of our own listeners shut.
  it("opens a host or a port the person named in the allow list, even on a number one of our own listeners uses", async () => {
    const list = (...entries: string[]) => ({ allowed: allowList(entries), named: allowList(entries, { named: true }), localNetwork: false });
    // A host the person added themselves, with or without the port.
    expect(await decide("server", "10.0.0.5:8799", ["10.0.0.5"], list("10.0.0.5"))).toBeNull();
    expect(await decide("server", "10.0.0.5:8799", ["10.0.0.5"], list("10.0.0.5:8799"))).toBeNull();
    expect(await decide("server", "[fd12::5]:8799", ["fd12::5"], list("fd12::5"))).toBeNull();
    expect(await decide("server", "nas.internal:8799", ["10.0.0.5"], list("192.168.1.0/24", "10.0.0.5"))).toBeNull();
    // A range the person opened on that very port.
    expect(await decide("server", "10.0.0.5:8799", ["10.0.0.5"], list("10.0.0.0/24:8799"))).toBeNull();
    // A bare range: our own numbers stay shut (it may cover this machine under an address it does not hold), the rest opens.
    expect(await decide("server", "172.18.0.1:8799", ["172.18.0.1"], list("172.18.0.0/16"))).toBe("omb");
    expect(await decide("server", "172.18.0.1:5432", ["172.18.0.1"], list("172.18.0.0/16"))).toBeNull();
    expect(await decide("server", "172.18.0.1:8799", ["172.18.0.1"], list("172.18.0.0/16", "10.0.0.5", "172.18.0.0/16:5432"))).toBe("omb");
    // Naming a host opens that host only, and never this machine's own addresses or loopback on our ports.
    expect(await decide("server", "10.0.0.6:8799", ["10.0.0.6"], list("10.0.0.5"))).toBe("local-network");
    expect(await decide("server", "192.168.1.5:8799", ["192.168.1.5"], list("192.168.1.5:8799"))).toBe("omb");
    expect(await decide("server", "127.0.0.1:8799", ["127.0.0.1"], list("127.0.0.1:8799"))).toBe("omb");
  });

  it("tells an entry that names an address or a port from a bare range", () => {
    const named = allowList(["192.168.1.0/24", "10.0.0.5", "10.1.0.0/16:8080", "[fd12::1]:443", "fd13::/48"], { named: true });
    expect(named("10.0.0.5", 8799)).toBe(true);
    expect(named("10.1.2.3", 8080)).toBe(true);
    expect(named("10.1.2.3", 8081)).toBe(false);
    expect(named("fd12::1", 443)).toBe(true);
    expect(named("192.168.1.7", 80)).toBe(false);
    expect(named("fd13::7", 80)).toBe(false);
  });

  it("refuses when any address a name resolves to is refused", async () => {
    expect(await decide("cloud", "mixed.example:443", ["93.184.215.14", "10.0.0.1"])).toBe("local-network");
  });
});

describe("browserEngine.egress.allow", () => {
  it("parses addresses and ranges with an optional port", () => {
    expect(parseAllowEntry("10.0.0.5")).toEqual({ network: "10.0.0.5", prefix: 32, port: null });
    expect(parseAllowEntry("192.168.1.0/24")).toEqual({ network: "192.168.1.0", prefix: 24, port: null });
    expect(parseAllowEntry("10.0.0.5:8080")).toEqual({ network: "10.0.0.5", prefix: 32, port: 8080 });
    expect(parseAllowEntry("10.0.0.0/8:443")).toEqual({ network: "10.0.0.0", prefix: 8, port: 443 });
    expect(parseAllowEntry("fd12::1")).toEqual({ network: "fd12::1", prefix: 128, port: null });
    expect(parseAllowEntry("fd12::/48")).toEqual({ network: "fd12::", prefix: 48, port: null });
    expect(parseAllowEntry("[fd12::1]:443")).toEqual({ network: "fd12::1", prefix: 128, port: 443 });
    expect(parseAllowEntry("[fd12::]/48:443")).toEqual({ network: "fd12::", prefix: 48, port: 443 });
    for (const bad of ["nas.local", "10.0.0.5:0", "10.0.0.5:70000", "10.0.0.0/33", "fd12::/129", "", "10.0.0.5:", "[fd12::1]"+"x"]) {
      expect(parseAllowEntry(bad), bad).toBeNull();
    }
  });

  it("matches only the listed addresses and ports", () => {
    const allowed = allowList(["192.168.1.0/24", "10.0.0.5:8080", "[fd12::1]:443"]);
    expect(allowed("192.168.1.77", 80)).toBe(true);
    expect(allowed("::ffff:192.168.1.77", 80)).toBe(true);
    expect(allowed("192.168.2.1", 80)).toBe(false);
    expect(allowed("10.0.0.5", 8080)).toBe(true);
    expect(allowed("10.0.0.5", 8081)).toBe(false);
    expect(allowed("fd12::1", 443)).toBe(true);
    expect(allowed("fd12::1", 80)).toBe(false);
    expect(allowList(undefined)("10.0.0.5", 80)).toBe(false);
  });

  it("lets an entry for one loopback address cover the other on the same port only", async () => {
    const v4 = allowList(["127.0.0.1:4321"]);
    expect(v4("127.0.0.1", 4321)).toBe(true);
    expect(v4("::1", 4321)).toBe(true);
    expect(v4("::1", 4322)).toBe(false);
    expect(v4("127.0.0.2", 4321)).toBe(false);
    expect(allowList(["[::1]:4321"])("127.0.0.1", 4321)).toBe(true);
    expect(allowList(["[::1]:4321"])("127.0.0.1", 4322)).toBe(false);
    expect(allowList(["127.0.0.0/8"])("::1", 80)).toBe(false);
    expect(allowList(["10.0.0.5:4321"])("::1", 4321)).toBe(false);
    expect(allowList(["127.0.0.1"])("::1", 4321)).toBe(false);
    expect(allowList(["::1"])("127.0.0.1", 4321)).toBe(false);
    // `localhost` resolves to both, so the page opens with only the IPv4 entry configured.
    expect(await decide("server", "localhost:4321", ["127.0.0.1", "::1"], { allowed: v4 })).toBeNull();
    expect(await decide("server", "localhost:4322", ["127.0.0.1", "::1"], { allowed: v4 })).toBe("this-computer");
  });

  it("refuses a config entry it cannot read", () => {
    expect(browserEgressConfigSchema.safeParse({ allow: ["10.0.0.0/8"], localNetwork: false }).success).toBe(true);
    expect(browserEgressConfigSchema.safeParse({ allow: ["nas.local"] }).success).toBe(false);
  });
});

describe("names that mean this machine", () => {
  it("are address literals and localhost names", () => {
    for (const host of ["127.0.0.1", "::1", "10.0.0.5", "localhost", "LOCALHOST", "localhost.", "app.localhost", "a.b.localhost."]) expect(namesThisMachine(host), host).toBe(true);
    for (const host of ["example.com", "localhost.example.com", "mylocalhost", "localtest.me"]) expect(namesThisMachine(host), host).toBe(false);
  });
});

describe("refusalText", () => {
  const plain = REFUSAL_TEXT.reserved;
  const hinted = refusalText("reserved", "198.18.0.1");
  // Every form of an address in 198.18.0.0/15: its edges, IPv4-mapped, NAT64 and 6to4, with a zone.
  const inside = [
    "198.18.0.0", "198.18.0.1", "198.19.255.255", "::ffff:198.18.0.1", "::ffff:c612:1", "::ffff:198.19.255.255",
    "64:ff9b::198.18.0.1", "64:ff9b::c613:ffff", "2002:c612:1::1", "2002:c613:ffff::1", "2002:c612:1::1%en0",
  ];
  // The addresses next to the range, in the same forms, and other reserved ones.
  const outside = [
    "198.17.255.255", "198.20.0.0", "::ffff:198.17.255.255", "::ffff:198.20.0.0", "64:ff9b::198.17.255.255",
    "64:ff9b::198.20.0.0", "2002:c611:ffff::1", "2002:c614:0::1", "224.0.0.251", "255.255.255.255", "0.0.0.0",
    "ff02::1", "2001::1", "64:ff9b:1::1", "64:ff9b:1::198.18.0.1",
  ];

  it("names the range and the resolver to fix for a name in 198.18.0.0/15, without claiming the site did not publish it", () => {
    expect(hinted).not.toBe(plain);
    for (const words of ["198.18.0.0/15", "Fake-IP DNS resolver", "VPN", "Docker container", "may come from that resolver, or the name may publish it", "fix the resolver", "check what the name resolves to"]) {
      expect(hinted, words).toContain(words);
    }
    expect(hinted).not.toContain("not from the site");
    expect(hinted).not.toMatch(/class|allow|turn off|disable/i);
    for (const address of inside) expect(refusalText("reserved", address), address).toBe(hinted);
  });

  it("skips the resolver-or-site hint when the target is the address itself", () => {
    const literal = refusalText("reserved", "198.18.0.1", { literal: true });
    expect(literal).toContain("198.18.0.0/15");
    expect(literal).toContain("Fake-IP DNS resolver");
    expect(literal).not.toContain("may come from that resolver");
    expect(literal).not.toContain("not from the site");
    expect(literal).not.toContain("the name may publish");
    expect(literal).not.toContain("fix the resolver");
    for (const address of inside) expect(refusalText("reserved", address, { literal: true }), address).toBe(literal);
    const withList = refusalText("reserved", "198.18.0.1", { literal: true, allowList: true });
    expect(withList.startsWith(literal)).toBe(true);
    expect(withList.slice(literal.length)).toBe("; an entry in browserEngine.egress.allow, the browser's allow-list, does not open this range");
    expect(refusalText("reserved", "198.18.0.1", { literal: false })).toBe(hinted);
  });

  it("speaks of the allow-list only for a caller that has one, and never says to open it", () => {
    const withList = refusalText("reserved", "198.18.0.1", { allowList: true });
    expect(withList.startsWith(hinted)).toBe(true);
    expect(withList.slice(hinted.length)).toBe("; an entry in browserEngine.egress.allow, the browser's allow-list, does not open this range");
    expect(refusalText("reserved", "198.18.0.1", { allowList: false })).toBe(hinted);
    expect(refusalText("reserved", "224.0.0.251", { allowList: true })).toBe(plain);
  });

  it("keeps the text static: the address picks the wording and is never part of it", () => {
    for (const address of inside) {
      for (const text of [refusalText("reserved", address), refusalText("reserved", address, { allowList: true }), refusalText("reserved", address, { literal: true }), refusalText("reserved", address, { literal: true, allowList: true })]) {
        expect(text.replace("198.18.0.0/15", ""), address).not.toMatch(/\d+\.\d+\.\d+\.\d+|[0-9a-f]*:[0-9a-f:]+/i);
      }
    }
  });

  it("keeps the current text for every address outside the range", () => {
    for (const address of outside) {
      expect(refusalText("reserved", address), address).toBe(plain);
      expect(refusalText("reserved", address, { allowList: true }), address).toBe(plain);
    }
    expect(refusalText("reserved")).toBe(plain);
    expect(refusalText("metadata", "169.254.169.254")).toBe(REFUSAL_TEXT.metadata);
  });

  it("is unchanged for the other refusals, whatever the address", () => {
    for (const refusal of ["omb", "this-computer", "local-network", "link-local", "metadata", "rebinding"] as const) {
      for (const address of ["10.0.0.5", "198.18.0.1", undefined]) {
        expect(refusalText(refusal, address, { allowList: true }), refusal).toBe(REFUSAL_TEXT[refusal]);
      }
    }
  });

  it("does not throw on a malformed address, and gives it the plain text", () => {
    const malformed = ["", " ", "198.18", "198.18.0.256", "198.18.0.1/15", "198.18.0.1:443", "[198.18.0.1]", "example.com", "%", "%en0", "::ffff:198.18.0", "64:ff9b::198.18.0.999", "2002:zzzz::1", ":::", "198.18.0.1\n"];
    for (const address of malformed) expect(refusalText("reserved", address, { allowList: true }), JSON.stringify(address)).toBe(plain);
    for (const address of [undefined, null, 0, {}, []] as unknown as string[]) expect(refusalText("reserved", address)).toBe(plain);
  });

  // `RESERVED` refuses every reserved range and is the only list `addressClass` reads, so a wording change
  // cannot open or close an address. The wording list is only 198.18.0.0/15. The two copies stay for that split:
  // one list cannot both refuse every reserved range and explain only this one.
  it("keeps two copies of 198.18.0.0/15 so the wording list cannot change which addresses are refused", () => {
    for (const address of inside) {
      expect(addressClass(address, own), address).toBe("reserved");
      expect(refusalText("reserved", address), address).not.toBe(plain);
    }
    for (const address of ["198.17.255.255", "198.20.0.0", "::ffff:198.17.255.255", "::ffff:198.20.0.0", "64:ff9b::198.17.255.255", "64:ff9b::198.20.0.0", "2002:c611:ffff::1", "2002:c614:0::1"]) {
      expect(addressClass(address, own), address).toBe("public");
      expect(refusalText("reserved", address), address).toBe(plain);
    }
  });
});

describe("refusedAddress", () => {
  const list = (...addresses: string[]) => addresses.map((address) => ({ address }));

  it("is the first address of the refused class, which is where the decision stopped", async () => {
    const addresses = list("93.184.215.14", "2606:2800:21f:cb07:6820:80da:af6b:8b2c", "198.18.0.7", "224.0.0.251");
    expect(await decide("server", "example.com:443", addresses.map(({ address }) => address))).toBe("reserved");
    expect(refusedAddress("reserved", addresses, own)).toBe("198.18.0.7");
    expect(refusedAddress("reserved", list("224.0.0.251", "198.18.0.7"), own)).toBe("224.0.0.251");
    expect(refusedAddress("metadata", list("93.184.215.14", "169.254.169.254"), own)).toBe("169.254.169.254");
    expect(refusedAddress("link-local", list("fe80::1%en0"), own)).toBe("fe80::1%en0");
  });

  it("names none for a refusal that is not an address class, an unknown one, or no address", () => {
    for (const refusal of ["omb", "this-computer", "local-network", "rebinding", "error", "public", ""]) {
      expect(refusedAddress(refusal, list("10.0.0.5", "127.0.0.1", "198.18.0.7"), own), refusal).toBeUndefined();
    }
    expect(refusedAddress("reserved", [], own)).toBeUndefined();
    expect(refusedAddress("reserved", list("93.184.215.14"), own)).toBeUndefined();
  });
});
