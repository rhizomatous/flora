FROM mcr.microsoft.com/devcontainers/base:trixie@sha256:41ff7ce12ec45f2704f27a6e091831186ad922ec8112e6339425bfefdf5a70f9

# Debian resets PATH in login shells. Setup commands use the image PATH directly.
RUN echo 'export PATH="/nix/flora/bin:$PATH"' > /etc/profile.d/flora.sh && \
    apt-get update && apt-get install -y --no-install-recommends nix-bin && \
    rm -rf /var/lib/apt/lists/* && \
    mkdir -p /etc/nix /nix && chown vscode:vscode /nix && \
    printf 'experimental-features = nix-command flakes\nbuild-users-group =\n' > /etc/nix/nix.conf

USER vscode
COPY flake.nix flake.lock /tmp/flora/
RUN mkdir -p /nix/var/nix && nix build path:/tmp/flora#devTools --out-link /nix/flora
ENV PATH="/nix/flora/bin:${PATH}"
