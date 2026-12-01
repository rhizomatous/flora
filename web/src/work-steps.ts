import { type Part, toolDisplayInputSchema } from "./chat-schemas.ts";

const fileTools = new Set(["read", "glob", "grep", "list"]);

const internalPlumbingPrefixes = [
  "/home/flora/.flora-",
  "/home/flora/bin/flora-repository",
  "/home/flora/.config/gh",
  "/var/lib/flora-checkout.ready",
];

const containerSystemRoots = [
  "/home/flora",
  "/etc",
  "/usr",
  "/bin",
  "/sbin",
  "/lib",
  "/opt",
  "/var",
  "/proc",
  "/sys",
  "/root",
];

const versionTools = new Set([
  "node",
  "bun",
  "bunx",
  "npm",
  "npx",
  "pnpm",
  "yarn",
  "python",
  "python3",
  "gh",
  "git",
  "nix",
  "playwright",
  "chromium",
  "chromium-browser",
  "google-chrome",
  "curl",
  "wget",
]);

/** Resolves workspace-relative `../` paths emitted by the runtime back into absolute container paths. */
export function resolveContainerPath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  const joined = trimmed.startsWith("/") ? trimmed : `/workspace/${trimmed}`;
  const segments: string[] = [];
  for (const segment of joined.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") segments.pop();
    else segments.push(segment);
  }
  return `/${segments.join("/")}`;
}

/** Formats a container path for display, removing `/workspace/` and `../home/flora/` prefixes. */
export function formatWorkspacePath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  if (!trimmed.startsWith("/") && !trimmed.startsWith("../") && trimmed !== "..") {
    return trimmed;
  }
  const resolved = resolveContainerPath(trimmed);
  if (resolved === "/workspace") return "workspace";
  if (resolved.startsWith("/workspace/")) return resolved.slice("/workspace/".length);
  if (resolved === "/home/flora") return "~";
  if (resolved.startsWith("/home/flora/")) return `~/${resolved.slice("/home/flora/".length)}`;
  return resolved;
}

function fileToolPath(part: Part): string | undefined {
  if (part.type !== "tool" || !fileTools.has(part.tool ?? "")) return undefined;
  const input = toolDisplayInputSchema.parse(part.state?.input);
  const candidate = input.filePath ?? input.path ?? part.state?.title;
  if (candidate === undefined || candidate.trim() === "") return undefined;
  return resolveContainerPath(candidate);
}

function isCompletedWithoutError(part: Part): boolean {
  return (
    part.type === "tool" && part.state?.status === "completed" && (part.state.error ?? "") === ""
  );
}

/** Completed reads of Flora's own container metadata files are internal harness bookkeeping. */
export function isInternalPlumbingPart(part: Part): boolean {
  if (!isCompletedWithoutError(part)) return false;
  const target = fileToolPath(part);
  if (target === undefined) return false;
  return internalPlumbingPrefixes.some(
    (prefix) =>
      target === prefix ||
      target.startsWith(`${prefix}/`) ||
      (prefix.endsWith("-") && target.startsWith(prefix)),
  );
}

function stripLeadingShellWrappers(segment: string): string {
  let rest = segment.trim();
  while (rest !== "") {
    if (/^(?:export|set)\s+/u.test(rest)) return "";
    if (/^[A-Za-z_][A-Za-z0-9_]*=\S*\s+/u.test(rest)) {
      rest = rest.replace(/^[A-Za-z_][A-Za-z0-9_]*=\S*\s+/u, "");
      continue;
    }
    if (/^sudo(?:\s+-[A-Za-z]+)*\s+/u.test(rest)) {
      rest = rest.replace(/^sudo(?:\s+-[A-Za-z]+)*\s+/u, "");
      continue;
    }
    if (/^env\s+/u.test(rest)) {
      rest = rest.replace(/^env\s+/u, "");
      continue;
    }
    break;
  }
  return rest.replaceAll(/\s+\d*>&\d+|\s+\d*>>?\s*\S+/gu, "").trim();
}

