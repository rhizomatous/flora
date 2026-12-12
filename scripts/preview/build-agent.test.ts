import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { test } from "vitest";

import { agentBase } from "./build-agent.ts";

const image = "mcr.microsoft.com/devcontainers/typescript-node:22-bookworm";

test("selects the pinned TypeScript stage from either JSONC location in order", async ({
  onTestFinished,
}) => {
  const repo = await mkdtemp(join(tmpdir(), "flora-repo-"));
  onTestFinished(async () => {
    await rm(repo, { recursive: true });
  });
  assert.equal(await agentBase(repo), "alpine");
  const root = join(repo, ".devcontainer.json");
  await writeFile(root, JSON.stringify({ image }));
  assert.equal(await agentBase(repo), "typescript");
  await writeFile(root, "invalid");
  const folder = join(repo, ".devcontainer");
  await mkdir(folder);
  await writeFile(
    join(folder, "devcontainer.json"),
    `{ // Node 22
    "image": "${image}",
    "customizations": {"vscode": {}},
  }`,
  );
  assert.equal(await agentBase(repo), "typescript");
});

test("rejects unknown images, extra directives, malformed configs and symlinks", async ({
  onTestFinished,
}) => {
  const repo = await mkdtemp(join(tmpdir(), "flora-repo-"));
  onTestFinished(async () => {
    await rm(repo, { recursive: true });
  });
  const root = join(repo, ".devcontainer.json");
  for (const text of [
    JSON.stringify({ image: `${image}-other` }),
    JSON.stringify({ image, initializeCommand: "echo host" }),
    JSON.stringify({ image, privileged: true }),
    `{"image":"other","image":"${image}"}`,
    `{"image":"${image}"`,
  ]) {
    await writeFile(root, text);
    await assert.rejects(agentBase(repo));
  }
  await writeFile(root, JSON.stringify({ image }));
  await symlink(repo, join(repo, ".devcontainer"));
  await assert.rejects(agentBase(repo), /directory/);
});
