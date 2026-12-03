import { z } from "zod";

import type { Part } from "./chat-schemas.ts";
import { formatWorkspacePath } from "./work-steps.ts";

/* oxlint-disable promise/prefer-await-to-then, unicorn/prefer-top-level-await, unicorn/no-useless-undefined -- Zod catch supplies synchronous parse fallbacks, not Promise handlers. */
const patchFileMetadataSchema = z.object({
  filePath: z.string().optional().catch(undefined),
  relativePath: z.string().optional().catch(undefined),
  type: z.string().optional().catch(undefined),
  diff: z.string().optional().catch(undefined),
  additions: z.number().int().nonnegative().optional().catch(undefined),
  deletions: z.number().int().nonnegative().optional().catch(undefined),
});

const patchMetadataSchema = z
  .object({
    files: z.array(patchFileMetadataSchema).optional().catch(undefined),
    diff: z.string().optional().catch(undefined),
    filediff: z
      .object({
        file: z.string().optional().catch(undefined),
        additions: z.number().int().nonnegative().optional().catch(undefined),
        deletions: z.number().int().nonnegative().optional().catch(undefined),
      })
      .optional()
      .catch(undefined),
  })
  .catch({});

const patchInputSchema = z
  .object({
    patchText: z.string().optional().catch(undefined),
    filePath: z.string().optional().catch(undefined),
  })
  .catch({});

const readInputSchema = z
  .object({
    filePath: z.string().optional().catch(undefined),
    offset: z.number().int().positive().optional().catch(undefined),
    limit: z.number().int().positive().optional().catch(undefined),
  })
  .catch({});

const taskInputSchema = z
  .object({
    prompt: z.string().optional().catch(undefined),
    subagent_type: z.string().optional().catch(undefined),
  })
  .catch({});

const searchInputSchema = z
  .object({
    path: z.string().optional().catch(undefined),
    pattern: z.string().optional().catch(undefined),
    include: z.string().optional().catch(undefined),
  })
  .catch({});

const searchMetadataSchema = z
  .object({
    count: z.number().int().nonnegative().optional().catch(undefined),
    matches: z.number().int().nonnegative().optional().catch(undefined),
  })
  .catch({});

const writeInputSchema = z
  .object({
    filePath: z.string().optional().catch(undefined),
    content: z.string().optional().catch(undefined),
  })
  .catch({});
/* oxlint-enable promise/prefer-await-to-then, unicorn/prefer-top-level-await, unicorn/no-useless-undefined */

export type PatchFileStatus = "added" | "deleted" | "moved" | "updated";

export type PatchFileView = {
  path: string;
  patch: string;
  status?: PatchFileStatus;
  additions?: number;
  deletions?: number;
};

export type PatchTextSection = {
  path: string;
  status?: PatchFileStatus;
  body: string;
};

export type ParsedReadOutput = {
  path: string;
  kind: "file" | "directory";
  content: string;
  lineNumbers: boolean;
  startLine: number;
  note?: string;
};

export type ParsedTaskOutput = {
  prompt?: string;
  subagentType?: string;
  result: string;
};

export type ParsedSearchOutput = {
  path?: string;
  pattern?: string;
  include?: string;
  output: string;
  count?: number;
};

export type ParsedWriteInput = {
  path: string;
  content: string;
};

const diffPreamblePattern =
  /^(?:Index: |={3,}$|diff --git |index [0-9a-f]+\.\.[0-9a-f]+|old mode |new mode |new file mode |deleted file mode |rename from |rename to |similarity index )/u;

const unifiedHunkPattern = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/mu;

function mapPatchStatus(raw: string | undefined): PatchFileStatus | undefined {
  if (raw === "add") return "added";
  if (raw === "delete") return "deleted";
  if (raw === "move") return "moved";
  if (raw === "update") return "updated";
  return undefined;
}

/**
 * Strips tool-generated patch preambles (`Index:`, `===`, git mode headers) before the first hunk
 * so `<Diff>` renders only file changes without decorative header rows.
 */
export function normalizeUnifiedDiff(raw: string): string {
  const lines = raw.replaceAll("\r\n", "\n").split("\n");
  const normalized: string[] = [];
  let inHunk = false;
  for (const line of lines) {
    if (!inHunk) {
      if (line.startsWith("@@ ")) {
        inHunk = true;
        normalized.push(line);
        continue;
      }
      if (diffPreamblePattern.test(line)) continue;
    }
    normalized.push(line);
  }
  return normalized.join("\n").replace(/^\n+/u, "");
}

