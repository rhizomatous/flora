# Agent image

This directory owns Flora's agent container image and runtime integration.

`image/` builds the pinned OpenCode agent image (git, GitHub CLI, passwordless
sudo, setup-once entrypoint). The application builds no image at bootstrap;
release builds publish the image and record its digest for provisioning. The
provisioning service in `backend/internal/provisioning` creates and manages
chat containers through the Docker Engine API; the Docker CLI is not a runtime
dependency.

Build and live-test locally:

```sh
docker build -t flora-agent-test:local agent/image
FLORA_PROVISIONING_TEST_IMAGE=flora-agent-test:local \
  go -C backend test -race -count=1 -v -run TestProvisioningDocker ./internal/provisioning
```

## Devcontainers

When you start a chat in a project with one core repository, Flora reads
`.devcontainer/devcontainer.json` from the selected GitHub branch. If that
file is absent, it tries `.devcontainer.json` at the repository root.

For example, this config gives the chat TypeScript on Debian.

```json
{
  "image": "mcr.microsoft.com/devcontainers/typescript-node:22-bookworm"
}
```

Flora recognizes that image and `ubuntu:24.04` at the digests pinned in
[`config.go`](../backend/internal/devcontainer/config.go). You can specify
the tag alone or include the matching digest. Comments, trailing commas,
`name`, `$schema` and `customizations` are accepted. Other properties,
including Features, Dockerfiles, Compose and lifecycle commands, make the
config unsupported.

Missing, invalid and unsupported configs use the installation default.
So do automations and projects with zero or multiple core repositories.
A GitHub lookup error or failed build stops chat creation before Flora saves
the chat. Retrying an existing request reuses its saved image.

Flora builds the agent with Docker Engine's BuildKit before creating the
chat. The build uses the files embedded from `agent/image`. Repository
files, project environment variables and chat credentials stay out of
the build. New chats can reuse the built image while it remains available.

## Agent runtime

`image/flora/` is a local Dev Container Feature. Its installer adds the tools
and checks the OpenCode executable against the SHA-256 for the distribution
and architecture. It supports Alpine with musl and Debian or Ubuntu with
glibc on Linux amd64 and arm64. OS packages come from the base's repositories.

The Dockerfile adds Flora's settings, account and startup command. It renames
the account at UID 1000 to `flora` if present and keeps its supplementary groups.
Install developer tools outside that account's home and put them on the image
PATH. Each chat mounts its own home at `/home/flora`. Only use bases you trust
with chat credentials.

Each chat keeps its saved image digest for startup, recovery and metadata
discovery. Locally built images use a Docker content ID under the reserved
`local.invalid/flora-agent` name. Flora never pulls those IDs or substitutes
the default if a saved image is missing.

Run `bash scripts/check-agent.sh` to exercise the default agent and the pinned
Ubuntu and Debian TypeScript images. The TypeScript check compiles a program
during setup and runs it through both OpenCode and an interactive terminal.
The mixed-image check stops Alpine and TypeScript chats, reopens the store
and verifies that each chat retains its container, workspace and toolchain.

## GitHub transport and checkout

The host-side `githubbroker` package holds the administrator GitHub token outside
containers. Each chat receives a separate seven-day bearer credential. Every valid
credential can exercise all permissions of the saved token. GitHub enforces those
permissions; project repository selection only chooses what to check out.

Every startup creates or validates an app-owned labeled bridge, private CA and
device-bound TLS broker on its inspected gateway port 443. Each agent joins exactly
that bridge and receives `flora-github.internal:GATEWAY` in its hosts file and the
public CA. No daemon DNS or public domain is needed. Network/alias drift blocks
adoption, restart, stop and recovery; missing saved networks are never silently
recreated. The online CA signer renews broker leaves under the same saved trust.
Private keys and the storage root never enter container mounts.

Browser HTTP stays on loopback behind external HTTPS such as Tailscale Serve or an
existing proxy. That choice does not change private runtime management. Linux root
or `CAP_NET_RAW` plus `CAP_NET_BIND_SERVICE` is still needed for the private broker.
See [installation instructions](../INSTALL.md).

Construct `githubbroker.NewAccess` with the broker, Docker client, private hostname,
CA PEM, and optional commit author override, then pass it to `provisioning.New`.
This is the provisioning checkout callback used by browser chat startup.
It clones core repositories into separate directories under `/workspace`, creates
chat branches, records each resolved starting SHA, and releases setup only after
persistence succeeds. Checkout failure stops the container and retains bounded output in the
chat's host-side `logs/checkout.log` and activity records. Retrying preserves a
completed checkout, its original starting SHA, and local edits.
Projects require at least one core repository. Extra repositories are materialized
on demand through the authenticated broker; each chat retains its original
repository configuration. A project with only one repository uses `/workspace`
directly; multi-repository projects use `/workspace/repos/OWNER/REPO`.

Git remotes and configuration contain only the broker hostname and revocable
credential. Normal HTTPS Git and `gh` REST/GraphQL traffic goes to fixed GitHub
destinations without query rewriting or operation restrictions. The broker blocks
redirects rather than forwarding credentials to download hosts. SSH, Git LFS, and
external asset downloads are not provided by this transport. Outbound container
network access is otherwise unchanged.

Explicitly stopping a chat or failing checkout revokes its credential. Starting
renews it; token replacement in installation settings takes effect on the next upstream
request without replacing container credentials. Saved credential digests survive
host process restart. There is no automatic renewal while a container runs. Expiry
requires an explicit start to renew. Every `Start`, even for an already running
container, replaces its credential, so callers must first quiesce git/gh work.
Use `Endpoint` to retrieve a running container's address without rotating access.
Revocation blocks new requests, not already accepted upstream work. A stolen chat
credential grants the same GitHub authority until revoked or expired.
External daemon stops are not monitored by this service and do not themselves
revoke a credential.

### Integration checks

```sh
FLORA_GITHUB_TEST_IMAGE=flora-agent-test:local \
  go -C backend test -race -count=1 -v -run TestCheckoutDocker ./internal/githubbroker
```

The default run uses a local Git HTTP fixture for clone, local commit, push, and
stock `gh pr create --draft`. It also checks failed-checkout blocking and retained
diagnostics, retry, author configuration, starting-SHA persistence, preserved edits,
stop/restart, and revoked access. A disposable container relays port 443 without
terminating TLS. The test uses the Docker CLI only to manage that relay; checkout
and runtime provisioning use the Engine API. It removes only its own containers.
On Linux the host listener defaults to `172.17.0.1`; override
`FLORA_GITHUB_TEST_BIND` with another container-reachable private `IP:0` if needed.

To check a real private repository, supply `FLORA_BROKER_GH_TOKEN` through the host
environment without printing it or putting it in arguments. The same test then
uses private `rhizomatous/flora` and performs only clone, fetch, branch resolution,
and `gh` metadata reads. It does not push or create a GitHub PR. Model generation
is never requested. Live results belong in the implementation PR; the local fixture
does not prove GitHub write permissions or cross-fork behavior.
