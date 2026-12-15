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

# These are SHA-256 hashes of the extracted release executable.
# The default Alpine image already contains the exact musl executable.
version=2.5.1
case "$platform" in
    x86_64-musl) arch=x64-musl; digest=4e77633e05b47a658ed288f84cdbc3d7ee42e6fd5a4069321d00837802be6f9b ;;
    aarch64-musl) arch=arm64-musl; digest=750ab6d1e3b4dd9f1abe2bcd821fd45c972df17330779ec533cb04d9cbbd082f ;;
    amd64) arch=x64; digest=68a16c6e3c1ee6d1872bfdc8d5f42aeedfed863cfff3fc4a69e895678d9e025b ;;
    arm64) arch=arm64; digest=4b96d3cd2390ee0479eb9214510a3885b144f7d61f25cbfe913afa12bb58efd3 ;;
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
    curl -fsSL --retry 3 "https://github.com/anomalyco/opencode/releases/download/v$version/$package.tar.gz" -o "$tmp/opencode.tgz"
    tar -xzOf "$tmp/opencode.tgz" opencode > "$tmp/opencode"
    printf '%s  %s\n' "$digest" "$tmp/opencode" | sha256sum -c -
    install -m 0755 "$tmp/opencode" "$binary"
fi

# A matching binary can still be missing shared libraries on minimal images.
test "$("$binary" --version)" = "opencode v$version"
