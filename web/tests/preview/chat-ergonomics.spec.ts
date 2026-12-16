import assert from "node:assert/strict";

import { test, expect, publicChatID } from "./fixtures.ts";

test("the transcript and sidebar show only their own scrollbar while scrolling", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1350, height: 640 });
  await page.goto(`/#chats/${await publicChatID(page, "pagination")}`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const chat = page.getByRole("region", { name: "Chat messages", exact: true });
  const sidebar = page.locator('[data-slot="sidebar-content"]');
  const bar = ':scope > [data-slot="scroll-area-scrollbar"][data-orientation="vertical"]';
  const chatBar = chat.locator("..").locator(bar);
  const sidebarBar = sidebar.locator("..").locator(bar);
  const distanceFromEnd = () =>
    chat.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  await expect(chatBar).toHaveCount(1);
  await expect(sidebarBar).toHaveCount(1);
  await expect.poll(distanceFromEnd).toBeLessThan(1);
  await chat.hover();
  await expect(chatBar).toBeHidden();
  await page.mouse.wheel(0, -10_000);
  await expect(chatBar).toBeVisible();
  await expect(sidebarBar).toBeHidden();
  await expect(chatBar).toBeHidden();
  await expect(chat).toHaveJSProperty("scrollTop", 0);

  await sidebar.hover();
  const position = await sidebar.evaluate((el) => el.scrollTop);
  await page.mouse.wheel(0, position > 60 ? -60 : 60);
  await expect(sidebarBar).toBeVisible();
  await expect(chatBar).toBeHidden();
  await expect(sidebarBar).toBeHidden();
  await page.getByRole("button", { name: "Jump to latest" }).click();
  await expect.poll(distanceFromEnd).toBeLessThan(1);
});

test("chat drafts, activity, and responsive layout", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  page.setDefaultTimeout(10_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.request.post("/__preview/control?action=restart");
  await page.request.post("/__preview/control?action=pause");
  await page.goto(`/#chats/${await publicChatID(page, "working")}`);
  const draft = page.getByLabel("Follow-up", { exact: true });
  await expect(draft).toBeEnabled();
  await draft.fill("Keep this draft");
  await draft.press("Enter");
  await expect(draft).toHaveText("Keep this draft");
  await draft.press("Shift+Enter");
  await expect(draft).toHaveText(/^Keep this draft\n$/u);
  await page.reload();
  await expect(draft).toHaveText(/^Keep this draft\n$/u);
  const menu = await page.getByRole("button", { name: "Menu", exact: true }).boundingBox();
  const heading = await page
    .getByRole("heading", { name: "Check the project setup", exact: true })
    .boundingBox();
  assert.ok(
    menu && heading && Math.abs(menu.y + menu.height / 2 - heading.y - heading.height / 2) < 2,
  );
  await page.request.post("/__preview/control?action=play");
  await expect(
    page.getByLabel("Current activity").getByRole("button", { name: /Running command/ }),
  ).toBeVisible();
  await page.request.post("/__preview/control?action=pause");
  await page.reload();
  await expect(page.getByLabel("Current activity")).toBeVisible();
  await expect(draft).toHaveText(/^Keep this draft\n$/u);
  await page.request.post("/__preview/control?action=play");
  await expect(page.getByLabel("Current activity")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Worked for/ }).first()).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await page.goto(`/#chats/${await publicChatID(page, "completed")}`);
  await expect(draft).toHaveText("");
  await page.locator('[data-slot="message"][data-align="start"] [data-slot="markdown"]').waitFor();
  const summary = page.getByRole("button", { name: /Worked for/ }).first();
  await summary.scrollIntoViewIfNeeded();
  await expect(summary).toHaveAttribute("aria-expanded", "false");
  await summary.click();
  await page.getByRole("button", { name: /Running command.*completed/ }).click();
  await expect(page.getByText("Checks passed", { exact: false }).first()).toBeVisible();
  await page.route("**/api/chats/completed/messages", (route) =>
    route.fulfill({ status: 500, json: { error: "Try again" } }),
  );
  await draft.fill("Retain on failure");
  await draft.press("Enter");
  await expect(page.getByRole("alert")).toContainText("Try again");
  await expect(draft).toHaveText("Retain on failure");
  await page.unroute("**/api/chats/completed/messages");
  await page.route("**/api/chats/completed/messages", (route) =>
    route.fulfill({
      json: {
        Message: {
          ID: "accepted",
          Role: "user",
          Text: "Retain on failure",
          Provider: "",
          Model: "",
          Payload: {},
        },
        Duplicate: false,
      },
    }),
  );
  await draft.press("Enter");
  await expect(draft).toHaveText("");
  await page.reload();
  await expect(draft).toHaveText("");
  await page.goto(`/#chats/${await publicChatID(page, "working")}`);
  await expect(draft).toHaveText(/^Keep this draft\n$/u);
  await page.goto(`/#chats/${await publicChatID(page, "recovery")}`);
  await expect(page.getByRole("button", { name: /1 failed/ })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await page.goto(`/#chats/${await publicChatID(page, "long")}`);
  await page.locator('[data-slot="markdown"]').first().waitFor();
  const viewport = page.getByLabel("Chat messages", { exact: true });
  await viewport.hover();
  await page.mouse.wheel(0, -10_000);
  await expect(page.getByRole("button", { name: "Jump to latest" })).toHaveAttribute(
    "data-active",
    "true",
  );
  const before = await draft.boundingBox();
  await page.getByRole("button", { name: "Jump to latest" }).click();
  await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  assert.deepEqual(await draft.boundingBox(), before);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#chats/${await publicChatID(page, "waiting")}`);
  await expect(page.getByRole("form", { name: "Questions", exact: true })).toBeVisible();
  await expect(draft).toBeEnabled();
  const bounds = await draft.boundingBox();
  assert.ok(bounds && bounds.y >= 0 && bounds.y + bounds.height <= 844);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight), 844);
  assert.deepEqual(errors, []);
});

