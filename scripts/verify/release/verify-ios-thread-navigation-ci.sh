#!/usr/bin/env bash
set -euo pipefail

# The default suite uses bundled offline fixtures. CI creates
# and deletes its own simulators; no phone is paired and no desktop data is
# opened.
cd "$(dirname "$0")/../../../ios"

# The classes asked for by hand, or the thread suite.
set -f
needs_fixture=false
only=()
for name in ${IOS_UI_TESTS:-ThreadNavigationUITests TranscriptPresentationUITests SwipeBackUITests RosterDensityUITests}; do
  if [[ ! "$name" =~ ^[A-Za-z0-9_]+(/[A-Za-z0-9_]+)?$ ]] || ! grep -rqE "class ${name%%/*}[: ]" UITests; then
    echo "Unknown UI test class: $name" >&2
    exit 1
  fi
  case "${name%%/*}" in CallUITests|ParityChatUITests) needs_fixture=true ;; esac
  only+=("-only-testing:SagaxUITests/$name")
done

runtime_id=$(xcrun simctl list runtimes -j | python3 -c '
import json, sys
runtimes = json.load(sys.stdin)["runtimes"]
available = [r for r in runtimes if r.get("isAvailable") and r.get("identifier", "").startswith("com.apple.CoreSimulator.SimRuntime.iOS")]
if not available: raise SystemExit("No available iOS simulator runtime")
available.sort(key=lambda r: tuple(int(part) for part in r["version"].split(".")))
print(available[-1]["identifier"])
')

device_type() {
  xcrun simctl list devicetypes -j | python3 -c '
import json, sys
kind = sys.argv[1]
types = json.load(sys.stdin)["devicetypes"]
preferred = "iPhone 17 Pro" if kind == "iphone" else "iPad Pro 13-inch (M5)"
matches = [t for t in types if t["name"] == preferred]
if not matches:
    matches = [t for t in types if t["name"].startswith("iPhone") and "Pro" in t["name"]] if kind == "iphone" else [t for t in types if t["name"].startswith("iPad Pro")]
if not matches: raise SystemExit("No available " + kind + " simulator type")
print(matches[-1]["identifier"])
' "$1"
}

created_ids=()
fixture_pid=
cleanup() {
  if [[ -n "$fixture_pid" ]]; then
    kill "$fixture_pid" 2>/dev/null || true
    wait "$fixture_pid" || true
  fi
  if (( ${#created_ids[@]} == 0 )); then return; fi
  for simulator_id in "${created_ids[@]}"; do
    xcrun simctl shutdown "$simulator_id" >/dev/null 2>&1 || true
    xcrun simctl delete "$simulator_id" >/dev/null 2>&1 || true
  done
}
trap cleanup EXIT

common=(-project Sagax.xcodeproj -scheme Sagax -configuration Debug
  -derivedDataPath "${RUNNER_TEMP}/omb-ios-threads-build" CODE_SIGNING_ALLOWED=NO
  # The generic destination compiles both architectures: this Mac plays one.
  ARCHS="$(uname -m)")
xcodebuild "${common[@]}" -destination 'generic/platform=iOS Simulator' build-for-testing

if "$needs_fixture"; then
  session=parity/out/session.json
  [[ ! -e "$session" ]] || { echo "Unexpected existing parity session" >&2; exit 1; }
  node parity/fixture-server.mjs >"${RUNNER_TEMP}/parity.log" 2>&1 &
  fixture_pid=$!
  deadline=$((SECONDS + 180))
  until [[ -s "$session" ]]; do
    if ! kill -0 "$fixture_pid" 2>/dev/null || (( SECONDS >= deadline )); then
      echo "Parity fixture did not become ready" >&2
      exit 1
    fi
    sleep 1
  done
fi

# Both devices are played even when the first one fails.
status=0
kinds=${IOS_UI_DEVICES:-iphone ipad}
[[ "${IOS_UI_TESTS:-}" == *OpensOnce* ]] && kinds="iphone iphone-b iphone-c iphone-d iphone-e iphone-f"
for kind in $kinds; do
  simulator_id=$(xcrun simctl create "omb-ios-threads-${kind}-${GITHUB_RUN_ID}" "$(device_type "${kind%%-*}")" "$runtime_id")
  created_ids+=("$simulator_id")
  # A cold simulator can take longer to start than the test runner waits for.
  xcrun simctl bootstatus "$simulator_id" -b || true
  sleep 60
  # Trial only: a busy computer, as the one the freeze was seen on.
  burners=()
  for _ in 1 2; do yes >/dev/null & burners+=($!); done
  # Trial only: the app's own stacks while the tests play.
  (
    n=0
    while (( n < 150 )); do
      sleep 15
      pid=$(pgrep -x Sagax | tail -1) || continue
      n=$((n + 1))
      sudo sample "$pid" 2 -mayDie -file "${RUNNER_TEMP}/omb-ios-threads-sample-${kind}-$(printf %03d "$n").txt" >"${RUNNER_TEMP}/omb-ios-threads-sample-last.txt" 2>&1 || true
    done
  ) &
  sampler=$!
  for try in 1 2; do
    log="${RUNNER_TEMP}/omb-ios-threads-${kind}-${try}.log"
    result=0
    xcodebuild "${common[@]}" \
      -destination "platform=iOS Simulator,id=${simulator_id}" \
      -resultBundlePath "${RUNNER_TEMP}/omb-ios-threads-${kind}-${try}.xcresult" \
      -parallel-testing-enabled NO "${only[@]}" test-without-building 2>&1 | tee "$log" || result=1
    # Only a runner that never started is played again, never a failed test.
    grep -qE "test runner failed to initialize for UI testing|before establishing connection" "$log" || break
  done
  (( result == 0 )) || status=1
  kill "$sampler" "${burners[@]}" 2>/dev/null || true
  xcrun simctl shutdown "$simulator_id" || true
done
exit "$status"
