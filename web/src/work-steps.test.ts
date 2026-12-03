import assert from "node:assert/strict";

import { test } from "vitest";

import type { Part } from "./chat-schemas.ts";
import {
  countEditedFiles,
  editedFilesFromPart,
  formatToolTitle,
  formatWorkspacePath,
  groupWorkHistory,
  isDirectoryRead,
  isEnvironmentSetupPart,
  isInternalPlumbingPart,
  parseReasoningSummary,
  resolveContainerPath,
  workGroupLabel,
} from "./work-steps.ts";

function completedTool(tool: string, input: Record<string, unknown>, title?: string): Part {
  return {
    type: "tool",
    tool,
    state: {
      status: "completed",
      ...(title === undefined ? {} : { title }),
      input,
    },
  };
}

test("container paths resolve cleanly without escaping workspace with relative prefixes", () => {
  assert.equal(
    resolveContainerPath("../home/flora/.flora-repositories.json"),
    "/home/flora/.flora-repositories.json",
  );
  assert.equal(formatWorkspacePath("../home/flora/.bun/bin"), "~/.bun/bin");
  assert.equal(formatWorkspacePath("../home/flora"), "~");
  assert.equal(formatWorkspacePath("../etc/os-release"), "/etc/os-release");
  assert.equal(formatWorkspacePath("../tmp/rhizome-light.png"), "/tmp/rhizome-light.png");
  assert.equal(formatWorkspacePath("/workspace"), "workspace");
  assert.equal(formatWorkspacePath("/workspace/css/tokens.css"), "css/tokens.css");
  assert.equal(formatWorkspacePath("css/tokens.css"), "css/tokens.css");
});

test("tool titles prepend clear verbs for path-based tools and keep custom labels intact", () => {
  assert.equal(
    formatToolTitle(
      completedTool("read", { filePath: "/workspace/css/tokens.css" }, "css/tokens.css"),
    ),
    "Read css/tokens.css",
  );
  assert.equal(
    formatToolTitle(
      completedTool("read", { filePath: "/workspace/config.ts" }, "Read configuration"),
    ),
    "Read configuration",
  );
  assert.equal(
    formatToolTitle(completedTool("read", { filePath: "/tmp/preview.png" }, "../tmp/preview.png")),
    "Read /tmp/preview.png",
  );
  const dirRead: Part = {
    type: "tool",
    tool: "read",
    state: {
      status: "completed",
      title: "",
      input: { filePath: "/workspace" },
      output: "<path>/workspace</path>\n<type>directory</type>\n<entries>\napp/\n</entries>",
    },
  };
  assert.equal(isDirectoryRead(dirRead), true);
  assert.equal(formatToolTitle(dirRead), "Listed workspace");
  assert.equal(
    formatToolTitle(completedTool("glob", { path: "/workspace/app", pattern: "**/*.css" }, "app")),
    "Listed app",
  );
  assert.equal(
    formatToolTitle(completedTool("grep", { path: "/workspace/app", pattern: "--accent" })),
    'Searched "--accent" in app',
  );
  assert.equal(formatToolTitle(completedTool("grep", { pattern: "TODO" })), 'Searched "TODO"');
  assert.equal(
    formatToolTitle(completedTool("edit", { filePath: "/workspace/app/page.tsx" }, "app/page.tsx")),
    "Edited app/page.tsx",
  );
  assert.equal(
    formatToolTitle(completedTool("write", { filePath: "/workspace/src/note.txt" })),
    "Wrote src/note.txt",
  );
  assert.equal(
    formatToolTitle(
      completedTool(
        "bash",
        { command: "bun run build", description: "Builds production website bundle" },
        "Builds production website bundle",
      ),
    ),
    "Builds production website bundle",
  );
});

test("reasoning summaries extract leading bold headlines and keep plain thoughts intact", () => {
  assert.deepEqual(
    parseReasoningSummary("**Deciding on a green palette**\n\nUse forest and sage tokens."),
    { headline: "Deciding on a green palette", body: "Use forest and sage tokens." },
  );
  assert.deepEqual(parseReasoningSummary("**Checking styles**"), {
    headline: "Checking styles",
    body: "",
  });
  assert.deepEqual(parseReasoningSummary("Inspecting package files first."), {
    body: "Inspecting package files first.",
  });
});

test("edited file extraction handles apply_patch, edit, and write tools", () => {
  const patch = completedTool(
    "apply_patch",
    {},
    "Success. Updated the following files:\nM css/tokens.css\nM app/page.module.css\nA public/icon.svg",
  );
  assert.deepEqual(editedFilesFromPart(patch), [
    "css/tokens.css",
    "app/page.module.css",
    "public/icon.svg",
  ]);
  const edit = completedTool("edit", { filePath: "/workspace/css/tokens.css" });
  assert.equal(countEditedFiles([{ part: patch }, { part: edit }]), 3);
});

