#!/usr/bin/env bash
set -euo pipefail

release=${1:?commit required}
[[ $release =~ ^[0-9a-f]{40}$ ]]
base="$HOME/motionguard"
mkdir -p "$base/releases"
test -r "$base/shared/.env"
exec 9>"$base/.deploy.lock"
flock 9
stage=$(mktemp -d "$base/releases/.incoming.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
tar -xzf - -C "$stage"
path="$base/releases/$release"
if [[ ! -d $path ]]; then mv -- "$stage" "$path"; fi
previous=$(readlink "$base/current" || true)

compose() {
  local dir=$1
  shift
  MG_RELEASE=$(basename "$dir") docker compose --project-name motionguard \
    --env-file "$base/shared/.env" -f "$dir/compose.yaml" -f "$dir/compose.oracle.yaml" "$@"
}
compose "$path" config --quiet
# Build before touching the containers currently serving traffic.
compose "$path" build accounts analysis
if compose "$path" up -d --no-build --wait --wait-timeout 180 &&
   curl --fail --silent --show-error --retry 8 --retry-all-errors http://127.0.0.1:3000/api/ready; then
  ln -sfn "$path" "$base/current"
else
  if [[ -n $previous && -d $previous ]]; then
    compose "$previous" up -d --no-build --wait --wait-timeout 180
  fi
  exit 1
fi