function isEnvironmentShellSegment(rawSegment: string): boolean {
  const segment = stripLeadingShellWrappers(rawSegment);
  if (segment === "" || segment === "true" || segment === ":") return true;
  if (/(?<!\|)\|(?!\|)/u.test(segment)) {
    return /^curl\b.*bun\.sh\/install\b.*\|\s*(?:ba)?sh\b/u.test(segment);
  }
  if (/^cd(?:\s+\S+)?$/u.test(segment)) return true;

  // Environment inspection commands.
  if (/^(?:command\s+-v|which|type|uname|id|env|printenv|whoami|pwd|arch)(?:\s|$)/u.test(segment)) {
    return true;
  }
  if (/^(?:test|\[)\s+/u.test(segment)) return true;
  if (/^echo\s+["']?\$[A-Za-z_][A-Za-z0-9_]*["']?$/u.test(segment)) return true;
  if (/^cat\s+\/etc\/os-release$/u.test(segment)) return true;
  if (/^ls(?:\s+-[A-Za-z]+)*\s+(?:~|\/(?:home\/flora|tmp|usr|etc|opt|var|bin))/u.test(segment)) {
    return true;
  }
  if (/^mkdir(?:\s+-p)?\s+\/(?:tmp|home\/flora)(?:\/\S*)?$/u.test(segment)) return true;
  if (/^ln(?:\s+-[A-Za-z]+)*\s+\/home\/flora\/\S+\s+\/home\/flora\/\S+$/u.test(segment)) {
    return true;
  }

  // Runtime/tool version checks such as `bun --version` or `gh --version`.
  const versionMatch = /^(\S+)\s+(?:--version|-v|-V|version)$/u.exec(segment);
  if (versionMatch?.[1] !== undefined) {
    const binary = versionMatch[1].split("/").at(-1) ?? "";
    if (versionTools.has(binary)) return true;
  }

  // Package, runtime, and browser installation commands.
  if (/^(?:apk\s+add|apt-get\s+(?:update|install)|apt\s+install)(?:\s|$)/u.test(segment)) {
    return true;
  }
  if (/^(?:npm|pnpm|yarn|bun)\s+(?:ci|install|i)(?:\s|$)/u.test(segment)) return true;
  if (/^(?:(?:bunx|npx|bun\s+x)\s+)?playwright\s+install(?:-deps)?(?:\s|$)/u.test(segment)) {
    return true;
  }
  if (/^curl\b.*bun\.sh\/install\b/u.test(segment)) return true;

  return false;
}

function isEnvironmentBashCommand(command: string): boolean {
  const trimmed = command.trim();
  if (trimmed === "") return false;
  // Commands running scripts, git operations, or project checks stay at top level.
  if (
    /\b(?:git|vitest|jest|pytest|oxlint|eslint|stylelint|tsc|oxfmt|prettier|next|vite|cargo|go\s+test|gh\s+pr|gh\s+issue)\b/u.test(
      trimmed,
    )
  ) {
    return false;
  }
  const segments = trimmed
    .split(/\s*(?:&&|\|\||;|\n)\s*/u)
    .map((part) => part.trim())
    .filter((part) => part !== "");
  if (segments.length === 0) return false;
  let hasActionableSegment = false;
  for (const segment of segments) {
    if (!isEnvironmentShellSegment(segment)) return false;
    if (!/^(?:cd(?:\s+\S+)?|export\s+|set\s+|true|:)$/u.test(segment)) {
      hasActionableSegment = true;
    }
  }
  return hasActionableSegment;
}

/** Identifies completed container probing and runtime installation steps that can collapse together. */
export function isEnvironmentSetupPart(part: Part): boolean {
  if (!isCompletedWithoutError(part)) return false;
  const target = fileToolPath(part);
  if (target !== undefined) {
    return containerSystemRoots.some((root) => target === root || target.startsWith(`${root}/`));
  }
  if (part.tool === "bash") {
    const { command } = toolDisplayInputSchema.parse(part.state?.input);
    if (command !== undefined) return isEnvironmentBashCommand(command);
  }
  return false;
}

export type WorkHistoryItem<Step extends { id: string; part: Part }> =
  | { kind: "step"; step: Step }
  | { kind: "environment"; id: string; steps: Step[] };

/** Collapses runs of two or more consecutive environment setup steps into one expandable group. */
export function groupWorkHistory<Step extends { id: string; part: Part }>(
  steps: Step[],
): WorkHistoryItem<Step>[] {
  const items: WorkHistoryItem<Step>[] = [];
  let buffer: Step[] = [];
  function flush() {
    if (buffer.length === 0) return;
    const first = buffer[0];
    if (buffer.length >= 2 && first !== undefined) {
      items.push({ kind: "environment", id: `env:${first.id}`, steps: buffer });
    } else {
      for (const step of buffer) items.push({ kind: "step", step });
    }
    buffer = [];
  }
  for (const step of steps) {
    if (isEnvironmentSetupPart(step.part)) {
      buffer.push(step);
    } else {
      flush();
      items.push({ kind: "step", step });
    }
  }
  flush();
  return items;
}
