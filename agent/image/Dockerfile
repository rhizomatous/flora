# Release builds use the pinned multi-architecture Alpine image. A trusted
# development image can supply the project tools beneath the same runtime.
ARG BASE_IMAGE=ghcr.io/anomalyco/opencode:1.2.27@sha256:f2bbfa29335cade41bf6928673582b42c56acbaaa75c0020dba34650adb7ce0a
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
