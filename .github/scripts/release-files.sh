#!/usr/bin/env bash
# Generate the downloadable Compose file from the same template exercised by CI.
set -euo pipefail
tag=${1:?Expected a release tag}
out=${2:?Expected an output directory}
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
version=${tag#v}
for manifest in package.json packages/*/package.json; do
  jq -e --arg version "$version" '.version == $version' "$manifest" >/dev/null
done
mkdir -p "$out"
awk -v tag="$tag" '
  /^## / { if (selected) exit; selected = ($2 == tag); next }
  selected { print }
' CHANGELOG.md > "$out/notes.md"
grep -q '[^[:space:]]' "$out/notes.md"

image="ghcr.io/${GITHUB_REPOSITORY:-jeddygong/family-finance}:$version"
image=$(printf '%s' "$image" | tr '[:upper:]' '[:lower:]')
sed -e '/^    build:/d' -e '/^    pull_policy:/d' \
  -e "s|^    image: .*|    image: $image|" docker-compose.yml > "$out/docker-compose.yml"
grep -Fxq "    image: $image" "$out/docker-compose.yml"
