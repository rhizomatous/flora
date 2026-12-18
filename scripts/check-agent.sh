#!/usr/bin/env bash
set -euo pipefail
export GOTOOLCHAIN=local
go -C agent test ./...
image=flora-agent-test:ci
docker build -t "$image" agent/image
FLORA_PROVISIONING_TEST_IMAGE=$image go -C backend test -race -count=1 -v -run '^Test(ProvisioningDocker|ModelMetadataDocker|SettingsDocker|MCPDockerLifecycle)$' ./internal/provisioning
FLORA_GITHUB_TEST_IMAGE=$image FLORA_MULTI_TEST_IMAGE=$image FLORA_BROKER_GH_TOKEN= go -C backend test -race -count=1 -v -run '^Test(Checkout|MultiRepository)Docker$' ./internal/githubbroker
if [[ $(uname -s) == Linux && -z ${FLORA_CHAT_PROVIDER_HOST:-} ]]; then
    FLORA_CHAT_PROVIDER_HOST=$(docker network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}')
    export FLORA_CHAT_PROVIDER_HOST
fi
FLORA_CHAT_TEST_IMAGE=$image go -C backend test -race -count=1 -v -run '^Test(Chat|Recovery|ThreeChats)Docker$' ./internal/chat
FLORA_CHANGES_DOCKER_TEST=1 FLORA_CHANGES_TEST_IMAGE=$image go -C backend test -race -count=1 -v -run '^TestDockerCaptureAndRemoval$' ./internal/changes

# Avoid pulling the development images for unrelated backend changes.
if [[ ${GITHUB_EVENT_NAME:-} == pull_request ]] &&
    git diff --quiet "$NX_BASE" "$NX_HEAD" -- agent/image scripts/check-agent.sh backend/internal/chat/docker_test.go backend/internal/provisioning backend/internal/devcontainer backend/internal/docker agent/image.go agent/builder; then
    exit 0
fi

check_devcontainer() {
    FLORA_CHAT_TEST_IMAGE=$image FLORA_CHAT_TEST_DEVCONTAINER="$1" FLORA_CHAT_TEST_TYPESCRIPT="$2" \
        go -C backend test -race -count=1 -timeout 15m -v -run '^TestChatDocker$' ./internal/chat
}

check_devcontainer '{"image":"ubuntu:24.04@sha256:168a88cc61bdd95c8f871e3903d4e0a525e340c2b28a70dadd6d1503ecc7c391"}' 0
typescript='{ // Build from the full repository.
  "build":{"dockerfile":"Dockerfile","context":".."},"features":{"./tool":{}},
  "initializeCommand":"exit 1","postCreateCommand":"test -f sample && test $(id -un) = flora && test ! -f post-created && touch post-created",
}'
check_devcontainer "$typescript" 1

FLORA_PROVISIONING_TEST_IMAGE=$image FLORA_TYPESCRIPT_TEST_CONFIG=$typescript \
    go -C backend test -race -count=1 -v -run '^TestChatImagesDocker$' ./internal/provisioning