function countDiffChanges(patch: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  let inHunk = false;
  for (const line of patch.split("\n")) {
    if (line.startsWith("@@ ")) {
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;
    if (line.startsWith("+")) additions += 1;
    else if (line.startsWith("-")) deletions += 1;
  }
  return { additions, deletions };
}

function extractPathFromDiffChunk(chunk: string, fallback?: string): string {
  const indexMatch = /^Index:\s+(.+)$/mu.exec(chunk);
  if (indexMatch?.[1] !== undefined) return formatWorkspacePath(indexMatch[1].trim());
  const gitMatch = /^diff --git a\/.+ b\/(.+)$/mu.exec(chunk);
  if (gitMatch?.[1] !== undefined) return formatWorkspacePath(gitMatch[1].trim());
  const plusMatch = /^\+\+\+\s+(?:b\/)?([^\t\n]+)$/mu.exec(chunk);
  if (plusMatch?.[1] !== undefined && plusMatch[1].trim() !== "/dev/null") {
    return formatWorkspacePath(plusMatch[1].trim());
  }
  const minusMatch = /^---\s+(?:a\/)?([^\t\n]+)$/mu.exec(chunk);
  if (minusMatch?.[1] !== undefined && minusMatch[1].trim() !== "/dev/null") {
    return formatWorkspacePath(minusMatch[1].trim());
  }
  return fallback !== undefined && fallback !== "" ? formatWorkspacePath(fallback) : "Changes";
}

function parsePatchText(patchText: string): PatchTextSection[] {
  const lines = patchText.replaceAll("\r\n", "\n").split("\n");
  const sections: PatchTextSection[] = [];
  let current: { path: string; status?: PatchFileStatus | undefined; lines: string[] } | undefined;

  const flush = () => {
    if (current === undefined) return;
    sections.push({
      path: formatWorkspacePath(current.path),
      ...(current.status === undefined ? {} : { status: current.status }),
      body: current.lines.join("\n").trimEnd(),
    });
    current = undefined;
  };

  for (const line of lines) {
    if (line === "*** Begin Patch" || line === "*** End Patch") continue;
    const header = /^\*\*\* (Update|Add|Delete) File:\s+(.+)$/u.exec(line);
    if (header?.[1] !== undefined && header[2] !== undefined) {
      flush();
      const statusMap: Record<string, PatchFileStatus> = {
        Update: "updated",
        Add: "added",
        Delete: "deleted",
      };
      current = {
        path: header[2].trim(),
        status: statusMap[header[1]],
        lines: [],
      };
      continue;
    }
    const move = /^\*\*\* Move to:\s+(.+)$/u.exec(line);
    if (move?.[1] !== undefined && current !== undefined) {
      current.path = move[1].trim();
      current.status = "moved";
      continue;
    }
    if (current !== undefined) current.lines.push(line);
  }
  flush();
  return sections;
}

/**
 * Extracts renderable unified diffs from `apply_patch` and `edit` tool parts, falling back to
 * unescaped per-file sections when only `input.patchText` is available.
 */
export function extractPatchView(part: Part): {
  files: PatchFileView[];
  sections: PatchTextSection[];
} {
  if (part.type !== "tool" || (part.tool !== "apply_patch" && part.tool !== "edit")) {
    return { files: [], sections: [] };
  }
  const metadata = patchMetadataSchema.parse(part.state?.metadata);
  const input = patchInputSchema.parse(part.state?.input);

  if (metadata.files !== undefined && metadata.files.length > 0) {
    const files: PatchFileView[] = [];
    for (const file of metadata.files) {
      if (file.diff === undefined || !unifiedHunkPattern.test(file.diff)) continue;
      const patch = normalizeUnifiedDiff(file.diff);
      const path = formatWorkspacePath(file.relativePath ?? file.filePath ?? "");
      const counts = countDiffChanges(patch);
      const status = mapPatchStatus(file.type);
      files.push({
        path: path === "" ? "Changes" : path,
        patch,
        ...(status === undefined ? {} : { status }),
        additions: file.additions ?? counts.additions,
        deletions: file.deletions ?? counts.deletions,
      });
    }
    if (files.length > 0) return { files, sections: [] };
  }

  if (metadata.diff !== undefined && unifiedHunkPattern.test(metadata.diff)) {
    const chunks = metadata.diff
      .replaceAll("\r\n", "\n")
      .split(/(?=^(?:Index: |diff --git ))/mu)
      .map((chunk) => chunk.trimEnd())
      .filter((chunk) => unifiedHunkPattern.test(chunk));
    const fallbackPath = metadata.filediff?.file ?? input.filePath ?? part.state?.title;
    const files: PatchFileView[] = chunks.map((chunk) => {
      const patch = normalizeUnifiedDiff(chunk);
      const counts = countDiffChanges(patch);
      return {
        path: extractPathFromDiffChunk(chunk, chunks.length === 1 ? fallbackPath : undefined),
        patch,
        additions:
          chunks.length === 1
            ? (metadata.filediff?.additions ?? counts.additions)
            : counts.additions,
        deletions:
          chunks.length === 1
            ? (metadata.filediff?.deletions ?? counts.deletions)
            : counts.deletions,
      };
    });
    if (files.length > 0) return { files, sections: [] };
  }

  if (
    part.tool === "apply_patch" &&
    input.patchText !== undefined &&
    input.patchText.trim() !== ""
  ) {
    const parsed = parsePatchText(input.patchText);
    if (parsed.length > 0) {
      const files: PatchFileView[] = [];
      const sections: PatchTextSection[] = [];
      for (const section of parsed) {
        if (unifiedHunkPattern.test(section.body)) {
          const patch = normalizeUnifiedDiff(section.body);
          const counts = countDiffChanges(patch);
          files.push({
            path: section.path,
            patch,
            ...(section.status === undefined ? {} : { status: section.status }),
            additions: counts.additions,
            deletions: counts.deletions,
          });
        } else {
          sections.push(section);
        }
      }
      return { files, sections };
    }
  }

  return { files: [], sections: [] };
}

function stripSequentialLineNumbers(raw: string): {
  content: string;
  lineNumbers: boolean;
  startLine: number;
} {
  const lines = raw.replaceAll("\r\n", "\n").split("\n");
  // Drop a single trailing empty element produced by a final newline before checking prefixes.
  const trimmedLines = lines.length > 1 && lines.at(-1) === "" ? lines.slice(0, -1) : lines;
  if (trimmedLines.length === 0) return { content: "", lineNumbers: false, startLine: 1 };

  let expected: number | undefined;
  let startLine = 1;
  const stripped: string[] = [];
  for (const line of trimmedLines) {
    const match = /^(\d+)(?:: |\| )([\s\S]*)$/u.exec(line);
    if (match?.[1] === undefined) {
      return { content: trimmedLines.join("\n"), lineNumbers: false, startLine: 1 };
    }
    const lineNo = Number(match[1]);
    if (expected === undefined) {
      startLine = lineNo;
      expected = lineNo + 1;
    } else if (lineNo === expected) {
      expected += 1;
    } else {
      return { content: trimmedLines.join("\n"), lineNumbers: false, startLine: 1 };
    }
    stripped.push(match[2] ?? "");
  }
  return { content: stripped.join("\n"), lineNumbers: true, startLine };
}

function extractReadBodyNote(
  raw: string,
  kind: "file" | "directory",
): { body: string; note?: string } {
  const normalized = raw.replaceAll("\r\n", "\n").replaceAll(/^\n+|\n+$/gu, "");
  if (kind === "directory") {
    const entryFooter = /\n\n\((\d+ entries?[^)]*)\)$/u.exec(normalized);
    if (entryFooter?.[1] !== undefined) {
      return {
        body: normalized.slice(0, entryFooter.index).trimEnd(),
        note: entryFooter[1].trim(),
      };
    }
    return { body: normalized };
  }

  // Strip runtime-injected file truncation or EOF hints intended for the model.
  const endFooter = /\n\n\(End of file - total (\d+) lines?\)$/u.exec(normalized);
  if (endFooter?.[1] !== undefined) {
    return {
      body: normalized.slice(0, endFooter.index),
      note: `${endFooter[1]} lines`,
    };
  }
  const moreFooter = /\n\n\(File has more lines\.[^)]*\)$/u.exec(normalized);
  if (moreFooter !== null) {
    return {
      body: normalized.slice(0, moreFooter.index),
      note: "Truncated",
    };
  }
  return { body: normalized };
}

