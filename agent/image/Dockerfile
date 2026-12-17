# Release builds use the pinned multi-architecture Alpine image. A trusted
# development image can supply the project tools beneath the same runtime.
ARG BASE_IMAGE=ghcr.io/anomalyco/opencode:2.5.1@sha256:74533198ef795e10c1c9ba5379cf3df6c4ca7368574560c5cddfb0d926803f7e
FROM --platform=$BUILDPLATFORM golang:1.26-alpine@sha256:d34389256c71ba781b9caf896befc399bc5327885fe91de8d3edf449a6c04b2c AS cli
ARG TARGETARCH
COPY cli/main.go /src/main.go
RUN CGO_ENABLED=0 GOOS=linux GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /flora /src/main.go

FROM ${BASE_IMAGE}
USER root
RUN --mount=type=bind,source=flora,target=/tmp/flora-tools sh /tmp/flora-tools/install.sh

# Model discovery runs as 1000:1000. Reuse a preinstalled developer's UID
# and supplementary groups without moving files from the original home.
RUN groupadd -o -g 1000 flora && \
    if getent passwd 1000 >/dev/null; then \
        usermod -l flora -d /home/flora -g flora -s /bin/bash "$(id -nu 1000)"; \
    else \
        useradd -u 1000 -g flora -d /home/flora -s /bin/bash -M flora; \
    fi && \
    install -d -o flora -g flora /home/flora && \
    printf 'flora ALL=(ALL) NOPASSWD: ALL\n' > /etc/sudoers.d/flora && \
    chmod 0440 /etc/sudoers.d/flora && \
    git config --system user.name Flora && \
    git config --system user.email flora@rhizomato.us
COPY --from=cli /flora /usr/local/bin/flora
COPY entrypoint.sh /usr/local/bin/flora-entrypoint
COPY opencode.json /etc/flora/opencode.json
COPY instructions.txt /etc/flora/instructions.txt
# Project config is disabled so repository files cannot override installation
# settings or Flora's saved runtime preferences.
ENV FLORA_OPENCODE_VERSION=2.5.1 HOME=/home/flora XDG_DATA_HOME=/home/flora/.local/share \
    XDG_STATE_HOME=/home/flora/.local/state XDG_CONFIG_HOME=/home/flora/.config \
    OPENCODE_CONFIG=/etc/flora/opencode.json OPENCODE_DISABLE_PROJECT_CONFIG=true
WORKDIR /workspace
ENTRYPOINT ["sh", "/usr/local/bin/flora-entrypoint"]
