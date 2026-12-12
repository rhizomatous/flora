#!/usr/bin/env bash
set -euo pipefail
export GOTOOLCHAIN=local
image=flora-agent-test:ci
docker build -t "$image" agent/image
FLORA_PROVISIONING_TEST_IMAGE=$image go -C backend test -race -count=1 -v -run '^Test(ProvisioningDocker|SettingsDocker|MCPDockerLifecycle)$' ./internal/provisioning
FLORA_GITHUB_TEST_IMAGE=$image FLORA_MULTI_TEST_IMAGE=$image FLORA_BROKER_GH_TOKEN= go -C backend test -race -count=1 -v -run '^Test(Checkout|MultiRepository)Docker$' ./internal/githubbroker
if [[ $(uname -s) == Linux && -z ${FLORA_CHAT_PROVIDER_HOST:-} ]]; then
    FLORA_CHAT_PROVIDER_HOST=$(docker network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}')
    export FLORA_CHAT_PROVIDER_HOST
fi
FLORA_CHAT_TEST_IMAGE=$image FLORA_CHAT_TEST_LSP=1 go -C backend test -race -count=1 -v -run '^Test(Chat|Recovery|ThreeChats)Docker$' ./internal/chat
FLORA_CHANGES_DOCKER_TEST=1 FLORA_CHANGES_TEST_IMAGE=$image go -C backend test -race -count=1 -v -run '^TestDockerCaptureAndRemoval$' ./internal/changes

# Avoid pulling the development images for unrelated backend changes.
if [[ ${GITHUB_EVENT_NAME:-} == pull_request ]] &&
    git diff --quiet "$NX_BASE" "$NX_HEAD" -- agent/image scripts/check-agent.sh backend/internal/chat/docker_test.go backend/internal/provisioning; then
    exit 0
fi

check_agent_base() {
    local tag=$1 base=$2 typescript=$3
    docker build --build-arg "BASE_IMAGE=$base" -t "$tag" agent/image
    FLORA_CHAT_TEST_IMAGE="$tag" FLORA_CHAT_TEST_TYPESCRIPT="$typescript" \
        go -C backend test -race -count=1 -v -run '^TestChatDocker$' ./internal/chat
}

check_agent_base flora-agent-test:ubuntu \
    ubuntu:24.04@sha256:168a88cc61bdd95c8f871e3903d4e0a525e340c2b28a70dadd6d1503ecc7c391 0
check_agent_base flora-agent-test:typescript \
    mcr.microsoft.com/devcontainers/typescript-node:22-bookworm@sha256:1496646b51a0aef4e76367a6bd5607a2b2bfeadfdd92026b9f2ec691bc0d25d9 1

FLORA_PROVISIONING_TEST_IMAGE=$image FLORA_TYPESCRIPT_TEST_IMAGE=flora-agent-test:typescript \
    go -C backend test -race -count=1 -v -run '^TestChatImagesDocker$' ./internal/provisioning