/**
 * Strips OpenCode's `<path>`, `<type>`, `<content>`, `<entries>`, and `<file>` wrappers from
 * `read` tool outputs and separates line-number prefixes so `<CodeBlockContent lineNumbers>` can
 * render clean selectable code.
 */
export function parseReadOutput(part: Part): ParsedReadOutput | undefined {
  if (part.type !== "tool" || part.tool !== "read") return undefined;
  const input = readInputSchema.parse(part.state?.input);
  const output = part.state?.output ?? "";

  const xmlPath = /<path>([\s\S]*?)<\/path>/u.exec(output)?.[1]?.trim();
  const xmlType = /<type>(file|directory)<\/type>/u.exec(output)?.[1];
  const entriesMatch = /<entries>([\s\S]*?)<\/entries>/u.exec(output);
  const contentMatch = /<content>([\s\S]*?)<\/content>/u.exec(output);
  const fileMatch = /<file>([\s\S]*?)<\/file>/u.exec(output);

  const kind: "file" | "directory" =
    xmlType === "directory" || entriesMatch !== null ? "directory" : "file";
  const rawPath = xmlPath ?? input.filePath ?? part.state?.title ?? "";
  const path = formatWorkspacePath(rawPath) || "File";

  let rawBody = output;
  if (entriesMatch?.[1] !== undefined) rawBody = entriesMatch[1];
  else if (contentMatch?.[1] !== undefined) rawBody = contentMatch[1];
  else if (fileMatch?.[1] !== undefined) rawBody = fileMatch[1];

  const { body, note } = extractReadBodyNote(rawBody, kind);
  if (kind === "directory") {
    return {
      path,
      kind,
      content: body,
      lineNumbers: false,
      startLine: 1,
      ...(note === undefined ? {} : { note }),
    };
  }

  const numbered = stripSequentialLineNumbers(body);
  let rangeNote = note;
  if (rangeNote === undefined && input.offset !== undefined && numbered.content !== "") {
    const lineCount = numbered.content.split("\n").length;
    rangeNote = `Lines ${numbered.startLine}–${numbered.startLine + lineCount - 1}`;
  }
  return {
    path,
    kind,
    content: numbered.content,
    lineNumbers: numbered.lineNumbers,
    startLine: numbered.startLine,
    ...(rangeNote === undefined ? {} : { note: rangeNote }),
  };
}

