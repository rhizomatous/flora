# Agent image

This directory owns Flora's agent container image and runtime integration.

`image/` builds the OpenCode 2.5.1 agent image (Flora CLI, git, GitHub CLI, passwordless
sudo, setup-once entrypoint). The application builds no image at bootstrap;
release builds publish the image and record its digest for provisioning. The
provisioning service in `backend/internal/provisioning` creates and manages
chat containers through the Docker Engine API; the Docker CLI is not a runtime
dependency.

Both standard and development images set `FLORA_OPENCODE_VERSION=2.5.1`.
Flora checks the running container's marker to select the server API. Saved
1.2.27 images have no marker and continue using the original endpoints.

Build and live-test locally:

```sh
docker build -t flora-agent-test:local agent/image
FLORA_PROVISIONING_TEST_IMAGE=flora-agent-test:local \
  go -C backend test -race -count=1 -v -run TestProvisioningDocker ./internal/provisioning
```

## Devcontainers

[Enable trusted branches](../INSTALL.md#trusted-devcontainers) to build a
repository's development environment. For a new manual chat with one core
repository, Flora checks the selected branch against the installation's list.
It reads `.devcontainer/devcontainer.json` first, then `.devcontainer.json` at
the repository root if the first file is absent. Extra repositories do not
participate in the build. Unlisted branches, missing configs, automations and
projects without exactly one core repository use Flora's default image.

The repository can specify an image or Dockerfile, a build context and local
or published Features. For example, this config adds Python to Debian.

```json
{
  "image": "mcr.microsoft.com/devcontainers/base:bookworm",
  "features": {
    "ghcr.io/devcontainers/features/python:1": { "version": "3.12", "installTools": false }
  }
}
```

When Flora finds a config, New chat selects **Devcontainer** beside the branch
picker. Choose **Flora default** to skip the build for that chat. The picker
only checks for the file. After you send the first message, Flora checks trust
and resolves the branch again. The first checkout always uses that commit,
even when Flora reuses an image. New builds read the config and GitHub
source archive from the same commit. The archive excludes Git history and files
marked `export-ignore`. The unpacked tar stream is limited to 512 MiB.

A temporary helper built from `builder/` runs `devcontainer build` with the
Docker socket. Flora sends it the archive without the GitHub token, project
environment or chat credentials. Flora then layers the agent runtime onto
the result using BuildKit. The socket stays out of the chat.

After checkout, Flora runs `postCreateCommand` as the agent in the core
repository. For example, `"postCreateCommand": "make deps"` installs project
dependencies before the project's setup command runs in `/workspace`.
Both commands share the setup timeout and log. A failure stops startup.
Retry repeats the failed step. Restarting the same machine skips completed
steps. A replacement machine runs them again.

Use a string for a shell command, an array for a program with literal
arguments, or an object of named commands to run in parallel. All named
commands must succeed. Flora reads the hook from the selected repository
config at the build commit. It does not expand Dev Container variables or
run hooks from Features or base image metadata.

Flora manages the user, mounts and startup. It ignores other lifecycle
commands and runtime settings. Compose and `build.options` are rejected.
Builds have ten minutes to finish.

Flora saves finished image IDs in its local database. New chats at the same
commit can reuse an image across restarts. Flora checks the immutable ID
with Docker before reuse and rebuilds if the image is missing or the embedded
agent or builder changed. Existing chats keep their original image IDs.

For simple image-based configs, a new commit in the same repository can
skip both the archive download and the build. The config must be byte-for-byte
identical and the finished image must still be present. Flora accepts a pinned
digest or verifies that a local Docker tag still points to the same image.
This check does not poll the registry. Dockerfiles, Features, variable image
names and unrecognized settings keep the per-commit behavior.

While trusted devcontainers are enabled, Flora checks its unused images on
startup and hourly. It removes tags it recorded for images unused for seven
days, then removes the least recently used ones to stay within a 10 GiB soft
budget. It counts Docker’s reported size once per image ID. Shared layers can
make the space actually reclaimed smaller.

Images needed by saved chats, including stopped and archived chats, stay
outside this budget. Flora leaves unrelated images, untracked builds and
BuildKit’s own cache alone. If the filesystem holding Docker’s data root
has less than 2 GiB free, Flora tries cleanup before a new build and refuses
the build if space is still low. Cache hits can proceed. The check requires
access to the Docker host’s data root and does not reserve space during builds.

Flora saves the first message before building. The chat shows progress and
recent output during the build, checkout and setup. Closing the browser leaves
the work running. Stop cancels preparation. If the host restarts mid-build,
Flora waits for an explicit retry.

Retry uses the saved prompt. Until a build succeeds, Retry checks the selected
branch again and **Use Flora default** skips the devcontainer. Once Flora saves
an image, checkout and setup retries keep that image and its starting commit.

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
Ubuntu and Debian TypeScript images. The TypeScript check builds a repository
Dockerfile, runs a tool installed by a local Feature, compiles a program
during setup and runs it through both OpenCode and an interactive terminal.
The mixed-image check stops Alpine and TypeScript chats, reopens the store
and verifies that each chat retains its container, workspace and toolchain.

## Private agent commands

The image installs `flora` in `/usr/local/bin`. Run `flora --help` inside the machine.

Use `flora chat read CHAT_ID` to print the latest messages as JSON. The user must
have referenced that chat in the current conversation. If the response contains
`before`, pass its value to `flora chat read CHAT_ID --before CURSOR` for older messages.

With a [private media repository](../INSTALL.md#optional-private-media-repository)
configured, `flora upload FILE` accepts PNG, JPEG, GIF, WebP, MP4 and WebM
files up to 100 MiB. The command prints a commit-pinned target for a GitHub PR.
Use the target unchanged in `![Screenshot](TARGET)` or `[Watch the recording](TARGET)`.
Image targets are relative to the PR. Video links open the file on GitHub.
Reviewers need read access to the media repository.

Use `flora schedule --in 2h "Check PR #123’s CI"` during a user turn to send
one message later in the same chat. Use `--at 2027-01-12T12:00` for a local
time in the browser’s time zone or `--at 2027-01-12T12:00:00-05:00 --zone America/New_York`
for a specific offset. Identical requests during the same turn return the same
pending schedule. Automated turns cannot schedule more follow-ups.

The CLI sends `GET /chats/{id}`, `POST /follow-ups` and `POST /uploads` to `https://flora.internal`.
The host checks the saved repository ID and private visibility for each upload.
It requests a Contents write token scoped to that repository and commits the
file through the GitHub Contents API. Only the authenticated GitHub settings
route requests a repository creation token.

Checkout gives each chat separate seven-day credentials for the Flora API and
the GitHub broker. The CLI trusts the private CA and reads its credential from
`/home/flora/.flora-token`. Git and `gh` use `flora-github.internal` and the
credential in `gh`'s configuration. Only the host has the upstream GitHub token.
GitHub enforces the permissions of the configured connection. The project
repository list controls which repositories Flora checks out.

Every startup creates or validates an app-owned labeled bridge, private CA and
device-bound TLS broker on its inspected gateway port 443. Each agent joins exactly
that bridge and receives hosts entries for both names pointing to the gateway and the
public CA. No daemon DNS or public domain is needed. Network/alias drift blocks
adoption, restart, stop and recovery; missing saved networks are never silently
recreated. The online CA signer renews broker leaves under the same saved trust.
Private keys and the storage root never enter container mounts.

Browser HTTP stays on loopback behind external HTTPS such as Tailscale Serve or an
existing proxy. That choice does not change private runtime management. Linux root
or `CAP_NET_RAW` plus `CAP_NET_BIND_SERVICE` is still needed for the private broker.
See [installation instructions](../INSTALL.md).

Construct `githubbroker.NewAccess` with the store, Docker client, private hostname,
CA PEM, and optional commit author override, then pass it to `provisioning.New`.
This is the provisioning checkout callback used by browser chat startup.
It clones core repositories into separate directories under `/workspace`, creates
chat branches, records each resolved starting SHA, and releases setup only after
persistence succeeds. Checkout failure stops the container and retains bounded output in the
chat's host-side `logs/checkout.log` and activity records. Retrying preserves a
completed checkout, its original starting SHA, and local edits.
Projects require at least one core repository. A single repository uses
`/workspace` directly. Multiple repositories use `/workspace/repos/OWNER/REPO`.
Agents can use `gh repo clone` or HTTPS `git clone` anywhere in the workspace.
After a Git fetch through the broker, Changes looks for matching checkouts and
records the initial HEAD from each clone's reflog. This includes repositories
outside the project list. Later fetches preserve the starting commit.

Git remotes and configuration contain only the broker hostname and revocable
credential. Normal HTTPS Git and `gh` REST/GraphQL traffic goes to fixed GitHub
destinations without query rewriting or operation restrictions. The broker follows one HTTPS
redirect for GitHub Actions job logs on supported download hosts without sending
credentials. It rejects other redirects. During an active turn, it records PR
creation responses and Git branch pushes for CI monitoring. The host checks
GitHub for the current head and check results before resuming a chat to repair
a failure. Watches end after success, closure, three unsuccessful repairs or
two hours. You can stop a watch on the PR card. SSH, Git LFS, and
external asset downloads are not provided by this transport. Outbound container
network access is otherwise unchanged.

Explicitly stopping a chat or failing checkout revokes both credentials. Starting
renews them. GitHub token replacement in installation settings takes effect on the next upstream
request without replacing container credentials. Saved credential digests survive
host process restart. There is no automatic renewal while a container runs. Expiry
requires an explicit start to renew. Every `Start`, even for an already running
container, replaces both credentials. Wait for running Flora and GitHub commands to finish first.
Use `Endpoint` to retrieve a running container's address without rotating access.
Revocation blocks new requests, not already accepted upstream work. A stolen GitHub broker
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
