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

const packageRunners = new Set(["bun", "npm", "pnpm", "yarn"]);
const packageExecRunners = new Set(["bunx", "npx"]);
const checkRunners = new Set([
  "vitest",
  "jest",
  "pytest",
  "oxlint",
  "eslint",
  "stylelint",
  "tsc",
  "oxfmt",
  "prettier",
]);
const checkScriptPattern = /^(?:lint|typecheck|test|format(?::check)?|check|build)(?::\S+)?$/u;
const readOnlyGitSubcommands = new Set(["status", "diff", "log", "rev-parse", "branch", "show"]);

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

/**
 * Extracts a leading bold headline (`**Heading**`) from reasoning summaries so the row trigger
 * displays the phase title instead of a generic label and the body does not repeat it.
 */
export function parseReasoningSummary(text: string): { headline?: string; body: string } {
  const trimmed = text.trim();
  const match = /^\*\*([^\n*]+?)\*\*(?:\s*\n+([\s\S]*))?$/u.exec(trimmed);
  if (match?.[1] === undefined) return { body: trimmed };
  const headline = match[1].trim();
  if (headline === "") return { body: trimmed };
  return { headline, body: (match[2] ?? "").trim() };
}

/** Identifies `read` tool parts that inspect a directory rather than a single file. */
export function isDirectoryRead(part: Part): boolean {
  if (part.type !== "tool" || part.tool !== "read") return false;
  const output = part.state?.output ?? "";
  if (output.includes("<type>directory</type>") || output.includes("<entries>")) return true;
  const target = fileToolPath(part);
  return target === "/workspace" || target === "/home/flora";
}

function isPathLikeTitle(title: string, inputPath: string | undefined): boolean {
  if (title === "") return true;
  if (title.startsWith("/") || title.startsWith("../") || title.startsWith("~/")) return true;
  if (inputPath !== undefined && inputPath.trim() !== "") {
    return formatWorkspacePath(title) === formatWorkspacePath(inputPath);
  }
  return false;
}

/** Formats a clear verb-first row title for tool steps while preserving custom runtime labels. */
export function formatToolTitle(part: Part): string {
  const input = toolDisplayInputSchema.parse(part.state?.input);
  const rawTitle = part.state?.title?.trim() ?? "";

  if (part.tool === "apply_patch") {
    const edited = editedFilesFromPart(part);
    if (edited.length === 1 && edited[0] !== undefined) return `Edited ${edited[0]}`;
    if (edited.length > 1) return `Edited ${edited.length} files`;
    return rawTitle || "Edited files";
  }

  if (part.tool === "edit" || part.tool === "write") {
    const verb = part.tool === "write" ? "Wrote" : "Edited";
    if (rawTitle !== "" && !isPathLikeTitle(rawTitle, input.filePath)) return rawTitle;
    const target = formatWorkspacePath(input.filePath ?? rawTitle);
    return target === "" ? `${verb} file` : `${verb} ${target}`;
  }

  if (part.tool === "read") {
    const rawPath = input.filePath ?? input.path;
    if (rawTitle !== "" && !isPathLikeTitle(rawTitle, rawPath)) return rawTitle;
    const directory = isDirectoryRead(part);
    const target = formatWorkspacePath(rawPath ?? rawTitle);
    const verb = directory ? "Listed" : "Read";
    if (target !== "") return `${verb} ${target}`;
    return directory ? "Listed directory" : "Read file";
  }

  if (part.tool === "glob" || part.tool === "list") {
    if (
      rawTitle !== "" &&
      !isPathLikeTitle(rawTitle, input.path) &&
      rawTitle !== input.pattern?.trim()
    ) {
      return rawTitle;
    }
    const target = formatWorkspacePath(input.path ?? rawTitle);
    if (target !== "") return `Listed ${target}`;
    if (input.pattern !== undefined && input.pattern.trim() !== "") {
      return `Found "${input.pattern.trim()}"`;
    }
    return "Listed files";
  }

  if (part.tool === "grep") {
    const pattern = input.pattern?.trim();
    if (pattern !== undefined && pattern !== "") {
      const target =
        input.path !== undefined && input.path.trim() !== ""
          ? formatWorkspacePath(input.path)
          : undefined;
      return target !== undefined && target !== "workspace"
        ? `Searched "${pattern}" in ${target}`
        : `Searched "${pattern}"`;
    }
    if (rawTitle !== "") return `Searched ${formatWorkspacePath(rawTitle)}`;
    return "Searched files";
  }

  if (part.tool === "webfetch") {
    if (rawTitle !== "") return rawTitle;
    if (input.url !== undefined && input.url.trim() !== "") return `Fetched ${input.url.trim()}`;
    return "Fetched page";
  }

  if (part.tool === "bash") {
    if (rawTitle !== "") return rawTitle;
    if (input.description !== undefined && input.description.trim() !== "") {
      return input.description.trim();
    }
    return "Running command";
  }

  if (part.tool === "task") {
    if (rawTitle !== "") return rawTitle;
    if (input.description !== undefined && input.description.trim() !== "") {
      return input.description.trim();
    }
    return "Subagent task";
  }

  if (part.tool === "question") return rawTitle || "Waiting for your answer";
  if (rawTitle !== "") return rawTitle;
  if (input.description !== undefined && input.description.trim() !== "") {
    return input.description.trim();
  }
  return part.tool ?? "Tool";
}

