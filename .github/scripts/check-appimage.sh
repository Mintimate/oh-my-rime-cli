#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 || ! -f "$1" || ! -x "$1" ]]; then
  echo "::error::Expected exactly one executable AppImage" >&2
  exit 1
fi
image="$1"
[[ "$image" = /* ]] || image="$PWD/$image"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
(cd "$work" && "$image" --appimage-extract > /dev/null)

bundled_library="$(find "$work/squashfs-root" -name 'libwayland-client.so*' -print -quit)"
if [[ -n "$bundled_library" ]]; then
  echo "::error::AppImage contains ${bundled_library}, which can break EGL on newer Mesa." >&2
  exit 1
fi
