# Offline native package preparation

This is the first stage only. The launcher uses the Go standard library and
needs no installed runtime. Run `go test -v main.go main_test.go` here for
checkpoint failures and `sh simulate.sh` on a Unix development host for the
executable test. The simulation builds a disposable launcher with a synthetic
archive pin. Never distribute that launcher.

## Release boundary

The server package from scripts/build-npm-package.mjs needs Node 24+ and
native dependencies. Assemble those for the target alongside the server
before pinning the final archive. Verify release workflow provenance and
digest on the builder. The existing install.sh path stays independent.

The builder must set `-ldflags "-X main.packageSHA256=$pin"` with the
lowercase SHA-256 of the authenticated payload and sign the launcher for
the target platform. Ship the archive beside the executable as `bundle.tgz`.
The compiled pin checks integrity only. Platform signing, distribution and
the prepared device link are pending. Do not trust a pin supplied by a user
or a sidecar file.

## Prerequisite handoff

Under the user's configuration directory, SagaxServer/installer/pending
reserves verified.tgz and ready. Each file is linked into place only after
verification on a filesystem supporting hard links. An interruption may
leave an unused .stage-* file. A conflicting package requires resolution
by the subsequent adoption or update flow. A matching copy resumes offline.

The next stage must check the launcher exit status and verify the bytes it
consumes against the trusted pin. The ready file contains the pin and a
newline for correlation only. It may survive a later integrity failure.
No service, database, network listener or unpacking runs here.
