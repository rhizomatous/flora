import { spawn } from "node:child_process";
import { once } from "node:events";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { findNodeAtLocation, parseTree, type ParseError } from "jsonc-parser";

const typeScriptImage = "mcr.microsoft.com/devcontainers/typescript-node:22-bookworm";
const supported = new Set(["image", "name", "$schema", "customizations"]);

// Only a known Dockerfile stage reaches Docker. The checkout supplies neither
// the build context nor any commands, mounts or image references.
export async function agentBase(repo: string): Promise<"typescript" | "alpine"> {
  const checkout = await lstat(repo);
  if (!checkout.isDirectory()) {
    throw new Error("Expected a repository directory");
  }
  const folder = join(repo, ".devcontainer");
  const candidates = [join(repo, ".devcontainer.json")];
  const directory = await entry(folder);
  if (directory) {
    if (!directory.isDirectory()) {
      throw new Error("Expected .devcontainer to be a directory");
    }
    candidates.unshift(join(folder, "devcontainer.json"));
  }
  for (const path of candidates) {
    const file = await entry(path);
    if (!file) continue;
    if (!file.isFile() || file.size > 1024 * 1024) {
      throw new Error("Expected a regular devcontainer file of at most 1 MiB");
    }
    const errors: ParseError[] = [];
    const root = parseTree(await readFile(path, "utf8"), errors, {
      allowTrailingComma: true,
    });
    if (errors.length > 0 || root?.type !== "object") {
      throw new Error("Invalid devcontainer JSON");
    }
    const seen = new Set<string>();
    for (const property of root.children ?? []) {
      const key: unknown = property.children?.[0]?.value;
      if (typeof key !== "string" || !supported.has(key) || seen.has(key)) {
        throw new Error("Unsupported or duplicate devcontainer property");
      }
      seen.add(key);
    }
    if (findNodeAtLocation(root, ["image"])?.value !== typeScriptImage) {
      throw new Error(`Only ${typeScriptImage} is supported`);
    }
    return "typescript";
  }
  return "alpine";
}

async function entry(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
    throw error;
  }
}

if (import.meta.main) {
  const [repo, tag] = process.argv.slice(2);
  if (repo === undefined || tag === undefined) {
    throw new Error("Usage: node scripts/preview/build-agent.ts REPOSITORY IMAGE_TAG");
  }
  const base = await agentBase(repo);
  const context = fileURLToPath(new URL("../../agent/image", import.meta.url));
  const build = spawn(
    "docker",
    ["build", "--build-arg", `FLORA_BASE=${base}`, "-t", tag, context],
    {
      stdio: "inherit",
    },
  );
  await once(build, "close");
  process.exitCode = build.exitCode ?? 1;
}
