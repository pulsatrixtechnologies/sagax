# Scope of the Apache License 2.0 in this repository

Everything written by Pulsatrix Technologies inc. in this repository is
under the PolyForm Noncommercial License 1.0.0 ([LICENSE](../LICENSE)) with
the Pulsatrix Additional Permission 1.0
([ADDITIONAL-PERMISSION.md](../ADDITIONAL-PERMISSION.md)). Two kinds of code
keep another license:

- **Lines that come from the original project** named in the repository's
  [NOTICE](../NOTICE) stay under the Apache License 2.0
  ([Apache-2.0.txt](Apache-2.0.txt)), wherever they are. The dated inventory
  below records the files that carried such lines. In each of them, lines
  written by Pulsatrix Technologies inc. are under the repository's license,
  and the lines from the original project keep the Apache License 2.0 and
  its notices. Apache License 2.0, section 4, lets Pulsatrix license its own
  modifications and the work as a whole under other terms while the original
  code keeps its license.
- **Third-party components** keep their own licenses, as
  [NOTICE](../NOTICE) and [`third_party/`](../third_party/) list them. That
  holds for a component kept in a file listed below too.

See [LICENSING.md](../LICENSING.md) for the map of the whole repository.

## How this list is made

This inventory records a `git blame` scan of the tracked text files of the
repository, with whitespace changes ignored. It counts the lines attributed
to commits in the earlier project's history. A binary file has no lines: it
is listed when it is, byte for byte, a file of that history. The
`third_party/` directory is left out. A path that the repository's term
scan does not let this file print is not listed by itself: its file is
counted in the entry of its closest directory ("files below").
[`scripts/license-scope.mjs`](../scripts/license-scope.mjs) writes the list;
the guard checks that every listed path exists and verifies the license
texts. A fresh scan is needed to confirm which files still contain those
lines.

The list is a dated record of what the scan found. Code from the original
project keeps the Apache License 2.0 where the scan does not see it too, for
example code carried over by hand after that history ends.

<!-- inventory:start (written by scripts/license-scope.mjs, do not edit by hand) -->

The first scan has not been written yet.

<!-- inventory:end -->