/** Extracts edited workspace-relative paths from `apply_patch`, `edit`, and `write` tool parts. */
export function editedFilesFromPart(part: Part): string[] {
  if (part.type !== "tool") return [];
  if (part.tool === "apply_patch") {
    const source = `${part.state?.title ?? ""}\n${part.state?.output ?? ""}`;
    const files: string[] = [];
    for (const line of source.split("\n")) {
      const match = /^[AMDR]\s+(\S.*)$/u.exec(line.trim());
      if (match?.[1] !== undefined) files.push(formatWorkspacePath(match[1].trim()));
    }
    if (files.length > 0) return [...new Set(files)];
  }
  if (part.tool === "edit" || part.tool === "write") {
    const { filePath } = toolDisplayInputSchema.parse(part.state?.input);
    if (filePath !== undefined && filePath.trim() !== "") {
      return [formatWorkspacePath(filePath)];
    }
  }
  return [];
}

/** Counts unique edited files across all completed edit steps in a work group. */
export function countEditedFiles(steps: readonly { part: Part }[]): number {
  const files = new Set<string>();
  for (const { part } of steps) {
    if (!isCompletedWithoutError(part)) continue;
    for (const file of editedFilesFromPart(part)) files.add(file);
  }
  return files.size;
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

function splitBinaryAndArgs(segment: string): { binary: string; args: string } | undefined {
  const match = /^(\S+)(?:\s+([\s\S]*))?$/u.exec(segment);
  if (match?.[1] === undefined) return undefined;
  const binary = match[1].split("/").at(-1) ?? "";
  return { binary, args: (match[2] ?? "").trim() };
}

function isNeutralSegment(segment: string): boolean {
  return segment === "" || /^(?:cd(?:\s+\S+)?|export\s+|set\s+|true|:)$/u.test(segment);
}

function splitShellSegments(command: string): string[] {
  return command
    .trim()
    .split(/\s*(?:&&|\|\||;|\n)\s*/u)
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

function isEnvironmentShellSegment(rawSegment: string): boolean {
  const segment = stripLeadingShellWrappers(rawSegment);
  if (isNeutralSegment(segment)) return true;
  if (/(?<!\|)\|(?!\|)/u.test(segment)) {
    return /^curl\b.*bun\.sh\/install\b.*\|\s*(?:ba)?sh\b/u.test(segment);
  }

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

  const parsed = splitBinaryAndArgs(segment);
  if (parsed === undefined) return false;
  const { binary, args } = parsed;

  // Runtime/tool version checks (`bun --version`, `/home/flora/.bun/bin/bunx playwright --version`).
  if (/^(?:--version|-v|-V|version)$/u.test(args) && versionTools.has(binary)) return true;
  if (
    (packageExecRunners.has(binary) && /^(?:\S+)\s+(?:--version|-v|-V|version)$/u.test(args)) ||
    (binary === "bun" && /^x\s+\S+\s+(?:--version|-v|-V|version)$/u.test(args))
  ) {
    return true;
  }

  // Package, runtime, and browser installation commands.
  if (binary === "apk" && /^add(?:\s|$)/u.test(args)) return true;
  if ((binary === "apt-get" || binary === "apt") && /^(?:update|install)(?:\s|$)/u.test(args)) {
    return true;
  }
  if (packageRunners.has(binary) && /^(?:ci|install|i)(?:\s|$)/u.test(args)) return true;
  if (
    (binary === "playwright" && /^install(?:-deps)?(?:\s|$)/u.test(args)) ||
    (packageExecRunners.has(binary) && /^playwright\s+install(?:-deps)?(?:\s|$)/u.test(args)) ||
    (binary === "bun" && /^x\s+playwright\s+install(?:-deps)?(?:\s|$)/u.test(args))
  ) {
    return true;
  }
  if (binary === "curl" && /bun\.sh\/install\b/u.test(args)) return true;

  return false;
}

function isEnvironmentBashCommand(command: string): boolean {
  const trimmed = command.trim();
  if (trimmed === "") return false;
  if (
    /\b(?:git|vitest|jest|pytest|oxlint|eslint|stylelint|tsc|oxfmt|prettier|next|vite|cargo|go\s+test|gh\s+pr|gh\s+issue)\b/u.test(
      trimmed,
    )
  ) {
    return false;
  }
  const segments = splitShellSegments(trimmed);
  if (segments.length === 0) return false;
  let hasActionableSegment = false;
  for (const segment of segments) {
    if (!isEnvironmentShellSegment(segment)) return false;
    if (!isNeutralSegment(stripLeadingShellWrappers(segment))) hasActionableSegment = true;
  }
  return hasActionableSegment;
}

function isCheckShellSegment(rawSegment: string): boolean {
  const segment = stripLeadingShellWrappers(rawSegment);
  if (isNeutralSegment(segment)) return true;
  if (/(?<!\|)\|(?!\|)/u.test(segment)) return false;
  const parsed = splitBinaryAndArgs(segment);
  if (parsed === undefined) return false;
  const { binary, args } = parsed;
  if (checkRunners.has(binary)) return true;
  if (binary === "go" && /^(?:test|vet|build)(?:\s|$)/u.test(args)) return true;
  if (binary === "cargo" && /^(?:test|check|clippy|build)(?:\s|$)/u.test(args)) return true;
  if (packageRunners.has(binary)) {
    const script = /^(?:run\s+)?(\S+)/u.exec(args)?.[1];
    if (script !== undefined && checkScriptPattern.test(script)) return true;
  }
  if (packageExecRunners.has(binary)) {
    const tool = /^(\S+)/u.exec(args)?.[1];
    if (tool !== undefined && checkRunners.has(tool)) return true;
  }
  return false;
}

function isCheckBashCommand(command: string): boolean {
  const segments = splitShellSegments(command);
  if (segments.length === 0) return false;
  let hasActionableSegment = false;
  for (const segment of segments) {
    if (!isCheckShellSegment(segment)) return false;
    if (!isNeutralSegment(stripLeadingShellWrappers(segment))) hasActionableSegment = true;
  }
  return hasActionableSegment;
}

function isReadOnlyGitSegment(rawSegment: string): boolean {
  const segment = stripLeadingShellWrappers(rawSegment);
  if (isNeutralSegment(segment)) return true;
  if (/(?<!\|)\|(?!\|)/u.test(segment)) return false;
  const parsed = splitBinaryAndArgs(segment);
  if (parsed?.binary !== "git") return false;
  const subcommand = /^(\S+)/u.exec(parsed.args)?.[1];
  return subcommand !== undefined && readOnlyGitSubcommands.has(subcommand);
}

function isReadOnlyGitBashCommand(command: string): boolean {
  const segments = splitShellSegments(command);
  if (segments.length === 0) return false;
  let hasActionableSegment = false;
  for (const segment of segments) {
    if (!isReadOnlyGitSegment(segment)) return false;
    if (!isNeutralSegment(stripLeadingShellWrappers(segment))) hasActionableSegment = true;
  }
  return hasActionableSegment;
}

export type WorkGroupKind = "exploration" | "checks" | "git" | "environment";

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

/** Classifies a completed low-level step into a collapsible burst category, or undefined if it should stay standalone. */
export function workStepGroupKind(part: Part): WorkGroupKind | undefined {
  if (!isCompletedWithoutError(part)) return undefined;
  if (isEnvironmentSetupPart(part)) return "environment";
  if (fileTools.has(part.tool ?? "")) return "exploration";
  if (part.tool === "bash") {
    const { command } = toolDisplayInputSchema.parse(part.state?.input);
    if (command === undefined) return undefined;
    if (isCheckBashCommand(command)) return "checks";
    if (isReadOnlyGitBashCommand(command)) return "git";
  }
  return undefined;
}

export function workGroupLabel(kind: WorkGroupKind, steps: readonly { part: Part }[]): string {
  if (kind === "environment") return "Environment setup";
  if (kind === "checks") return `Ran ${steps.length} checks`;
  if (kind === "git") return "Checked repository state";
  const reads = steps.filter(({ part }) => part.tool === "read").length;
  const globs = steps.filter(({ part }) => part.tool === "glob" || part.tool === "list").length;
  const greps = steps.filter(({ part }) => part.tool === "grep").length;
  if (reads === steps.length) return `Read ${reads} files`;
  if (globs === steps.length) return `Listed ${globs} directories`;
  if (greps === steps.length) return `Searched ${greps} times`;
  const parts: string[] = [];
  if (reads > 0) parts.push(`Read ${reads} ${reads === 1 ? "file" : "files"}`);
  if (globs > 0) parts.push(`listed ${globs} ${globs === 1 ? "directory" : "directories"}`);
  if (greps > 0) parts.push(`searched ${greps} ${greps === 1 ? "time" : "times"}`);
  const summary = parts.join(", ");
  const initial = summary.charAt(0);
  return initial === ""
    ? `Explored ${steps.length} items`
    : initial.toUpperCase() + summary.slice(1);
}

export type WorkHistoryItem<Step extends { id: string; part: Part }> =
  | { kind: "step"; step: Step }
  | { kind: "group"; groupKind: WorkGroupKind; id: string; steps: Step[] };

/** Collapses runs of two or more consecutive steps of the same low-level kind into one expandable group. */
export function groupWorkHistory<Step extends { id: string; part: Part }>(
  steps: Step[],
): WorkHistoryItem<Step>[] {
  const items: WorkHistoryItem<Step>[] = [];
  let buffer: Step[] = [];
  let bufferKind: WorkGroupKind | undefined;
  function flush() {
    if (buffer.length === 0) return;
    const first = buffer[0];
    if (buffer.length >= 2 && first !== undefined && bufferKind !== undefined) {
      items.push({
        kind: "group",
        groupKind: bufferKind,
        id: `${bufferKind}:${first.id}`,
        steps: buffer,
      });
    } else {
      for (const step of buffer) items.push({ kind: "step", step });
    }
    buffer = [];
    bufferKind = undefined;
  }
  for (const step of steps) {
    const kind = workStepGroupKind(step.part);
    if (kind === undefined) {
      flush();
      items.push({ kind: "step", step });
    } else {
      if (kind !== bufferKind) flush();
      bufferKind = kind;
      buffer.push(step);
    }
  }
  flush();
  return items;
}