test("internal Flora metadata reads are detected only when completed without error", () => {
  assert.equal(
    isInternalPlumbingPart(
      completedTool(
        "read",
        { filePath: "/home/flora/.flora-repositories.json" },
        "../home/flora/.flora-repositories.json",
      ),
    ),
    true,
  );
  assert.equal(
    isInternalPlumbingPart(completedTool("read", { filePath: "/home/flora/.flora-github.env" })),
    true,
  );
  assert.equal(
    isInternalPlumbingPart(completedTool("read", { filePath: "/home/flora/bin/flora-repository" })),
    true,
  );
  assert.equal(
    isInternalPlumbingPart({
      type: "tool",
      tool: "read",
      state: {
        status: "error",
        error: "Permission denied",
        input: { filePath: "/home/flora/.flora-repositories.json" },
      },
    }),
    false,
  );
  assert.equal(
    isInternalPlumbingPart(completedTool("read", { filePath: "/workspace/package.json" })),
    false,
  );
});

test("environment setup classifier matches full-path installers and probes while keeping project checks visible", () => {
  assert.equal(
    isEnvironmentSetupPart(completedTool("read", { filePath: "/home/flora/.bun" })),
    true,
  );
  assert.equal(
    isEnvironmentSetupPart(completedTool("read", { filePath: "/etc/os-release" })),
    true,
  );
  assert.equal(
    isEnvironmentSetupPart(completedTool("read", { filePath: "/tmp/rhizome-light.png" })),
    false,
  );
  assert.equal(
    isEnvironmentSetupPart(completedTool("read", { filePath: "/workspace/flake.nix" })),
    false,
  );
  for (const command of [
    "command -v bun node npm",
    "which curl wget",
    "command -v bun || curl -fsSL https://bun.sh/install | bash",
    "/home/flora/.bun/bin/bun install --frozen-lockfile",
    "/home/flora/.bun/bin/bunx playwright --version",
    "/home/flora/.bun/bin/bun x playwright --version",
    "/home/flora/.bun/bin/bun x playwright install chromium",
    "sudo apk add --no-cache chromium",
    "mkdir -p /tmp/shots && ls -la /tmp/shots",
  ]) {
    assert.equal(isEnvironmentSetupPart(completedTool("bash", { command })), true, command);
  }
  for (const command of [
    "bun run lint",
    "/home/flora/.bun/bin/bun run typecheck",
    "npx vitest run",
    "/home/flora/.bun/bin/bun run build",
    "git status --short",
    "gh pr create --fill",
    "node /tmp/capture.mjs",
  ]) {
    assert.equal(isEnvironmentSetupPart(completedTool("bash", { command })), false, command);
  }
});

test("consecutive exploration, check, git, and environment steps collapse while failures stay standalone", () => {
  const failedLint: Part = {
    type: "tool",
    tool: "bash",
    state: { status: "error", error: "Lint failed", input: { command: "bun run lint" } },
  };
  const steps = [
    { id: "r1", part: completedTool("read", { filePath: "/workspace/package.json" }) },
    { id: "g1", part: completedTool("glob", { path: "/workspace/app" }) },
    { id: "r2", part: completedTool("read", { filePath: "/workspace/css/tokens.css" }) },
    { id: "c1", part: completedTool("bash", { command: "/home/flora/.bun/bin/bun run lint" }) },
    {
      id: "c2",
      part: completedTool("bash", { command: "/home/flora/.bun/bin/bun run typecheck" }),
    },
    { id: "c3", part: failedLint },
    { id: "git1", part: completedTool("bash", { command: "git status --short" }) },
    { id: "git2", part: completedTool("bash", { command: "git diff --stat" }) },
    { id: "env1", part: completedTool("read", { filePath: "/home/flora/.bun" }) },
    {
      id: "env2",
      part: completedTool("bash", {
        command: "/home/flora/.bun/bin/bun install --frozen-lockfile",
      }),
    },
    { id: "solo", part: completedTool("read", { filePath: "/workspace/README.md" }) },
  ];
  const grouped = groupWorkHistory(steps);
  assert.deepEqual(
    grouped.map((item) =>
      item.kind === "group"
        ? `${item.groupKind}:${workGroupLabel(item.groupKind, item.steps)}`
        : item.step.id,
    ),
    [
      "exploration:Read 2 files, listed 1 directory",
      "checks:Ran 2 checks",
      "c3",
      "git:Checked repository state",
      "environment:Environment setup",
      "solo",
    ],
  );
});
