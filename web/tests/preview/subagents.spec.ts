import { detailSchema, feedSchema, type Message, type Subagent } from "../../src/chat-schemas";
import { publicChatID, test, expect } from "./fixtures.ts";

const message = (ID: string, Role: string, text: string): Message => ({
  ID,
  Role,
  Text: text,
  Provider: "",
  Model: "",
  Payload: { parts: [{ type: "text", text }] },
});

test("subagent links, menus, and restored tabs share a saved conversation", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  const agent: Subagent = {
    id: "child",
    number: 1,
    parentID: "root",
    title: "Review agent reliability",
    status: "idle",
    collection: "complete",
    created: 1,
    updatedAt: "2026-01-01",
  };
  await page.route("**/api/chats/completed", async (route) => {
    const response = await route.fetch();
    const detail = detailSchema.parse(await response.json());
    detail.subagents = [agent];
    detail.messages.push({
      ...message("task", "assistant", ""),
      Payload: {
        parts: [
          {
            id: "task",
            type: "tool",
            tool: "task",
            state: {
              status: "completed",
              title: "Review agent reliability",
              metadata: { sessionId: "child" },
              time: { start: 1000, end: 3000 },
              output: "Reviewed",
            },
          },
        ],
      },
    });
    await route.fulfill({ json: detail });
  });
  await page.route("**/api/chats/completed/subagents/child", (route) =>
    route.fulfill({
      json: {
        messages: [
          message("prompt", "user", "Inspect the agent runtime."),
          {
            ...message("checkpoint", "assistant", ""),
            Payload: { info: { summary: true, compactionStatus: "completed" }, parts: [] },
          },
          message("result", "assistant", "The saved result is available."),
        ],
      },
    }),
  );
  await page.goto(`/#chats/${await publicChatID(page, "completed")}`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const draft = page.getByLabel("Follow-up", { exact: true });
  await draft.fill("Keep my draft");
  await page.getByRole("button", { name: "Chat views", exact: true }).click();
  await page.getByRole("menuitem", { name: /Subagent 1/ }).click();
  const main = page.locator(".chat-main-pane");
  await expect(page.getByRole("complementary", { name: "Side panel" })).toHaveCount(0);
  await expect(main.getByRole("tab", { name: "Subagent 1", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(main.getByText("Inspect the agent runtime.", { exact: true })).toBeVisible();
  await expect(main.getByText("Context compacted", { exact: true })).toBeVisible();
  await expect(main.getByRole("button", { name: "Context compacted" })).toHaveCount(0);
  await expect(main.getByText("The saved result is available.", { exact: true })).toBeVisible();
  await expect(draft).toHaveText("Keep my draft");
  await page.reload();
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  await expect(main.getByText("The saved result is available.", { exact: true })).toBeVisible();
  await main.getByRole("button", { name: "Close Subagent 1", exact: true }).click();
  await page.getByRole("button", { name: /Worked for 2s.*1 subagent/ }).click();
  const link = page
    .locator(".chat-main-pane")
    .getByRole("button", { name: "Subagent 1", exact: true });
  await link.hover();
  await expect(page.getByText("Finished, 2s", { exact: true })).toBeVisible();
  await page.mouse.move(0, 0);
  await expect(page.getByText("Finished, 2s", { exact: true })).toBeHidden();
  await link.focus();
  await expect(page.getByText("Finished, 2s", { exact: true })).toBeVisible();
  await link.click();
  await expect(page.getByText("Finished, 2s", { exact: true })).toBeHidden();
  await expect(main.getByText("The saved result is available.", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(main).toBeVisible();
  await expect
    .poll(async () => {
      const bounds = await main.boundingBox();
      return bounds?.width ?? 0;
    })
    .toBeGreaterThan(350);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.setViewportSize({ width: 1440, height: 1000 });
  expect(errors).toEqual([]);
});

test("chat hover cards show saved subagent names and tasks", async ({ page }) => {
  await page.route("**/api/notifications*", async (route) => {
    const response = await route.fetch();
    const feed = feedSchema.parse(await response.json());
    const chat = feed.chats.find((item) => item.ID === "completed");
    if (!chat) throw new Error("Missing completed chat");
    chat.subagents = [
      {
        id: "review-ui",
        number: 2,
        title: "Review UI and product experience",
        model: { provider: "openai", model: "gpt-5" },
        durationMs: 62_000,
      },
      { id: "review-agent", number: 1, title: "Review agent reliability" },
    ];
    await route.fulfill({ json: feed });
  });
  await page.goto("/#chats/new");
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Main", exact: true });
  await nav.getByRole("link", { name: /Review the workspace changes/ }).hover();
  const preview = page.locator(".sidebar-chat-preview");
  await expect(preview.getByRole("region", { name: "Subagents" })).toBeVisible();
  await expect(preview.getByText("Subagent 2", { exact: true })).toBeVisible();
  await expect(
    preview.getByText("Review UI and product experience", { exact: true }),
  ).toBeVisible();
  await expect(preview.getByText("Subagent 1", { exact: true })).toBeVisible();
  await expect(preview.getByText("Review agent reliability", { exact: true })).toBeVisible();
  const ui = preview.getByRole("link", { name: /Review UI and product experience/ });
  await expect(ui.getByText("GPT-5")).toBeVisible();
  await expect(ui.getByText("1m 2s")).toBeVisible();
  const reliability = preview.getByRole("link", { name: /Review agent reliability/ });
  await expect(reliability.locator('[data-slot="model-icon"]')).toHaveCount(0);
  await expect(reliability.getByTitle("Latest task duration")).toHaveCount(0);
  await nav.getByRole("link", { name: /Check the project setup/ }).hover();
  await expect(preview.getByText("Check the project setup", { exact: true })).toBeVisible();
  await expect(preview.getByRole("region", { name: "Subagents" })).toHaveCount(0);
});

test("sidebar links open the saved subagent in its own chat and keep both drafts", async ({
  page,
}) => {
  const parent = await publicChatID(page, "subagents");
  const other = await publicChatID(page, "completed");
  await page.clock.install();
  await page.goto(`/#chats/${parent}`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const draft = page.getByLabel("Follow-up", { exact: true });
  await draft.fill("Parent draft");
  const nav = page.getByRole("navigation", { name: "Main", exact: true });
  const row = nav.getByRole("link", { name: /Understand the project/ });
  await expect(row).toHaveAttribute("href", `#chats/${parent}`);
  const otherRow = nav.getByRole("link", { name: /Review the workspace changes/ });
  await otherRow.click();
  await expect(page).toHaveURL(`/#chats/${other}`);
  await expect(draft).toHaveText("");
  await draft.fill("Other draft");

  const preview = page.locator(".sidebar-chat-preview");
  const reliability = preview.getByRole("link", { name: "Review agent reliability" });
  const ui = preview.getByRole("link", { name: "Review UI and product experience" });
  await row.hover();
  await expect(reliability).toHaveAttribute(
    "href",
    `#chats/${parent}?subagent=session-review-agent`,
  );
  await expect(ui).toHaveAttribute("href", `#chats/${parent}?subagent=session-review-ui`);
  await expect(ui.getByText("Claude Sonnet 4.6")).toBeVisible();
  await expect(ui.getByText("Subagent 2")).toBeVisible();
  await expect(ui.getByTitle("Latest task duration")).toHaveText("3s");
  await expect(ui).toHaveCSS("text-decoration-line", "none");
  const bounds = await ui.boundingBox();
  if (!bounds) throw new Error("Missing subagent link");
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, { steps: 40 });
  await expect(ui).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await ui.getByText("Subagent 2").click();
  await expect(preview).toBeHidden();
  await expect(page).toHaveURL(`/#chats/${parent}`);
  const main = page.locator(".chat-main-pane");
  await expect(main.getByRole("tab", { name: "Subagent 2" })).toBeFocused();
  await expect(main.getByText(/Review the chat UI and subagent navigation/)).toBeVisible();
  await expect(draft).toHaveText("Parent draft");

  await row.hover();
  await expect(reliability).toBeVisible();
  await row.focus();
  await page.keyboard.press("Tab");
  await expect(reliability).toBeFocused();
  await page.mouse.move(0, 0);
  // Wait past the hover close delay while keyboard focus is inside the preview.
  await page.clock.runFor(600);
  await expect(reliability).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Tab");
  await expect(ui).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(row).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    nav.getByRole("button", { name: "Actions for Understand the project" }),
  ).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(reliability).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(preview).toBeHidden();
  await expect(main.getByRole("tab", { name: "Subagent 1" })).toBeFocused();
  await expect(main.getByText(/Review the agent runtime and transcript persistence/)).toBeVisible();
  await expect(main.getByRole("tab", { name: "Subagent 2" })).toHaveCount(1);
  await page.goBack();
  await expect(page).toHaveURL(`/#chats/${other}`);
  await expect(draft).toHaveText("Other draft");
  await row.press("Enter");
  await expect(main.getByRole("tab", { name: "Subagent 1" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(draft).toHaveText("Parent draft");
});

test("subagent links work from a fresh page, the header and the narrow sidebar", async ({
  page,
}) => {
  const parent = await publicChatID(page, "subagents");
  await page.goto(`/#chats/${parent}?subagent=session-review-agent`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const main = page.locator(".chat-main-pane");
  await expect(main.getByText(/Review the agent runtime and transcript persistence/)).toBeVisible();
  await expect(page).toHaveURL(`/#chats/${parent}`);
  const title = main.getByRole("tab", { name: "Understand the project" });
  await title.hover();
  const summary = page.getByLabel("Chat summary", { exact: true });
  const ui = summary.getByRole("link", { name: "Review UI and product experience" });
  await expect(ui.getByText("Claude Sonnet 4.6")).toBeVisible();
  await ui.getByText("3s", { exact: true }).click();
  await expect(summary).toBeHidden();
  await expect(main.getByRole("tab", { name: "Subagent 2" })).toBeFocused();
  await expect(main.getByText(/Review the chat UI and subagent navigation/)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open side panel", exact: true }).click();
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Main", exact: true });
  await nav.getByRole("link", { name: /Understand the project/ }).focus();
  await page.keyboard.press("Tab");
  const preview = page.locator(".sidebar-chat-preview");
  const focused = preview.getByRole("link", { name: "Review agent reliability" });
  await expect(focused).toBeFocused();
  await expect(focused.getByText("Claude Sonnet 4.6")).toBeVisible();
  expect(await preview.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.keyboard.press("Enter");
  await expect(nav).toBeHidden();
  await expect(main.getByRole("tab", { name: "Subagent 1" })).toBeFocused();
  await expect(main.getByText(/Review the agent runtime and transcript persistence/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await main.getByRole("button", { name: "Close Subagent 1" }).click();
  await page.reload();
  await expect(main.getByRole("tab", { name: "Subagent 2" })).toBeVisible();
  await expect(main.getByRole("tab", { name: "Subagent 1" })).toHaveCount(0);
});

test("subagent tabs follow their pane and close like Diffs", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(`/#chats/${await publicChatID(page, "subagents")}`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const main = page.locator(".chat-main-pane");
  await main.getByRole("button", { name: "Chat views", exact: true }).click();
  await page.getByRole("menuitem", { name: /Subagent 1/ }).click();
  await expect(page.getByRole("complementary", { name: "Side panel" })).toHaveCount(0);
  await expect(main.getByText(/Review the agent runtime and transcript persistence/)).toBeVisible();
  await main.getByRole("button", { name: "Chat views", exact: true }).click();
  await page.getByRole("menuitem", { name: "Diffs", exact: true }).click();
  await expect(main.getByRole("tab", { name: "Diffs", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await main.getByRole("tab", { name: "Diffs", exact: true }).hover();
  await main.getByRole("button", { name: "Close Diffs", exact: true }).click();
  await main.getByRole("tab", { name: "Subagent 1", exact: true }).click();
  await expect(main.getByRole("button", { name: "Close Subagent 1", exact: true })).toHaveCSS(
    "opacity",
    "1",
  );
  await main.getByRole("button", { name: "Close Subagent 1", exact: true }).click();
  await expect(main.getByRole("tab", { name: "Subagent 1", exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Follow-up", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Open side panel", exact: true }).click();
  const side = page.getByRole("complementary", { name: "Side panel" });
  await side.getByRole("button", { name: "Side panel views", exact: true }).click();
  await page.getByRole("menuitem", { name: /Subagent 2/ }).click();
  await expect(side.getByText(/Review the chat UI and subagent navigation/)).toBeVisible();
  await expect(main.getByRole("tab", { name: "Subagent 2", exact: true })).toHaveCount(0);
  await side.getByRole("button", { name: "Side panel views", exact: true }).click();
  await page.getByRole("menuitem", { name: /Subagent 1/ }).click();
  await side.getByRole("tab", { name: "Subagent 2", exact: true }).click();
  await side.getByRole("button", { name: "Close Subagent 2", exact: true }).click();
  await expect(side.getByRole("tab", { name: "Subagent 2", exact: true })).toHaveCount(0);
  await side.getByRole("tab", { name: "Subagent 1", exact: true }).click();
  await side.getByRole("button", { name: "Close Subagent 1", exact: true }).click();
  await expect(side.getByRole("tab", { name: "Overview", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(side.getByRole("tablist")).toHaveCSS("scrollbar-width", "none");
});

test("nested subagents show their parent and outcome without a reply", async ({ page }) => {
  const parent = await publicChatID(page, "completed");
  await page.route("**/api/chats/completed", async (route) => {
    const response = await route.fetch();
    const detail = detailSchema.parse(await response.json());
    const agent: Subagent = {
      id: "child",
      number: 1,
      parentID: "root",
      title: "Review",
      status: "idle",
      collection: "complete",
      created: 1,
      updatedAt: "1",
    };
    detail.subagents = [
      agent,
      { ...agent, id: "nested", number: 2, parentID: "child", title: "Inspect", status: "stopped" },
    ];
    await route.fulfill({ json: detail });
  });
  await page.route("**/api/chats/completed/subagents/nested", (route) =>
    route.fulfill({ json: { messages: [] } }),
  );
  await page.goto(`/#chats/${parent}`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  await page.getByRole("button", { name: "Chat views", exact: true }).click();
  await page.getByRole("menuitem", { name: /Subagent 2/ }).click();
  const main = page.locator(".chat-main-pane");
  await expect(main.getByText("From Subagent 1 · Interrupted")).toBeVisible();
  await expect(main.getByText("No saved messages")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(main.getByText("From Subagent 1 · Interrupted")).toBeVisible();
});
