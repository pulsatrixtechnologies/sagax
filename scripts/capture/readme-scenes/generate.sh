#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
for tool in pyftsubset fonttools; do command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }; done
export TZ=UTC SAGAX_README_UI_PORT=5233 SAGAX_VERIFY_PORT_FROM=8960
SAGAX_SCENE_OUTPUT=$(mktemp -d)
export SAGAX_SCENE_OUTPUT
echo "Proofs and fixture logs in $SAGAX_SCENE_OUTPUT"
fixture=
stop_fixture() {
  if [[ -n "$fixture" ]]; then
    kill -TERM "$fixture" 2>/dev/null || true
    wait "$fixture" || true
    fixture=
  fi
}
trap stop_fixture EXIT
trap 'exit 130' INT TERM
for theme in dark light; do
  log="$SAGAX_SCENE_OUTPUT/fixture.log"
  : > "$log"
  node --experimental-strip-types scripts/readme-shots-fixture.ts > "$log" &
  fixture=$!
  for ((i=0; i<100; i++)); do
    grep -q '{"appUrl"' "$log" && break
    kill -0 "$fixture"
    sleep 3
  done
  grep -q '{"appUrl"' "$log" || { echo "Fixture startup timed out" >&2; exit 1; }
  # The approval expires, so capture it first on a fresh fixture.
  for scene in approve chat group routine looks point; do
    node --experimental-strip-types scripts/capture/readme-scenes/scenes.mjs "$scene" "$theme"
  done
  stop_fixture
done
cp "$SAGAX_SCENE_OUTPUT"/scenes/*.svg docs/readme/
