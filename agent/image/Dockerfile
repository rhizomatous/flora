ARG FLORA_BASE=alpine

# OpenCode runtime and both Linux architectures are pinned by the OCI index
# digest. The base image tracks Alpine's v3.23 release line (see
# /etc/apk/repositories inside the pinned base); packages added below resolve
# from that release line. Runtime bytes are pinned; apk package versions float
# within the v3.23 line and are reviewed when the base pin moves.
FROM ghcr.io/anomalyco/opencode:1.2.27@sha256:f2bbfa29335cade41bf6928673582b42c56acbaaa75c0020dba34650adb7ce0a AS alpine
USER root
# git and github-cli give the agent authenticated repository access without
# interactive login; sudo gives passwordless package installation inside the
# sandbox; coreutils provides timeout(1) for setup;
# shadow provides usermod/groupmod so the entrypoint can map the agent user
# onto the storage owner's uid/gid. Bash supplies the interactive shell;
# gcompat loads the pinned runtime's glibc-built PTY library on Alpine.
RUN apk add --no-cache git github-cli sudo coreutils shadow curl bash gcompat && \
    adduser -D -u 1000 flora

FROM mcr.microsoft.com/devcontainers/typescript-node:22-bookworm@sha256:1496646b51a0aef4e76367a6bd5607a2b2bfeadfdd92026b9f2ec691bc0d25d9 AS typescript
USER root
# Keep the devcontainer user's UID and npm/nvm group memberships. Debian's
# sudo otherwise drops the global TypeScript tools from PATH.
RUN apt-get update && apt-get install -y --no-install-recommends gh && \
    rm -rf /var/lib/apt/lists/* && \
    usermod -l flora -d /home/flora -m node && groupmod -n flora node && \
    rm /etc/sudoers.d/node && \
    printf 'Defaults:root secure_path="%s"\n' "$PATH" > /etc/sudoers.d/flora-path && \
    chmod 0440 /etc/sudoers.d/flora-path

# OpenCode's Alpine executable needs musl. Use the matching glibc build
# from the platform packages published with opencode-ai.
ARG TARGETARCH
RUN set -eu; \
    case "$TARGETARCH" in \
      arm64) arch=arm64; hash='IqiurSCDVgiDDGmTXwDDaIDEHFTGH5lsPFNC1ClzrEAf8W7YefO6zpfUlWlFf36FPN3/4FdR8aje+0nRDu80dg==' ;; \
      amd64) arch=x64; hash='B9xaBkgeWcPinJ0ltNXcLsRgRbGjzxytL14vsj0WYD4pSdcQMdC0T3lkvTbqFh/wyIXCgf1EYMzP7jukPwcb0Q==' ;; \
      *) exit 1 ;; \
    esac; \
    package="opencode-linux-$arch"; \
    curl -fsSL "https://registry.npmjs.org/$package/-/$package-1.2.27.tgz" -o /tmp/opencode.tgz; \
    test "$(openssl dgst -sha512 -binary /tmp/opencode.tgz | base64 -w0)" = "$hash"; \
    tar -xzf /tmp/opencode.tgz -C /usr/local/bin --strip-components=2 package/bin/opencode; \
    rm /tmp/opencode.tgz

FROM ${FLORA_BASE} AS agent
RUN printf 'flora ALL=(ALL) NOPASSWD: ALL\n' > /etc/sudoers.d/flora && \
    chmod 0440 /etc/sudoers.d/flora && \
    git config --system user.name Flora && \
    git config --system user.email flora@rhizomato.us
COPY entrypoint.sh /usr/local/bin/flora-entrypoint
COPY opencode.json /etc/flora/opencode.json
COPY instructions.txt /etc/flora/instructions.txt
# Project config is disabled so repository files cannot override installation
# settings or Flora's saved runtime preferences. The question tool flag is a safeguard; the pinned
# cli client identity already registers it in headless serve mode.
ENV HOME=/home/flora XDG_DATA_HOME=/home/flora/.local/share \
    XDG_STATE_HOME=/home/flora/.local/state XDG_CONFIG_HOME=/home/flora/.config \
    OPENCODE_CONFIG=/etc/flora/opencode.json OPENCODE_DISABLE_PROJECT_CONFIG=true \
    OPENCODE_DISABLE_DEFAULT_PLUGINS=true OPENCODE_ENABLE_QUESTION_TOOL=true
WORKDIR /workspace
ENTRYPOINT ["sh", "/usr/local/bin/flora-entrypoint"]
