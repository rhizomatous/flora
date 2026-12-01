import assert from "node:assert/strict";

import { test } from "vitest";

import type { Part } from "./chat-schemas.ts";
import {
  formatWorkspacePath,
  groupWorkHistory,
  isEnvironmentSetupPart,
  isInternalPlumbingPart,
  resolveContainerPath,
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

test("environment setup classifier matches runtime probes and installers while keeping project checks visible", () => {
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
    "export PATH=$HOME/.bun/bin:$PATH && bun install --frozen-lockfile",
    "bun x playwright install chromium",
    "sudo apk add --no-cache chromium",
    "mkdir -p /tmp/shots && ls -la /tmp/shots",
  ]) {
    assert.equal(isEnvironmentSetupPart(completedTool("bash", { command })), true, command);
  }
  for (const command of [
    "bun run lint",
    "bun run typecheck",
    "npx vitest run",
    "bun run build",
    "git status --short",
    "gh pr create --fill",
    "node /tmp/capture.mjs",
  ]) {
    assert.equal(isEnvironmentSetupPart(completedTool("bash", { command })), false, command);
  }
});

test("consecutive environment setup steps collapse into one group while isolated steps stay flat", () => {
  const steps = [
    { id: "1", part: completedTool("bash", { command: "command -v bun" }) },
    { id: "2", part: completedTool("read", { filePath: "/workspace/flake.nix" }) },
    { id: "3", part: completedTool("read", { filePath: "/home/flora/.bun" }) },
    { id: "4", part: completedTool("bash", { command: "which curl" }) },
    {
      id: "5",
      part: completedTool("bash", { command: "curl -fsSL https://bun.sh/install | bash" }),
    },
    { id: "6", part: completedTool("bash", { command: "bun run test" }) },
  ];
  const grouped = groupWorkHistory(steps);
  assert.deepEqual(
    grouped.map((item) =>
      item.kind === "environment" ? `env:${item.steps.length}` : item.step.id,
    ),
    ["1", "2", "env:3", "6"],
  );
});
