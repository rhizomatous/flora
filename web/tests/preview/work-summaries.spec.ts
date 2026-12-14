import assert from "node:assert/strict";

import type { Message, Part } from "../../src/chat-schemas.ts";
import { test, expect, publicChatID } from "./fixtures.ts";

function message(id: string, parts: Part[], role = "assistant"): Message {
  return { ID: id, Role: role, Text: "", Provider: "", Model: "", Payload: { parts } };
}

test("running steps stay aligned as the summary and details toggle independently", async ({
  page,
}) => {
  await page.request.post("/__preview/control?action=restart");
  await page.request.post("/__preview/control?action=pause");
  await page.goto(`/#chats/${await publicChatID(page, "working")}`);
  const summary = page.locator('[data-slot="work-summary"]');
  const parent = summary.getByRole("button", { name: /Working for/ });
  const step = summary.getByRole("button", { name: /Check workspace.*running/ });
  const panel = summary.locator('[data-slot="code-block"]');
  await expect(step).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const positions = () =>
      step
        .locator(
          '[data-slot="trace-line"] > :is([data-slot="trace-icon"], [data-slot="trace-title"])',
        )
        .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().left));
    const [icon, title] = await positions();
    assert.ok(icon !== undefined && title !== undefined && icon < title);

    for (const [trigger, historyOpen, detailsOpen] of [
      [step, false, true],
      [parent, true, true],
      [step, true, false],
      [parent, false, false],
      [parent, true, false],
      [step, true, true],
      [parent, false, true],
      [step, false, false],
    ] as const) {
      await trigger.press("Enter");
      await expect(trigger).toBeFocused();
      await expect(parent).toHaveAttribute("aria-expanded", String(historyOpen));
      await expect(step).toHaveAttribute("aria-expanded", String(detailsOpen));
      await expect(summary.locator("[data-step-id]")).toHaveCount(1);
      assert.deepEqual(await positions(), [icon, title]);
      if (detailsOpen) {
        await expect(panel).toBeVisible();
        const bounds = await panel.boundingBox();
        assert.equal(bounds?.x, title);
      } else {
        await expect(panel).toBeHidden();
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
  }
});

