#!/usr/bin/env bash
set -euo pipefail

version="${1:?usage: build-pacman.sh <version> <linux-gui> <output-directory>}"
binary="${2:?missing Linux GUI binary}"
output="${3:?missing output directory}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
mkdir -p "$output" "$stage/input"
cp packaging/arch/{PKGBUILD,oh-my-rime.desktop} LICENSE "$stage/input/"
install -m755 "$binary" "$stage/input/oh-my-rime"
cp src-tauri/icons/32x32.png "$stage/input/32.png"
cp src-tauri/icons/128x128.png "$stage/input/128.png"
cp src-tauri/icons/128x128@2x.png "$stage/input/256.png"

# Keep the Arch build isolated from the checkout, credentials and signing keys.
docker run --rm --platform linux/amd64 --network none --cap-drop ALL \
  --security-opt no-new-privileges --user nobody --env HOME=/tmp \
  --env "OMR_VERSION=$version" --mount "type=bind,source=$stage/input,target=/input,readonly" \
  archlinux:base-devel@sha256:77c25013573c376b92eb96021aa0e2920d7430c0cb81c44dcfe98838d4b05b4a \
  bash -euo pipefail -c '
    cd "$(mktemp -d)"
    cp /input/* .
    readelf -h oh-my-rime | grep -q "Advanced Micro Devices X86-64"
    makepkg --nodeps --nosign --noconfirm >&2
    packages=(oh-my-rime-*-x86_64.pkg.tar.zst)
    [[ ${#packages[@]} == 1 ]]
    archive="${packages[0]}"
    pacman -Qip "$archive" >&2
    pacman -Qqlp "$archive" | grep -Fx /usr/bin/oh-my-rime >&2
    bsdtar -xOf "$archive" usr/bin/oh-my-rime | cmp - oh-my-rime
    if [[ $OMR_VERSION == *-* ]]; then
      pkgver="$(pacman -Qp "$archive" | cut -d" " -f2)"
      [[ $(vercmp "$pkgver" "${OMR_VERSION%%-*}-1") == -1 ]]
    fi
    cat "$archive"
  ' > "$stage/package"
mv "$stage/package" "$output/Oh-My-Rime_${version}_Linux_x64.pkg.tar.zst"
