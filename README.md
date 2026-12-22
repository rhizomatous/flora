# Flora <img src="florets/src/assets/flora.svg" width="32" height="32" alt="" />

A self-hosted autonomous coding agent. Describe a task, let the agent work, then
return to review its changes and open a draft pull request.

**Status:** authenticated projects and persistent browser chats with full activity,
follow-ups, agent questions, reconnectable saved events, and separate interrupt
and machine stop controls. Agent execution uses the pinned agent image and
private host-side GitHub transport. Changes review retains committed and uncommitted
diffs and verified PR links. Restart reconciliation reconnects to surviving work;
failed execution requires explicit new input and is never automatically replayed.
Multi-repository projects, capacity controls, settings, and completion notifications
are implemented. Release acceptance and publication are tracked on the roadmap.
See [agent setup](agent/README.md), the [roadmap](https://github.com/rhizomatous/flora/issues/20)
and [product requirements](specs/PRD.md).

## Develop

For Linux installation, provide local rootful Docker and Tailscale Serve or an
existing HTTPS proxy in front of loopback HTTP 8080. The POSIX shell installer
downloads the most recent published release for amd64 or arm64, including
prereleases, verifies it, installs Flora and starts a systemd service. An explicit
version is optional. See the [installation and operations guide](INSTALL.md) for
the one-command install, prerequisites, release availability and offline recovery.

The [devcontainer](.devcontainer/devcontainer.json) uses the same Nix tools as
the development shell. To use it in a Flora chat, [trust the branch](INSTALL.md#trusted-devcontainers)
and choose **Devcontainer** in New chat. The devcontainer runs `make deps`
automatically after checkout. Once setup finishes, run `make check smoke build-linux`.
Rebuild the devcontainer after changing `flake.nix` or `flake.lock`.

To develop on your host, install [Nix](https://nixos.org/download/) with flakes
and `nix-command` enabled.
The committed `flake.lock` pins the development environment on Linux (x86-64 and
ARM64) and macOS (ARM64): Go 1.26, Node.js 24 with npm, Make, Git, curl, jq, and
ripgrep. The flake also declares Intel macOS, but the current nixpkgs pin has
dropped support for it, so that shell cannot currently be evaluated.
Make and Git support the build and source workflows; curl and jq are useful for
calling the backend and inspecting JSON responses, and ripgrep searches the
Go/TypeScript source tree. The scripts do not require these last three tools.

```sh
nix develop
make deps
make check smoke build-linux
# On Linux with Docker and a locally built agent image:
sudo ./bin/flora -public-url https://flora.example.com -agent-image IMAGE@sha256:DIGEST
```

Put an HTTPS reverse proxy in front of <http://127.0.0.1:8080> and open the
`-public-url` address. This required flag is the browser origin used to reject
cross-site changes. Forwarded headers are not trusted. Secure session cookies
require HTTPS, including during browser development. The server binds to loopback
by default; override with `-listen 127.0.0.1:9000`. It handles SIGINT/SIGTERM gracefully.
Storage defaults to `./flora-data`; set `-data-dir /absolute/path/to/private/data`
for a stable service location. Keep this directory on persistent local storage,
owned by the application user, outside any agent mount. Unusable storage or an
unsupported newer schema prevents startup before HTTP begins listening.
Unit checks do not need Docker or provider credentials. Running the app requires
Linux, local rootful Docker and a pinned agent image.

Open the **Flora setup URL** printed in your terminal by the installer. For a
manual launch, open the URL in `data-dir/deployment/setup-link` as the host owner.
The secret stays in the URL fragment and is removed before exchange for a
restricted setup cookie. The link and browser access expire 24 hours after the
link is created. Reopen the link or reload the browser to resume setup. Creating
the administrator closes setup access in every browser.

To display the current link or replace a lost or expired one, run the installed
binary from an interactive host terminal:

```sh
sudo /opt/flora/flora -data-dir /var/lib/flora -public-url https://flora.example.com -setup-link show
sudo /opt/flora/flora -data-dir /var/lib/flora -public-url https://flora.example.com -setup-link replace
```

Flora can keep running. Use the same data directory and public URL as the service.
When Flora is stopped, also use its credential key options. Replacement revokes
previous links and browser setup cookies. An existing administrator cannot be
replaced through setup. Commands display links only in the terminal, never
redirected output or service logs.
Only the first account creation succeeds. Sessions expire seven days after login by default;
logout immediately revokes that session on the server. All API data routes require
authentication, except health and account status. Login and setup require the
configured same-origin HTTPS address.

Passkeys are available during setup and under **Settings → Security**. Flora derives
its relying-party ID from the DNS hostname in `-public-url`, with the exact HTTPS
origin (including a non-default port) used for verification. IP-address deployments
can use passwords. Register multiple passkeys for spare access; the last passkey
cannot be removed from a passkey-only account.

### Account recovery

Open **Recover account** on the sign-in screen for recovery help. If all sign-in methods are lost, run this command from an interactive host terminal:

```sh
sudo /opt/flora/flora -data-dir /var/lib/flora -public-url https://flora.example.com -recover-account
```

Use the service's data directory, public URL, and credential key options. The
command works while Flora is running or stopped and prints a 15-minute recovery
link only to the terminal. Each new link invalidates the previous link. Open it
to register a replacement passkey or set a new password. Completing recovery
revokes all sessions and removes old passkeys and the old password, while keeping
projects, chats, and settings. The link is consumed only on successful recovery.
For an address change, restart Flora with the new `-public-url`, then issue a
recovery link using that address and enroll a passkey there. Existing passwords
still work after an address change.

### Connections

Open **Connections → GitHub** and choose **Connect GitHub** to create an App you own, then install it
and select repositories on GitHub. Flora supplies the URLs and saves credentials
automatically. The GitHub page shows pending organization approvals and available
repositories. App tokens renew on the host; webhooks and a central service are
not required.

Models accepts OpenAI, Anthropic, and Google API keys and discovers their
available models automatically. Configure multiple providers and choose the
default on the Models page. Blank keys
keep the selected provider's saved key. Default changes affect future chats; existing
chats retain their saved provider and model.

Choose a model and its supported reasoning effort in the chat composer. OpenCode
supplies the available models, reasoning variants, and attachment capabilities.
New-chat discovery uses a short-lived instance of the pinned image without a
checkout or setup script, and caches its metadata. Running chats use their own
runtime. Discovery creates no sessions and requests no inference. A selection
applies when the next message is accepted, and cannot change an active turn. Chats
retain their last accepted selection. Automations can save a model and reasoning
override in their Instructions panel. Without an override, new-chat automations
use the installation default and same-chat automations retain that chat's selection.

HTTP responses expose non-secret settings and whether each key is saved, never key values.
Recoverable credentials use AES-256-GCM in SQLite. The owner-only encryption key
is outside the data directory, at `data-dir.key` by default. Set
`-credential-key-file /private/path/key` to choose another location. Keep key
backups separate from database backups. Missing or wrong keys prevent startup.
See [credential storage and recovery](INSTALL.md#credential-storage-and-recovery)
for rotation, backup and lost-key limits. Never mount the storage
directory or encryption key into agents.

Open **Settings** for Notifications, Security, Chat defaults, and
System, alongside Connections, Models, MCP servers, and Projects.

**Notifications** includes sound preview, a test notification, and system notifications
for this browser. Chats notify you when work completes, fails, or requests your input.
The chat list keeps unread and attention indicators without showing chat-event toasts.
Flora must remain open to receive new notifications.

Manage environment variables under **Projects → Edit settings → Environment variables**.
New chats use the project’s variables and can add or override values for **This chat**.

**Chat defaults** controls CPU, memory, setup timeout, and Git author, with process
limits under Advanced. These values are saved with each new chat. Existing chat
snapshots are unchanged, including on restart. Older chats keep the original defaults.
**System** controls machine capacity and the continuous-work limit. Capacity
applies to future starts without stopping running machines. An explicit
`-max-running` flag overrides the saved cap until removed and Flora restarted.
The continuous-work limit applies to all active work at the next check.
**Security** controls passkeys and session duration; duration changes affect new
logins, never existing expiry times.
Message-size and inline-diff limits remain enforced by the backend.

**Settings → System → Check dependencies** probes storage, Docker, the local agent image and credential
metadata without generating model responses, pulling images or writing to GitHub.
Successful metadata validation does not establish inference quota or repository
write access. Setup and agent failures remain visible in each chat's saved activity.

### Automations

Open **Automations** to run instructions for a project on a recurring schedule,
on GitHub events, or both. Each trigger can start a run. Choose a fresh chat
each time or a dedicated chat that keeps its workspace and history.

Choose **Add trigger** and **GitHub** to select a repository and event. PR and
issue triggers require the GitHub username of a person with write access.
Check triggers watch GitHub Actions on the project's base branch. Set a daily
limit for GitHub runs. Flora polls once a minute and ignores events from before
the latest save. Polling can miss short-lived changes and intermediate commits.

For example, choose **PR review submitted** and **Changes requested**, then
enter the reviewer's username. Remove the schedule to run only on reviews.
With only PR triggers, choose **The opening chat** to resume the chat that
opened each PR. Flora needs a record of the PR creation and a matching push
from that chat. It waits up to two hours from the event for a busy chat, then
skips the run. A changed PR head also skips the review.

**Run now** starts work even when an automation is paused. It is unavailable
for the opening chat because there is no PR to identify it. Pause prevents
future automatic runs. Stop current work from its chat.

Run history records completion, failures, waits, and skipped occurrences and links
to each run in its chat. Overlapping scheduled runs are skipped. After downtime, Flora records a missed schedule
as skipped and moves to the next scheduled time, with a one-minute allowance
for normal scheduling delays. Local
times follow daylight saving changes: a nonexistent time is skipped, and a
repeated time runs once. Flora must be running with its agent service configured.

Machines started by automations stop after their changes are saved, freeing
capacity while keeping their workspace and chat history for follow-ups. User
follow-ups prevent automatic cleanup from taking over that chat. Failed or waiting
runs remain available for inspection and explicit recovery. Schedules and run
records persist in SQLite. Restarting Flora never resends a claimed run.

### Shared UI preview

Run `npm ci`, then `npm run preview:chat` and open the loopback URL printed by Vite.
Projects, chats, pull requests, and automations share one demo dataset.
The sidebar includes working, completed, waiting-for-an-answer, recovered-failure,
and long-response chats. The preview uses the real app components, API requests,
and EventSource connection. Its toolbar can replay, pause, or resume the working
chat. Reload restores hidden controls. Playback is shared by tabs on that dev server.

This mode needs no backend, Docker, credentials, or model access. All API routes
are intercepted locally and unknown routes never reach an installation. Automation
forms, pause/resume, and Run now work in memory. Simulated runs appear in the same
chat list and run history, and reset when the preview server restarts. Schedules
do not execute automatically. Other mutations return a read-only error. Changed-file review data is illustrative. The preview
plugin and fixtures are not included in production builds.

Message and question fixtures were captured from Flora's pinned OpenCode 2.5.1
server using a local deterministic Anthropic-compatible provider. OpenCode executes
the tools and produces the payloads; only the temporary workspace path is replaced
with `/workspace`. The committed captures are checked against that exact SDK version.
Flora's saved-message and activity envelopes are constructed separately, since the
browser does not consume OpenCode's API directly. This is a UI fixture, not a claim
that the sample prose came from a live model.

To recapture, install OpenCode **2.5.1** separately, then run
`OPENCODE_BIN=/absolute/path/to/opencode npm run preview:capture` followed by
`npm run format` and `npm run check`. The capture command rejects other versions,
uses temporary HOME/XDG directories, disables project config,
and supplies only a local provider with a fake key. It runs a bounded shell check
and a missing-file read in its temporary workspace. No existing OpenCode sessions
or credentials are used. Update the image, SDK pin, and captures together when
changing the runtime version.

### Enable agent execution

Build the pinned image as described in `agent/README.md`, then supply
`-agent-image` with its digest-pinned reference. For a local build, also supply
`-agent-image-digest` with its recorded `name@sha256:...` identity and
`-agent-image-id` with the expected Docker content ID. New machines use OpenCode 2.5.1.
Existing chats keep their saved image and OpenCode version. Docker must run on the same host as Flora's
storage. `-docker-socket` defaults to `/var/run/docker.sock`.

Every app startup manages an owned private Docker bridge and broker CA, independent
of browser HTTPS. The broker uses the bridge gateway on TCP 443 and binds to the
bridge device, requiring root or CAP_NET_RAW plus CAP_NET_BIND_SERVICE. Agents
receive the private hostname mapping and public CA automatically. The
App private key and installation tokens stay on the host. See the installation guide.

After saving installation credentials and connecting a project with one core
repository, choose **Start chat**. New containers receive the chat's saved model and its provider's key. Replacing a saved key does not change an existing
container's environment. Follow-ups use the existing endpoint, workspace, and
OpenCode session without rotating its git/gh capability.

Messages accept up to 128 KiB of decoded UTF-8 by default, editable in settings. An accepted request identity
deduplicates retries, including after completion. New requests during active
work are rejected instead of queued. Browser disconnection does not cancel work;
saved events replay in order on reconnect. OpenCode has no upstream replay cursor,
so a runtime stream disconnection records a visible capture gap. Uncertain
delivery remains blocked and is never automatically resent. Saved status alone
does not prove runtime liveness after an application restart. Before delivering a
follow-up, Flora checks that the existing runtime session is idle. An uncertain
or busy runtime remains blocked until an explicit interrupt or container stop.

**Interrupt current work** keeps the machine running. Flora interrupts the main
session and active subagents, waits for work to end, reloads the workspace, and
checks that tool processes have exited. OpenCode 2.5.1 no longer runs built-in
language servers. Background jobs or custom
services that survive resource shutdown can prevent confirmation. A service still
starting during disposal may also survive and require a machine stop. The chat
remains blocked until teardown is confirmed. Question replies are also blocked
after capture has been abandoned, so they cannot restart unmonitored work. Interrupt during
preparation requires a machine stop because no OpenCode session exists to abort yet.
**Stop machine** frees capacity after Docker confirms the stop. Both controls
preserve workspace, chat history, and saved activity. Send a new message to resume
a stopped chat in the same machine and OpenCode session. Successful setup does not rerun,
and the interrupted turn is never automatically replayed. Missing machines are
not automatically replaced.

Setup progress uses bounded previews, capped at 1 MiB of saved progress plus a
final preview. When setup ends, Flora retains the complete redacted output once
as an authenticated log download. Preview omissions and full-log capture failures
are explicit in the saved activity. Waiting for a user question pauses the
continuous-activity timer; provider retries still count as active work.
The active turn checks pending questions independently of the browser and SSE.
Failed checks preserve known waits, and stale checks cannot undo newer questions
or confirmed answers.

OpenCode 2.5.1 acknowledges prompts and commands before execution finishes.
Flora tracks live events and reads paginated history while it waits for the agent
and its subagents. A failed completion check leaves delivery uncertain. Flora
never resends the message automatically.

For a no-paid-provider runtime integration check, build a uniquely named local
agent image and run `FLORA_CHAT_TEST_IMAGE=<local-tag> go -C backend test -v
-run TestChatDocker ./internal/chat` inside the Nix shell. It uses a local
Anthropic-compatible fixture with the real pinned runtime, setup, Git workspace,
shell commands, questions, subagents, usage, interruptions, and follow-ups.
On native Linux, set `FLORA_CHAT_PROVIDER_HOST` to a host address reachable from
the container. To check a stopped chat across the upgrade, also set
`FLORA_CHAT_V1_IMAGE` to a local Flora image with OpenCode 1.2.27 and run
`TestSavedImageUpgradeDocker` in the same package.

For the Chromium app check, run `npx playwright install chromium` and
`make browser` in the Nix shell. This launches the compiled UI against the real
authenticated app APIs and a deterministic runtime HTTP fixture. It checks chat
creation, reload during execution, question/answer, full output/model metadata, follow-up,
reconnect, grouped listing, mobile width, and logout protection.

For fast frontend iteration, run `npm run dev` inside the development shell.
Vite serves the web app and proxies `/api` to a backend on port 8080. For interactive
login, proxy Vite through HTTPS and use that origin as `-public-url`. After a web
change, rebuild the Go binary to update its embedded production assets.

| Command | Purpose |
| --- | --- |
| `make deps` | Install exact npm lockfile dependencies and download Go modules |
| `make web` | Type-check and compile the React app into Go's embed directory |
| `make build` | Build web assets and the native `bin/flora` binary |
| `make check` | Build web, check TypeScript and Go formatting, run vet and Go tests |
| `make smoke` | Build and exercise the native binary from outside the source tree |
| `make build-linux` | Build standalone Linux binaries for amd64 and arm64 |

GitHub Actions uses Nx to select tasks from the whole PR diff. Main-branch pushes
run every check. On pull requests, Nx selects the preview, backend, and
Florets browser suites separately. Web app changes run both app suites, binary
smoke tests, and packaging. Changes to the preview server run the preview suite
and frontend checks. Florets component changes also run the styleguide and its
browser checks.

Go source changes run Go, backend browser, smoke, container, and packaging
checks. Edits confined to Go tests keep Go, race, and container checks.
Shared configuration triggers all checks. Documentation-only edits to the
root README skip runtime checks.

Inside the Nix shell after `make deps`, inspect or run tasks with:

```sh
npx nx affected -t frontend-check,styleguide,go-check,race,smoke --base=origin/main --graph
npx nx affected -t frontend-check,styleguide,go-check,race,smoke --base=origin/main
npx nx run-many -t browser,preview-browser --parallel=2
npx nx graph
```

Nx caches web and styleguide builds locally in `.nx/cache`. Tests run fresh when
selected. Task inputs are declared in `nx.json`, package manifests, and
`project.json` files. Container and packaging tasks require a disposable native Linux runner
with Docker. Packaging also requires systemd, shellcheck, and sudo.
The `result` CI job fails if task selection or any check fails or is cancelled.
It can be used as the required branch check.

The Make commands remain available. One-shot commands work too:
`nix develop --command make check smoke build-linux`. Before newly created Nix
files are tracked by Git, use `nix develop path:.` so Nix includes them.

### Tests

Run `npm test` for Vitest tests, or `npm run test:watch` while editing. Frontend
unit tests live beside their source in `web/src/`; documentation utility tests
live in `florets/docs/src/`. Preview server integration tests live beside the
preview tooling in `scripts/preview/`.

Browser tests use Playwright Test and live in `web/tests/`. Install Chromium with
`npx playwright install --with-deps --only-shell chromium`, then run
`npm run test:browser` (or `make browser`) for the full browser suite. Playwright
starts the preview server only for preview tests. Backend tests request the cached
Nx `backend:browser-build` target, which builds the frontend and fixture executable
as needed. CI declares that target as a browser-check dependency, sharing the
frontend build with Go checks.
A Playwright fixture starts a fresh Go process for each backend test, with its
own temporary database, fake runtime, and HTTPS app server. It stops the process
after the test. The process also cleans up when its parent closes stdin.
The fixture executable is excluded from normal builds by the `browserfixture`
build tag. Backend logs are saved with the test's output.

Use `npm run test:browser -- --project=preview` for preview scenarios without a
Go build. Use `npm run test:browser -- --project=backend` to run backend scenarios
without starting a preview server, or
`npm run test:browser -- --project=backend changes.spec.ts` to run one file.
Playwright's `--ui`, `--debug`, and `--grep` options work with the same command.
Failed browser tests save traces and screenshots in `test-results/`. The Nx
targets `flora:preview-browser` and `backend:browser` use separate `preview/` and
`backend/` subdirectories so they can run together. CI runs preview tests on a
separate runner with two workers. Each starts its own Vite server so playback
controls only affect that worker. Set `FLORA_PREVIEW_URL` to use an existing
server with one worker.
The `@flora/florets:browser` target checks the built styleguide.
Use `npx playwright show-trace <trace.zip>` to inspect a saved trace.

Go tests stay beside their source. The standalone CLI smoke tests use Node's
test runner (`make smoke`), and release and installer tests stay with their
Python and shell tooling in `scripts/`.

### Automatic shell activation with direnv (optional)

Install [direnv](https://direnv.net/) and
[nix-direnv](https://github.com/nix-community/nix-direnv) on your host, outside
the development shell. For example, using Nix's default user profile:

```sh
nix profile add nixpkgs#direnv nixpkgs#nix-direnv
```

Add `eval "$(direnv hook zsh)"` to `~/.zshrc` (or
`eval "$(direnv hook bash)"` to `~/.bashrc`). Add this line to
`~/.config/direnv/direnvrc`, creating the directory and file if needed:

```sh
source "$HOME/.nix-profile/share/nix-direnv/direnvrc"
```

If you install nix-direnv another way, use its installed `direnvrc` path instead;
skip this line if your host configuration already enables nix-direnv. Restart
your shell, then run this once from the repository root after reviewing `.envrc`:

```sh
direnv allow
```

The committed `.envrc` uses `use flake` to load the same locked environment as
`nix develop`. Direnv activates it when you enter the repository and restores
your environment when you leave; nix-direnv caches it for faster re-entry.
Local `.direnv/` state is ignored. Re-run `direnv allow` after approving changes
to `.envrc`. Manual `nix develop` and CI do not need direnv or any host hook.

### Florets documentation

Run `npm run docs:dev` to browse the documentation at <http://127.0.0.1:5176>.
The site lives in `florets/docs/` and uses the library directly. Searchable component
and AI pattern pages include live examples, copyable source, and on-page navigation.
Foundation pages cover setup, themes, typography, and identity. Full-page sidebar
examples run in isolated preview frames. The site supports light and dark themes
and mobile navigation, and needs no backend. Import components from `@flora/florets`
and the shared theme from `@flora/florets/styles.css`. The `@flora/florets/ai` entry
point uses the same components and theme. `florets/components.json` records the
Base UI/Nova registry configuration. Component demos live in
`florets/docs/src/examples/components/`; `florets/docs/src/docs-data.ts` supplies their
names and descriptions for navigation and search.
Use `npm run docs:build` to produce a standalone static site in `florets/docs-dist/`,
and `npm run docs:preview` to preview that build. Run `npm run docs:test` after building
to check component rendering, keyboard navigation, and popup focus in Chromium.
`make check` builds the guide too.

## Repository layout

- `backend/`: Go module, HTTP server, executable, and embedded web assets.
- `web/`: React/TypeScript application, built with Vite and Tailwind.
- `florets/`: shared shadcn Base UI/Nova components, AI elements, and theme.
- `agent/`: pinned agent image and container integration checks.
- `specs/`: authoritative product requirements and visual direction.
- `scripts/`: release, installer, preview, and standalone-binary tooling and their tests.

Npm workspaces and Make provide the small amount of build coordination needed.
Generated assets, dependencies, and binaries are ignored. `make web` must precede
direct Go commands because `go:embed` requires its input files to exist; Make's
build/check targets enforce this order. There is no placeholder bundle to hide a
missing frontend build.

## Single-binary contract

Vite outputs into `backend/internal/webassets/dist/`; Go embeds the complete build
at compile time. Copying only `bin/flora-linux-amd64` (or the ARM64 equivalent) to
a Linux host is sufficient to run the application. Chat execution also needs Docker,
the pinned agent image, and the configuration in the installation guide. No Node.js,
source tree, external asset directory, C runtime, or SQLite shared library is needed
at runtime.

SQLite uses [`modernc.org/sqlite`](https://pkg.go.dev/modernc.org/sqlite), a pure-Go
`database/sql` driver. All production builds and checks use `CGO_ENABLED=0`.
Embedded SQL migrations initialize the product schema at startup. Storage tests
cover reopen persistence, immutable chat configuration, request deduplication,
concurrent submissions, rollback, and migration failures. The health route is
process liveness only; it does not claim runtime or container readiness.

`flake.lock`, `package-lock.json`, and `backend/go.mod`/`go.sum` pin tooling and
dependencies. Builds use `GOTOOLCHAIN=local` and readonly Go modules. To update,
deliberately update the relevant lockfile, then rerun the documented checks.
The initial build downloads dependencies; it is not an offline Nix derivation.

## Context compaction

Open Context in a chat's composer to choose an earlier token threshold or restore
the agent default. Choices are saved per chat and model, survive restart, and
apply to the next accepted message. Switching models uses that model's saved
choice or its agent default. Active work keeps its accepted setting. Subagents
share the agent's token reserve, so their threshold depends on their own
model's input limit.

OpenCode 2.5.1 uses the smaller of the model's positive input and context limits,
or the only limit available. It reserves 15% of that window, rounded down, with
a minimum reserve of 16,000 tokens for windows of at least 32,000 tokens.
Flora offers thresholds from 1 token through the remaining window. Older chats
using OpenCode 1.2.27 still need an explicit input limit for custom thresholds.
Reported context usage reflects the latest main-session call. Unknown context
limits have no percentage.

Run `OPENCODE_BIN=/path/to/opencode-2.5.1 node scripts/check-compaction.ts` to
verify the pinned binary with a temporary home and a local provider. The fixture
compares default and custom compaction, restarts the server, and checks that
history survives and the agent receives the summary on continuation.