test("live work grouping, disclosure state, and focus", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const canonical = await publicChatID(page, "working");
  let phase = 0;
  let sequence = 0;
  await page.route("**/api/chats/working/events", (route) => {
    sequence++;
    return route.fulfill({
      contentType: "text/event-stream",
      body: `retry: 100\nevent: activity\ndata: ${JSON.stringify({ ChatID: "working", Sequence: sequence, Kind: "message.runtime" })}\n\n`,
    });
  });
  const start = Date.now() - 3000;
  await page.route("**/api/chats/working", (route) => {
    const read: Part = {
      id: "read",
      type: "tool",
      tool: "read",
      state: {
        status: phase === 0 ? "running" : "error",
        title: "Read configuration",
        input: { filePath: "/workspace/config.ts" },
        time: { start, ...(phase > 0 ? { end: start + 500 } : {}) },
        ...(phase > 0 ? { error: "File not found" } : {}),
      },
    };
    const check: Part = {
      id: "check",
      type: "tool",
      tool: "bash",
      state: {
        status: phase < 2 ? "running" : "completed",
        title: "Run project checks",
        input: { command: "npm test" },
        output: phase < 2 ? "" : "Checks passed",
        time: { start: start + 500, ...(phase >= 2 ? { end: start + 2500 } : {}) },
      },
    };
    const messages = [
      message("user", [{ type: "text", text: "Fix the configuration" }], "user"),
      message("snapshot", [{ type: "snapshot", snapshot: "before" }]),
      message("a", [read]),
      message("patch", [{ type: "patch", hash: "after", files: ["/workspace/config.ts"] }]),
    ];
    if (phase === 3) {
      messages.push(
        message("update", [
          { type: "text", text: "I found a missing file. Checking the project next." },
        ]),
      );
    }
    if (phase > 0) messages.push(message("b", [check]));
    if (phase >= 2) {
      messages.push(message("final", [{ type: "text", text: "The project checks passed." }]));
    }
    return route.fulfill({
      json: {
        chat: {
          ID: "working",
          PublicID: canonical,
          Title: "Work summaries",
          ProjectID: "preview",
          Status: phase >= 2 ? "idle" : "working",
          StatusReason: "",
          UpdatedAt: "",
          ImageDigest: "",
          HarnessVersion: "",
          StartingCommits: {},
        },
        messages,
      },
    });
  });
  phase = 0;
  await page.goto(`/#chats/${await publicChatID(page, "working")}`);
  const groups = page.locator('[data-slot="work-summary"]');
  await expect(groups).toHaveCount(1);
  await expect(
    page.getByLabel("Current activity").getByRole("button", { name: /Read configuration/ }),
  ).toBeVisible();
  await page
    .getByLabel("Current activity")
    .getByRole("button", { name: /Read configuration/ })
    .click();
  const history = groups.getByRole("button", { name: /Working.*1 step/ });
  await expect(history).toHaveAttribute("aria-expanded", "false");
  await expect(
    groups.locator('[data-slot="code-block-title"]').filter({ hasText: "config.ts" }),
  ).toBeVisible();
  await expect(groups.getByRole("button", { name: /Read configuration/ })).toBeFocused();
  await history.press("Space");
  await expect(history).toBeFocused();
  phase = 1;
  const fullHistory = groups.getByRole("button", { name: /Working.*2 steps.*1 failed/ });
  await expect(fullHistory).toHaveAttribute("aria-expanded", "true");
  const command = groups.locator('[data-step-id="b:check"]');
  const error = page.getByText("File not found", { exact: true });
  await expect(error).toBeVisible();
  await fullHistory.click();
  await expect(error).toBeHidden();
  await expect(command).toBeVisible();
  await fullHistory.click();
  await expect(error).toBeVisible();
  await expect(command).toBeVisible();
  await expect(groups).toHaveCount(1);
  phase = 2;
  const completed = groups.getByRole("button", { name: /Worked for 2s.*2 steps.*1 failed/ });
  await expect(completed).toHaveAttribute("aria-expanded", "true");
  await expect(completed.locator('[data-slot="trace-line"]')).not.toHaveAttribute(
    "data-status",
    "error",
  );
  await command.getByRole("button", { name: /Run project checks/ }).click();
  await expect(command.locator('[data-slot="code-block-content"]')).toHaveText([
    "npm test",
    "Checks passed",
  ]);
  await expect(page.getByText("File not found", { exact: true })).toBeVisible();
  await completed.click();
  await expect(page.getByText("File not found", { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(completed).toHaveAttribute("aria-expanded", "false");
  await expect(groups).toHaveCount(1);
  phase = 3;
  await expect(groups).toHaveCount(2);
  await expect(
    groups.first().getByRole("button", { name: /Worked for less than 1s/ }),
  ).toBeVisible();
  await expect(
    page.getByText("I found a missing file. Checking the project next.", { exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await groups.first().getByRole("button").click();
  await groups
    .first()
    .getByRole("button", { name: /Read configuration/ })
    .click();
  await expect(page.getByText("File not found", { exact: true })).toBeVisible();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.deepEqual(errors, []);
});

test("empty reasoning, superseded todos, and container plumbing are filtered or grouped cleanly", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const canonical = await publicChatID(page, "completed");
  await page.route("**/api/chats/completed", (route) =>
    route.fulfill({
      json: {
        chat: {
          ID: "completed",
          PublicID: canonical,
          Title: "Cleaned work trace",
          ProjectID: "preview",
          Status: "idle",
          StatusReason: "",
          UpdatedAt: "",
          ImageDigest: "",
          HarnessVersion: "",
          StartingCommits: {},
        },
        messages: [
          message("user", [{ type: "text", text: "Update the site" }], "user"),
          message("work", [
            { id: "r0", type: "reasoning", text: "", time: { start: 0, end: 2000 } },
            {
              id: "r1",
              type: "reasoning",
              text: "**Deciding on a green palette**\n\nUsing `tokens.css` for the theme.",
              time: { start: 2000, end: 4000 },
            },
            {
              id: "meta",
              type: "tool",
              tool: "read",
              state: {
                status: "completed",
                title: "../home/flora/.flora-repositories.json",
                input: { filePath: "/home/flora/.flora-repositories.json" },
                time: { start: 4000, end: 4100 },
              },
            },
            {
              id: "todo0",
              type: "tool",
              tool: "todowrite",
              state: {
                status: "completed",
                input: { todos: [{ content: "Inspect", status: "in_progress" }] },
                time: { start: 4100, end: 4200 },
              },
            },
            {
              id: "read1",
              type: "tool",
              tool: "read",
              state: {
                status: "completed",
                title: "css/tokens.css",
                input: { filePath: "/workspace/css/tokens.css" },
                output: [
                  "<path>/workspace/css/tokens.css</path>",
                  "<type>file</type>",
                  "<content>1: :root {",
                  "2:   --accent: #333;",
                  "3: }",
                  "",
                  "(End of file - total 3 lines)",
                  "</content>",
                ].join("\n"),
                time: { start: 4200, end: 4300 },
              },
            },
            {
              id: "glob1",
              type: "tool",
              tool: "glob",
              state: {
                status: "completed",
                title: "app",
                input: { path: "/workspace/app", pattern: "**/*.css" },
                metadata: { count: 2 },
                output: "/workspace/app/globals.css\n/workspace/app/page.module.css",
                time: { start: 4300, end: 4400 },
              },
            },
            {
              id: "task1",
              type: "tool",
              tool: "task",
              state: {
                status: "completed",
                title: "Map website styling",
                input: {
                  description: "Map website styling",
                  prompt: "Inspect styling tokens across /workspace.",
                  subagent_type: "explore",
                },
                metadata: { sessionId: "sub-1" },
                output: [
                  "task_id: sub-1 (for resuming to continue this task if needed)",
                  "",
                  "<task_result>",
                  "## Site map",
                  "",
                  "- **Tokens:** `css/tokens.css`",
                  "</task_result>",
                ].join("\n"),
                time: { start: 4350, end: 4400 },
              },
            },
            {
              id: "patch1",
              type: "tool",
              tool: "apply_patch",
              state: {
                status: "completed",
                title: "Success. Updated the following files:\nM css/tokens.css\nM app/layout.tsx",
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
                      filePath: "/workspace/app/layout.tsx",
                      relativePath: "app/layout.tsx",
                      type: "update",
                      additions: 1,
                      deletions: 0,
                      diff: [
                        "--- /workspace/app/layout.tsx",
                        "+++ /workspace/app/layout.tsx",
                        "@@ -1,2 +1,3 @@",
                        " export default function Layout() {",
                        "+  // Green theme",
                        " }",
                      ].join("\n"),
                    },
                  ],
                },
                time: { start: 4400, end: 4600 },
              },
            },
            {
              id: "env1",
              type: "tool",
              tool: "read",
              state: {
                status: "completed",
                title: "../home/flora/.bun",
                input: { filePath: "/home/flora/.bun" },
                time: { start: 4600, end: 4800 },
              },
            },
            {
              id: "env2",
              type: "tool",
              tool: "bash",
              state: {
                status: "completed",
                title: "Installs locked dependencies",
                input: { command: "/home/flora/.bun/bin/bun install --frozen-lockfile" },
                time: { start: 4800, end: 5800 },
              },
            },
            {
              id: "chk1",
              type: "tool",
              tool: "bash",
              state: {
                status: "completed",
                title: "Runs linters",
                input: { command: "/home/flora/.bun/bin/bun run lint" },
                time: { start: 5800, end: 6200 },
              },
            },
            {
              id: "chk2",
              type: "tool",
              tool: "bash",
              state: {
                status: "completed",
                title: "Checks types",
                input: { command: "/home/flora/.bun/bin/bun run typecheck" },
                time: { start: 6200, end: 6600 },
              },
            },
            {
              id: "shot",
              type: "tool",
              tool: "read",
              state: {
                status: "completed",
                title: "../tmp/preview.png",
                input: { filePath: "/tmp/preview.png" },
                time: { start: 6600, end: 7000 },
              },
            },
            {
              id: "todo1",
              type: "tool",
              tool: "todowrite",
              state: {
                status: "completed",
                input: { todos: [{ content: "Inspect", status: "completed" }] },
                time: { start: 7000, end: 7100 },
              },
            },
          ]),
          message("final", [{ type: "text", text: "Done." }]),
        ],
      },
    }),
  );
  await page.goto(`/#chats/${canonical}`);
  const summary = page.locator('[data-slot="work-summary"]');
  const toggle = summary.getByRole("button", {
    name: /Worked for 7s.*6 steps, 2 files edited, 1 subagent/,
  });
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(summary).not.toContainText(".flora-repositories.json");
  await expect(summary).not.toContainText("Reasoning");
  await expect(summary).not.toContainText("0 of 1 done");

  const thought = summary.getByRole("button", { name: /Deciding on a green palette/ });
  await expect(thought).toBeVisible();
  await thought.click();
  await expect(summary.locator("code").filter({ hasText: "tokens.css" })).toBeVisible();

  const exploreGroup = summary.getByRole("button", { name: /Read 1 file, listed 1 directory/ });
  await expect(exploreGroup).toBeVisible();
  await exploreGroup.click();
  const readStep = summary.locator('[data-step-id="work:read1"]');
  await readStep.getByRole("button", { name: /Read css\/tokens\.css/ }).click();
  await expect(readStep.locator('[data-slot="code-block-line"]')).toHaveCount(3);
  await expect(readStep).toContainText("--accent: #333;");
  await expect(readStep).not.toContainText("<path>");
  await expect(readStep).not.toContainText("<content>");
  await expect(readStep).not.toContainText('"filePath"');

  const globStep = summary.locator('[data-step-id="work:glob1"]');
  await globStep.getByRole("button", { name: /Listed app/ }).click();
  await expect(globStep).toContainText("**/*.css in app");
  await expect(globStep).toContainText("app/globals.css");
  await expect(globStep).not.toContainText("/workspace/app/globals.css");

  const taskStep = summary.locator('[data-step-id="work:task1"]');
  await taskStep.getByRole("button", { name: /Map website styling/ }).click();
  await expect(taskStep.getByRole("heading", { name: "Site map" })).toBeVisible();
  await expect(taskStep).toContainText("Inspect styling tokens across /workspace.");
  await expect(taskStep).not.toContainText("task_id:");
  await expect(taskStep).not.toContainText("<task_result>");

  const patchStep = summary.locator('[data-step-id="work:patch1"]');
  await patchStep.getByRole("button", { name: /Edited 2 files/ }).click();
  await expect(patchStep.getByRole("region", { name: "Diff for css/tokens.css" })).toBeVisible();
  await expect(patchStep.getByRole("region", { name: "Diff for app/layout.tsx" })).toBeVisible();
  await expect(patchStep).toContainText("--accent: #39745B;");
  await expect(patchStep).not.toContainText("patchText");
  await expect(patchStep).not.toContainText("Index:");

  await expect(summary.getByRole("button", { name: /Ran 2 checks/ })).toBeVisible();
  await expect(summary.getByRole("button", { name: /Read \/tmp\/preview\.png/ })).toBeVisible();
  const envGroup = summary.getByRole("button", { name: /Environment setup.*2 steps/ });
  await expect(envGroup).toBeVisible();
  await envGroup.click();
  await expect(summary.getByRole("button", { name: /Read ~\/\.bun/ })).toBeVisible();
  await expect(summary.getByRole("button", { name: /Installs locked dependencies/ })).toBeVisible();
});
