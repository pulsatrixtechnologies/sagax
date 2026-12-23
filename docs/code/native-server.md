# Native server package

Use a clean checkout with locked dependencies and a standalone Node 24
distribution including its LICENSE. Build on the target. The manual Native
server smoke workflow covers Darwin arm64, glibc Linux x64 and arm64, and
Windows x64. With a Bash shell run

```sh
pnpm build:server
pnpm build:companion
pnpm exec vite build
node scripts/build-native-server.mjs
node scripts/smoke-native-server.mjs release/native/sagax-server-*.tar.gz
```

The output is sagax-server-VERSION-PLATFORM-ARCH.tar.gz using Node platform
and architecture names. The feed maps darwin to macos, win32 to windows,
arm64 to aarch64 and x64 to x86_64. Signing and feed publication are separate.

Extract into an empty version directory. The generated product.toml follows
Companion v1. Launch binary with args there, keep stdin open and set
COMPANION_DATA to an absolute writable directory outside the package.
Closing stdin requests a graceful stop. The app and webhook default to
IPv4 loopback ports 8799 and 8800. The supervisor checks the release at
/api/health, the live SQLite canary at /api/ready and the workspace
maintenance idle check at /api/busy. A failed probe defers the update.
journal_failed_writes counts failed SQLite probe writes in this process.

For offline copies, use export or restore instead of args and append the
absolute archive path as a separate argument. Keep the same data environment.
The bundled companion directory holds the pairing sidecar. It stays stopped
until separately configured. Engines and the browser are external. Linux
installers must match the browser path in browser.apparmor.
