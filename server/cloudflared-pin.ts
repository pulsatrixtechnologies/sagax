// The cloudflared connector version this release pins (#3655).
//
// Its own module because two very different readers need this one string and
// nothing else, with no side effect: the headless server re-checks a staged
// binary against it (server/tunnel.ts) and the staging script downloads and
// verifies it (scripts/prepare-cloudflared.mjs). The server must not import
// that script: it runs itself when executed directly, and a packaged app or
// image ships only what scripts/bundle-server.mjs inlines, so an import out of
// the server tree is a startup stop waiting for the next release (0.8.177).
//
// Change the version here only; the release asset digests live with the
// download that verifies them and have to move with this line.
export const CLOUDFLARED_VERSION = "2026.10.3";