test("shared composer stays compact and preserves drafts", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.route("**/api/chats/*/runtime", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        state: "running",
        observedAt: new Date().toISOString(),
        cpuLimit: 2,
        memoryLimit: 4 * 2 ** 30,
        usage: null,
        collectionError: "",
      }),
    }),
  );
  for (const width of [1512, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/#chats/new");
    const message = page.getByLabel("Message", { exact: true });
    await message.fill("Draft a task");
    const start = await page.getByRole("button", { name: "Start chat", exact: true }).boundingBox();
    await page.goto(`/#chats/${await publicChatID(page, "completed")}`);
    const followUp = page.getByLabel("Follow-up", { exact: true });
    await followUp.fill("Draft a follow-up");
    const send = await page
      .getByRole("button", { name: "Send message", exact: true })
      .boundingBox();
    for (const name of [/^Model:/, /^Reasoning effort:/, "Machine"]) {
      const offsets = await page.getByRole("button", { name, exact: true }).evaluate((button) => {
        const label = button.querySelector(".florets-control-label")?.getBoundingClientRect();
        if (!label) throw new Error("Missing composer label");
        const center = label.y + label.height / 2;
        return [...button.querySelectorAll(':scope > svg, :scope > [aria-hidden="true"]')].map(
          (icon) => {
            const rect = icon.getBoundingClientRect();
            return Math.abs(rect.y + rect.height / 2 - center);
          },
        );
      });
      assert.ok(
        offsets.length > 0 && offsets.every((offset) => offset < 0.1),
        `${name} at ${width}px`,
      );
    }
    assert.ok(start && send && start.width === send.width && start.height === send.height);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    await page.getByRole("button", { name: "Add attachments and context", exact: true }).click();
    await expect(
      page.getByRole("menuitem", { name: "Upload attachment", exact: true }),
    ).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(followUp).toHaveText("Draft a follow-up");
    await page.getByRole("button", { name: "Machine", exact: true }).click();
    await expect(page.getByRole("menu").getByText("Machine", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Context usage", exact: true }).click();
    await expect(page.getByRole("progressbar", { name: "Context window used" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Linked pull requests (0)", exact: true }),
    ).toHaveCount(0);
    await expect(followUp).toHaveText("Draft a follow-up");
  }
  assert.deepEqual(errors, []);
});

test("title summary opens independently of the plus menu", async ({ page }) => {
  await page.goto(`/#chats/${await publicChatID(page, "completed")}`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const title = page.getByRole("button", { name: "Review the workspace changes", exact: true });
  const summary = page.getByLabel("Chat summary", { exact: true });
  await title.hover();
  await expect(summary).toBeVisible();
  await expect(summary.getByText("Idle", { exact: true })).toBeVisible();
  await expect(
    summary.getByLabel(`Chat ID: ${await publicChatID(page, "completed")}`, { exact: true }),
  ).toBeVisible();
  await expect(summary.locator("time")).toHaveAttribute("datetime", /.+/);
  await page.keyboard.press("Escape");
  await expect(summary).toBeHidden();
  await title.focus();
  await expect(summary).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Chat views", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "New shell", exact: true })).toBeVisible();
  await expect(summary).toBeHidden();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await title.click();
  await expect(summary).toBeVisible();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
});
