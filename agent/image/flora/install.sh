#!/bin/sh
set -eu

# Select the package for the image's userspace, including cross-platform builds.
. /etc/os-release
case "$ID" in
    alpine)
        apk add --no-cache bash ca-certificates coreutils curl gcompat git github-cli grep less libstdc++ shadow sudo xz
        bashrc=/etc/bash/bashrc
        platform=$(apk --print-arch)-musl
        ;;
    debian|ubuntu)
        export DEBIAN_FRONTEND=noninteractive
        apt-get update
        apt-get install -y --no-install-recommends bash ca-certificates coreutils curl gh git libstdc++6 passwd procps sudo xz-utils
        bashrc=/etc/bash.bashrc
        rm -rf /var/lib/apt/lists/*
        platform=$(dpkg --print-architecture)
        ;;
    *)
        printf 'Unsupported Flora distribution: %s\n' "$ID" >&2
        exit 1
        ;;
esac

# These are SHA-256 hashes of package/bin/opencode.
# The default Alpine image already contains the exact musl executable.
version=1.2.27
case "$platform" in
    x86_64-musl) arch=x64-musl; digest=4d8eea976d1c7b774a9ff288bb5aeee96e0658137fc6a6668a8c863d8344cc38 ;;
    aarch64-musl) arch=arm64-musl; digest=d2a30584dd9423848f12829456bd7f968edeb6967faa79599849170a00ae478b ;;
    amd64) arch=x64; digest=648872c0e6004e2d2cc45140dc125fb48a302b45ac494fcdc95a21e8ceee5723 ;;
    arm64) arch=arm64; digest=aa022f5fd9c62b950a9e9d4c22c99b16648d62dce5caab1cfe894231780b77c7 ;;
    *)
        printf 'Unsupported Flora platform: %s\n' "$platform" >&2
        exit 1
        ;;
esac

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# The home directory is mounted at runtime. Load the editor from the system
# Bash startup file so user dotfiles remain untouched and can override it.
curl -fsSL --retry 3 https://github.com/akinomyoga/ble.sh/releases/download/v0.4.0-devel3/ble-0.4.0-devel3.tar.xz -o "$tmp/ble.tar.xz"
printf '%s  %s\n' c8612ee612bc6b10dbfd6e85c6cbdfd7caf152a12d1f9de22ea0a9d735b3080c "$tmp/ble.tar.xz" | sha256sum -c -
mkdir -p /usr/local/share/blesh
tar -xJf "$tmp/ble.tar.xz" -C /usr/local/share/blesh --strip-components=1
# Generate xterm capabilities once so the first prompt has no cache progress line.
HOME="$tmp" XDG_CACHE_HOME="$tmp" TERM=xterm-256color LANG=C.UTF-8 USER=root \
    bash -c 'source /usr/local/share/blesh/ble.sh --lib'
install -m644 "$tmp/blesh/0.4/term.xterm-256color" /usr/local/share/blesh/
install -Dm644 "$(dirname "$0")/bashrc" /etc/flora/bashrc
printf '\nsource /etc/flora/bashrc\n' >> "$bashrc"

binary=/usr/local/bin/opencode
if [ ! -x "$binary" ] || ! printf '%s  %s\n' "$digest" "$binary" | sha256sum -c -; then
    package=opencode-linux-$arch
    curl -fsSL --retry 3 "https://registry.npmjs.org/$package/-/$package-$version.tgz" -o "$tmp/opencode.tgz"
    tar -xzOf "$tmp/opencode.tgz" package/bin/opencode > "$tmp/opencode"
    printf '%s  %s\n' "$digest" "$tmp/opencode" | sha256sum -c -
    install -m 0755 "$tmp/opencode" "$binary"
fi

# A matching binary can still be missing shared libraries on minimal images.
test "$("$binary" --version)" = "$version"
