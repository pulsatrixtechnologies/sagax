# Shared by both simulator passes. Keep the launch arguments in the caller.
capture_screen() {
  local screen_id="$1" output="$2" container started
  container="$(xcrun simctl get_app_container "$UDID" "$BUNDLE_ID" data)"
  rm -f "$output" "$container/tmp/parity-"{ready,overlay,uncovered,destination}
  started="$(python3 -c 'import time; print(time.monotonic())')"
  xcrun simctl launch "$UDID" "$BUNDLE_ID" "${ARGS[@]}" -parityCapture "$screen_id" >/dev/null
  python3 "$(dirname "${BASH_SOURCE[0]}")/capture_ready.py" "$UDID" "$container" "$screen_id" "$output" "$started"
}
