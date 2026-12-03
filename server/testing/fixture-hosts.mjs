// Test-only prelude: a test that starts its fixture server with
// `--import` of this file and SAGAX_TEST_FIXTURE_HOSTS (comma-separated host
// names) has each name resolve to this machine inside that server, so it can
// serve a cloud provider from a loopback port under a remote host name: the
// server then reads it as that provider, never as a server on this network
// (server/drivers/openai-compat.ts onThisNetwork). Only reserved `.test`
// names are taken, so a real host is never shadowed.
import dns from "node:dns";

const hosts = new Set((process.env.SAGAX_TEST_FIXTURE_HOSTS ?? "").split(",")
  .map((name) => name.trim().toLowerCase()).filter((name) => /^[a-z0-9.-]+\.test$/.test(name)));
const LOOPBACK = { address: "127.0.0.1", family: 4 };
const mapped = (hostname) => typeof hostname === "string" && hosts.has(hostname.toLowerCase());

if (hosts.size) {
  const lookup = dns.lookup;
  dns.lookup = function (hostname, options, callback) {
    if (typeof options === "function") { callback = options; options = undefined; }
    if (!mapped(hostname)) return options === undefined ? lookup.call(this, hostname, callback) : lookup.call(this, hostname, options, callback);
    const all = typeof options === "object" && options?.all === true;
    process.nextTick(() => (all ? callback(null, [LOOPBACK]) : callback(null, LOOPBACK.address, LOOPBACK.family)));
    return {};
  };
  const promised = dns.promises.lookup;
  dns.promises.lookup = function (hostname, options) {
    if (!mapped(hostname)) return promised.call(this, hostname, options);
    return Promise.resolve(typeof options === "object" && options?.all === true ? [LOOPBACK] : LOOPBACK);
  };
}
