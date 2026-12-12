FROM docker:cli@sha256:7033d6e9290fd5ef08d3844decb87257ec87670a62865d5be57f8fa10bbb3a08 AS tools
FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
COPY --from=tools /usr/local/bin/docker /usr/local/bin/docker
COPY --from=tools /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx
COPY --from=tools /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
ADD --checksum=sha256:377d0455fd852e5b0055a27ea7e0067c9ca3dac726e0e36506cd5a69d54998fb https://registry.npmjs.org/@devcontainers/cli/-/cli-0.92.0.tgz /tmp/cli.tgz
RUN mkdir /opt/devcontainer && tar -xzf /tmp/cli.tgz -C /opt/devcontainer --strip-components=1 && \
    rm /tmp/cli.tgz && node /opt/devcontainer/devcontainer.js --version && docker buildx version
WORKDIR /workspace
