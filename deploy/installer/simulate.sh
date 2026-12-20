#!/bin/sh
# Developer check for Unix hosts. Use only synthetic data and a fresh profile.
set -eu
cd "$(dirname "$0")"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
printf 'fixture\n' > "$scratch/sample"
tar -czf "$scratch/input.tgz" -C "$scratch" sample
pin=$(shasum -a 256 "$scratch/input.tgz" | awk '{print $1}')
GOPROXY=off go build -buildvcs=false -ldflags "-X main.packageSHA256=$pin" -o "$scratch/prepare" main.go
export HOME="$scratch/profile" XDG_CONFIG_HOME="$scratch/profile/config"
cp "$scratch/input.tgz" "$scratch/bundle.tgz"
printf x >> "$scratch/bundle.tgz"
if "$scratch/prepare"; then exit 1; fi
test -z "$(find "$HOME" -name ready -print)"
echo 'tampered archive refused'
cp "$scratch/input.tgz" "$scratch/bundle.tgz"
"$scratch/prepare"
receipt=$(find "$HOME" -name ready -print)
test "$(cat "$receipt")" = "$pin"
cmp "$scratch/input.tgz" "$(dirname "$receipt")/verified.tgz"
rm "$scratch/bundle.tgz"
"$scratch/prepare"
echo 'verified archive handed off and replayed offline'
