import type { Page } from "@playwright/test";

import { publicChatID, test, expect } from "./fixtures.ts";

async function openView(page: Page, name: string | RegExp) {
  await page.getByRole("button", { name: "Chat views", exact: true }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

test("Diffs centers the missing diff in the waiting chat", async ({ page }) => {
  await page.goto(`/#chats/${await publicChatID(page, "waiting")}`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  await openView(page, "Diffs");
  const panel = page.getByRole("region", { name: "Chat changes" });
  const status = panel.getByRole("status");
  await expect(status).toHaveText("No diff available yet");
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect(panel.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Diffs", exact: true })).toBeFocused();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const bounds = await panel.boundingBox();
    const title = await status.getByText("No diff available yet").boundingBox();
    if (!bounds || !title) throw new Error("Missing diff status");
    expect(Math.abs(title.x + title.width / 2 - bounds.x - bounds.width / 2)).toBeLessThan(2);
    expect(Math.abs(title.y + title.height / 2 - bounds.y - bounds.height / 2)).toBeLessThan(32);
    expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
  }
});

test("Diffs separates loading, errors, and saved comparisons with no files", async ({ page }) => {
  await page.clock.install();
  const pending = Promise.withResolvers<null>();
  const snapshot = {
    id: "empty",
    capturedAt: "2026-01-01T00:00:00Z",
    base: "a".repeat(40),
    files: [],
  };
  let failure = "Could not capture changes.";
  let saved = false;
  let offline = false;
  await page.route("**/api/chats/waiting/changes", async (route) => {
    await pending.promise;
    if (offline) return route.fulfill({ status: 503 });
    await route.fulfill({
      json: {
        snapshot: saved ? snapshot : null,
        error: failure,
        stale: !saved,
        pulls: { items: [], error: "", checkedAt: "" },
      },
    });
  });
  await page.goto(`/#chats/${await publicChatID(page, "waiting")}`);
  await openView(page, "Diffs");
  const panel = page.getByRole("region", { name: "Chat changes" });
  const status = panel.getByRole("status");
  const alert = panel.getByRole("alert");
  await expect(status).toHaveText("Loading changes…");
  pending.resolve(null);
  await expect(alert).toHaveText(failure);
  await expect(status).toHaveCount(0);
  failure = "";
  await page.clock.fastForward(5000);
  await expect(status).toHaveText("No diff available yet");
  await expect(alert).toHaveCount(0);
  saved = true;
  await page.clock.fastForward(5000);
  await expect(status).toHaveText("No changes from the starting commit");
  await expect(alert).toHaveCount(0);
  await expect(panel.getByRole("button")).toHaveCount(0);
  offline = true;
  await page.clock.fastForward(5000);
  await expect(alert).toHaveText("Couldn’t load the latest diff.");
  await expect(status).toContainText("No changes from the starting commit");
  await expect(status).toContainText("Saved changes may be out of date.");
});

test("Files and subagent chats report empty results in the selected view", async ({ page }) => {
  await page.route("**/api/chats/subagents/workspace?revision=*", (route) =>
    route.fulfill({ json: { repositories: [] } }),
  );
  await page.route("**/api/chats/subagents/subagents/*", (route) =>
    route.fulfill({ json: { messages: [] } }),
  );
  await page.goto(`/#chats/${await publicChatID(page, "subagents")}`);
  await openView(page, "Files");
  const main = page.locator(".chat-main-pane");
  await expect(
    main.getByRole("status").filter({ hasText: "No repositories in this workspace" }),
  ).toBeVisible();
  await openView(page, /Subagent 1/);
  await expect(main.getByRole("status").filter({ hasText: "No saved messages" })).toBeVisible();
  await expect(main.getByText("No repositories in this workspace")).toBeHidden();
});
