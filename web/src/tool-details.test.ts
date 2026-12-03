import { expect, test } from "vitest";

import type { Part } from "./chat-schemas.ts";
import {
  extractPatchView,
  normalizeUnifiedDiff,
  parseReadOutput,
  parseSearchOutput,
  parseTaskOutput,
  parseWriteInput,
} from "./tool-details.ts";

const tool = (name: string, state: NonNullable<Part["state"]>): Part => ({
  id: "tool-1",
  type: "tool",
  tool: name,
  state,
});

test("normalizeUnifiedDiff strips tool preambles before the first hunk", () => {
  const raw = [
    "Index: /workspace/css/tokens.css",
    "===================================================================",
    "--- /workspace/css/tokens.css",
    "+++ /workspace/css/tokens.css",
    "@@ -1,3 +1,3 @@",
    " :root {",
    "-  --accent: #333;",
    "+  --accent: #39745B;",
    " }",
  ].join("\n");

  expect(normalizeUnifiedDiff(raw)).toBe(
    [
      "--- /workspace/css/tokens.css",
      "+++ /workspace/css/tokens.css",
      "@@ -1,3 +1,3 @@",
      " :root {",
      "-  --accent: #333;",
      "+  --accent: #39745B;",
      " }",
    ].join("\n"),
  );
});

test("extractPatchView reads apply_patch metadata.files and edit metadata.diff", () => {
  const patchPart = tool("apply_patch", {
    status: "completed",
    title: "Success. Updated the following files:\nM css/tokens.css\nA public/icon.svg",
    input: { patchText: "*** Begin Patch\n*** End Patch" },
    metadata: {
      files: [
        {
          filePath: "/workspace/css/tokens.css",
          relativePath: "css/tokens.css",
          type: "update",
          additions: 1,
          deletions: 1,
          diff: [
            "Index: /workspace/css/tokens.css",
            "===================================================================",
            "--- /workspace/css/tokens.css",
            "+++ /workspace/css/tokens.css",
            "@@ -1,3 +1,3 @@",
            " :root {",
            "-  --accent: #333;",
            "+  --accent: #39745B;",
            " }",
          ].join("\n"),
        },
        {
          filePath: "/workspace/public/icon.svg",
          relativePath: "public/icon.svg",
          type: "add",
          additions: 1,
          deletions: 0,
          diff: "--- /dev/null\n+++ /workspace/public/icon.svg\n@@ -0,0 +1,1 @@\n+<svg />",
        },
      ],
    },
  });

  const patchView = extractPatchView(patchPart);
  expect(patchView.sections).toEqual([]);
  expect(patchView.files).toEqual([
    {
      path: "css/tokens.css",
      status: "updated",
      additions: 1,
      deletions: 1,
      patch: [
        "--- /workspace/css/tokens.css",
        "+++ /workspace/css/tokens.css",
        "@@ -1,3 +1,3 @@",
        " :root {",
        "-  --accent: #333;",
        "+  --accent: #39745B;",
        " }",
      ].join("\n"),
    },
    {
      path: "public/icon.svg",
      status: "added",
      additions: 1,
      deletions: 0,
      patch: "--- /dev/null\n+++ /workspace/public/icon.svg\n@@ -0,0 +1,1 @@\n+<svg />",
    },
  ]);

  const editPart = tool("edit", {
    status: "completed",
    input: { filePath: "/workspace/app/page.tsx" },
    metadata: {
      diff: [
        "Index: /workspace/app/page.tsx",
        "===================================================================",
        "--- /workspace/app/page.tsx",
        "+++ /workspace/app/page.tsx",
        "@@ -1,2 +1,2 @@",
        "-export const title = 'Old';",
        "+export const title = 'New';",
      ].join("\n"),
    },
  });

  const editView = extractPatchView(editPart);
  expect(editView.files).toHaveLength(1);
  expect(editView.files[0]).toMatchObject({
    path: "app/page.tsx",
    additions: 1,
    deletions: 1,
  });
});

test("extractPatchView splits fallback patchText into unescaped file sections", () => {
  const runningPatch = tool("apply_patch", {
    status: "running",
    input: {
      patchText: [
        "*** Begin Patch",
        "*** Update File: /workspace/css/tokens.css",
        "@@",
        "-  --accent: #333;",
        "+  --accent: #39745B;",
        "*** End Patch",
      ].join("\n"),
    },
  });

  const view = extractPatchView(runningPatch);
  expect(view.files).toEqual([]);
  expect(view.sections).toEqual([
    {
      path: "css/tokens.css",
      status: "updated",
      body: "@@\n-  --accent: #333;\n+  --accent: #39745B;",
    },
  ]);
});

test("parseReadOutput strips XML wrappers and sequential line prefixes for files and directories", () => {
  const fileRead = tool("read", {
    status: "completed",
    title: "package.json",
    input: { filePath: "/workspace/package.json" },
    output: [
      "<path>/workspace/package.json</path>",
      "<type>file</type>",
      "<content>10: {",
      '11:   "name": "rhizome"',
      "12: }",
      "",
      "(End of file - total 12 lines)",
      "</content>",
    ].join("\n"),
  });

  expect(parseReadOutput(fileRead)).toEqual({
    path: "package.json",
    kind: "file",
    content: '{\n  "name": "rhizome"\n}',
    lineNumbers: true,
    startLine: 10,
    note: "12 lines",
  });

  const dirRead = tool("read", {
    status: "completed",
    title: "",
    input: { filePath: "/workspace" },
    output: [
      "<path>/workspace</path>",
      "<type>directory</type>",
      "<entries>",
      "app/",
      "css/",
      "package.json",
      "",
      "(3 entries)",
      "</entries>",
    ].join("\n"),
  });

  expect(parseReadOutput(dirRead)).toEqual({
    path: "workspace",
    kind: "directory",
    content: "app/\ncss/\npackage.json",
    lineNumbers: false,
    startLine: 1,
    note: "3 entries",
  });
});

test("parseTaskOutput extracts prompt and strips task_id and task_result tags", () => {
  const taskPart = tool("task", {
    status: "completed",
    title: "Map website styling",
    input: {
      description: "Map website styling",
      prompt: "Explore /workspace to map CSS tokens.",
      subagent_type: "explore",
    },
    output: [
      "task_id: ses_dd1f5fdd6ffe1rADUVpUgBMbhw (for resuming to continue this task if needed)",
      "",
      "<task_result>",
      "## Site map",
      "",
      "- **Tokens:** `css/tokens.css`",
      "</task_result>",
    ].join("\n"),
  });

  expect(parseTaskOutput(taskPart)).toEqual({
    prompt: "Explore /workspace to map CSS tokens.",
    subagentType: "explore",
    result: "## Site map\n\n- **Tokens:** `css/tokens.css`",
  });
});

test("parseSearchOutput and parseWriteInput clean workspace paths and file content", () => {
  const globPart = tool("glob", {
    status: "completed",
    title: "app",
    input: { path: "/workspace/app", pattern: "**/*.css" },
    metadata: { count: 2 },
    output: "/workspace/app/globals.css\n/workspace/app/page.module.css\n",
  });

  expect(parseSearchOutput(globPart)).toEqual({
    path: "app",
    pattern: "**/*.css",
    output: "app/globals.css\napp/page.module.css",
    count: 2,
  });

  const writePart = tool("write", {
    status: "completed",
    input: { filePath: "/workspace/src/note.txt", content: "hello\nworld" },
  });

  expect(parseWriteInput(writePart)).toEqual({
    path: "src/note.txt",
    content: "hello\nworld",
  });
});
