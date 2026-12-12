#!/bin/sh
set -eu

# Select the package for the image's userspace, including cross-platform builds.
. /etc/os-release
case "$ID" in
    alpine)
        apk add --no-cache bash ca-certificates coreutils curl gcompat git github-cli libstdc++ shadow sudo
        platform=$(apk --print-arch)-musl
        ;;
    debian|ubuntu)
        export DEBIAN_FRONTEND=noninteractive
        apt-get update
        apt-get install -y --no-install-recommends bash ca-certificates coreutils curl gh git libstdc++6 passwd sudo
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

binary=/usr/local/bin/opencode
if [ ! -x "$binary" ] || ! printf '%s  %s\n' "$digest" "$binary" | sha256sum -c -; then
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' EXIT
    package=opencode-linux-$arch
    curl -fsSL --retry 3 "https://registry.npmjs.org/$package/-/$package-$version.tgz" -o "$tmp/opencode.tgz"
    tar -xzOf "$tmp/opencode.tgz" package/bin/opencode > "$tmp/opencode"
    printf '%s  %s\n' "$digest" "$tmp/opencode" | sha256sum -c -
    install -m 0755 "$tmp/opencode" "$binary"
fi

# A matching binary can still be missing shared libraries on minimal images.
test "$("$binary" --version)" = "$version"
