#!/bin/bash
# The caller supplies a compatible device type and runtime, then Xcode arguments.
set -eu
device_type=$1
runtime=$2
shift 2
simulator_id=$(xcrun simctl create "Sagax gate $$" "$device_type" "$runtime")
[[ "$simulator_id" =~ ^[[:xdigit:]]{8}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{12}$ ]] || exit 1
cleanup() {
  xcrun simctl shutdown "$simulator_id" >/dev/null 2>&1 || true
  xcrun simctl delete "$simulator_id" || exit 1
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
xcodebuild -destination "platform=iOS Simulator,id=$simulator_id" "$@"