/**
 * Extracts the subagent prompt and cleans `task_id:` headers and `<task_result>` wrappers from
 * `task` tool outputs so the result can be rendered as Markdown.
 */
export function parseTaskOutput(part: Part): ParsedTaskOutput | undefined {
  if (part.type !== "tool" || part.tool !== "task") return undefined;
  const input = taskInputSchema.parse(part.state?.input);
  const output = (part.state?.output ?? "").replaceAll("\r\n", "\n");
  const withoutTaskId = output.replace(/^task_id:\s*\S+[^\n]*\n*/u, "").trim();
  const tagged = /<task_result>([\s\S]*?)<\/task_result>/u.exec(withoutTaskId);
  const result = (
    tagged?.[1] ??
    withoutTaskId.replace(/^<task_result>\s*/u, "").replace(/\s*<\/task_result>$/u, "")
  ).trim();
  const prompt = input.prompt?.trim();
  const subagentType = input.subagent_type?.trim();
  return {
    ...(prompt !== undefined && prompt !== "" ? { prompt } : {}),
    ...(subagentType !== undefined && subagentType !== "" ? { subagentType } : {}),
    result,
  };
}

/** Formats `glob`, `grep`, and `list` inputs and normalizes `/workspace/` paths in their output. */
export function parseSearchOutput(part: Part): ParsedSearchOutput | undefined {
  if (
    part.type !== "tool" ||
    (part.tool !== "glob" && part.tool !== "grep" && part.tool !== "list")
  ) {
    return undefined;
  }
  const input = searchInputSchema.parse(part.state?.input);
  const metadata = searchMetadataSchema.parse(part.state?.metadata);
  const rawPath = input.path ?? part.state?.title;
  const path =
    rawPath !== undefined && rawPath.trim() !== "" ? formatWorkspacePath(rawPath) : undefined;
  const rawOutput = (part.state?.output ?? "").replaceAll("\r\n", "\n").trimEnd();
  const cleanedOutput =
    rawOutput === ""
      ? ""
      : rawOutput
          .split("\n")
          .map((line) => {
            if (part.tool === "glob" || part.tool === "list") {
              const trimmed = line.trim();
              if (
                trimmed.startsWith("/workspace") ||
                trimmed.startsWith("/home/flora") ||
                trimmed.startsWith("../")
              ) {
                return formatWorkspacePath(trimmed);
              }
              return line;
            }
            return line.replace(/^\/workspace\//u, "");
          })
          .join("\n");

  const count = metadata.count ?? metadata.matches;
  return {
    ...(path === undefined ? {} : { path }),
    ...(input.pattern !== undefined && input.pattern !== "" ? { pattern: input.pattern } : {}),
    ...(input.include !== undefined && input.include !== "" ? { include: input.include } : {}),
    output: cleanedOutput,
    ...(count === undefined ? {} : { count }),
  };
}

/** Extracts formatted path and raw file content from `write` tool inputs. */
export function parseWriteInput(part: Part): ParsedWriteInput | undefined {
  if (part.type !== "tool" || part.tool !== "write") return undefined;
  const input = writeInputSchema.parse(part.state?.input);
  if (input.filePath === undefined || input.content === undefined) return undefined;
  return {
    path: formatWorkspacePath(input.filePath) || "File",
    content: input.content.replaceAll("\r\n", "\n"),
  };
}
