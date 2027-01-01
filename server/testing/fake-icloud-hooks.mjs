// Loaded only by the icloud-calendar*.e2e.test.ts files via --import: inside that server,
// caldav.icloud.com is the test's own loopback server, so no test ever reaches
// Apple. Everything else, the pollers' guarded request included, is real.
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";

const HOST = "caldav.icloud.com";
const port = Number(process.env.SAGAX_TEST_ICLOUD_PORT);
if (!port) throw new Error("SAGAX_TEST_ICLOUD_PORT names the fake iCloud");

const lookup = dns.promises.lookup;
dns.promises.lookup = function (hostname, options) {
  // a public address: the guard refuses a private one before any request
  return hostname === HOST ? Promise.resolve([{ address: "17.0.0.1", family: 4 }]) : lookup.call(this, hostname, options);
};
const request = https.request;
https.request = function (url, options, callback) {
  if (!(url instanceof URL) || url.hostname !== HOST) return request.call(this, url, options, callback);
  return http.request({ host: "127.0.0.1", port, path: url.pathname, method: options.method, headers: options.headers }, callback);
};
syncBuiltinESMExports();
