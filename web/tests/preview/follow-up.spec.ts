import { detailSchema } from "../../src/chat-schemas.ts";
import { test, expect, publicChatID } from "./fixtures.ts";

test.use({ locale: "en-US", timezoneId: "Europe/London" });
function followUp(id: string) {
  return {
    id: "one-shot",
    name: "Follow-up",
    timeZone: "America/New_York",
    instructions: "Check the CI results for PR #123 and fix any failures.",
    time: "",
    frequency: "once",
    mode: "same",
    days: null,
    chatID: "focus",
    publicChatID: id,
    projectID: "project",
    revision: 1,
    nextRun: "2030-01-12T17:00:00Z",
    enabled: true,
  };
}
for (const width of [1440, 320]) {
  test(`manage an agent follow-up at ${width}px`, async ({ page }) => {
    const id = await publicChatID(page, "focus");
    await page.setViewportSize({ width, height: 800 });
    const item = followUp(id);
    await page.route("**/api/chats/focus", async (route) => {
      const response = await route.fetch();
      const detail = detailSchema.parse(await response.json());
      const sourceMessageID = detail.messages.findLast((m) => m.Role === "user")?.ID;
      await route.fulfill({
        response,
        json: { ...detail, followUps: [{ ...item, sourceMessageID }] },
      });
    });
    let retry = true;
    await page.route("**/api/automations/one-shot/follow-up", async (route) => {
      const cancel = item.revision === 2;
      expect(route.request().method()).toBe("PUT");
      expect(route.request().postDataJSON()).toEqual({
        revision: item.revision,
        cancel,
        timeZone: item.timeZone,
        ...(cancel ? {} : { at: "2030-01-13T14:30" }),
      });
      if (retry) {
        retry = false;
        await route.fulfill({ status: 409, json: { error: "Schedule changed." } });
        return;
      }
      item.revision++;
      item.enabled = !cancel;
      item.nextRun = "2030-01-13T19:30:00Z";
      await route.fulfill({ json: item });
    });
    await page.goto(`/#chats/${id}`);
    await page.getByRole("button", { name: "Hide controls", exact: true }).click();
    const entry = page.locator('[data-slot="follow-up"]').filter({ hasText: item.instructions });
    await expect(entry).toContainText("Jan 12, 12:00 PM EST");
    const edit = entry.getByRole("button", { name: /Reschedule follow-up/u });
    await edit.press("Enter");
    const field = page.getByLabel("Follow-up time in America/New_York");
    await expect(field).toHaveValue("12:00");
    await field.press("Escape");
    await expect(edit).toBeFocused();
    await edit.click();
    const calendar = page.getByRole("dialog", { name: "Reschedule follow-up" });
    await expect(calendar).toBeInViewport({ ratio: 1 });
    await calendar.getByRole("button", { name: /January 13/u }).click();
    await field.fill("14:30");
    const save = calendar.getByRole("button", { name: "Save" });
    await save.click();
    await expect(page.getByText("Schedule changed.")).toBeVisible();
    await expect(field).toHaveValue("14:30");
    await save.click();
    await expect(entry).toContainText("Jan 13, 2:30 PM EST");
    const menu = entry.getByRole("button", { name: "Follow-up options" });
    await menu.press("Enter");
    const cancel = page.getByRole("menuitem", { name: "Cancel follow-up" });
    await cancel.press("Escape");
    await expect(menu).toBeFocused();
    await menu.click();
    await cancel.click();
    await expect(entry).toContainText("canceled");
    await expect(entry.getByRole("button")).toHaveCount(0);
  });

  test(`follow-up list and run result at ${width}px`, async ({ page }) => {
    const id = await publicChatID(page, "focus");
    await page.setViewportSize({ width, height: 640 });
    const item = {
      ...followUp(id),
      enabled: false,
      instructions: `Check CI for ${"a".repeat(160)}`,
    };
    const run = {
      id: "run",
      automationID: item.id,
      scheduledAt: item.nextRun,
      startedAt: item.nextRun,
      status: "completed",
      reason: "",
      chatID: item.chatID,
      publicChatID: id,
      messageID: "first",
    };
    await page.route("**/api/automations", async (route) => {
      await route.fulfill({ json: [{ ...item, latestRun: run }] });
    });
    await page.route("**/api/automations/one-shot", async (route) => {
      await route.fulfill({ json: { automation: item, runs: [run] } });
    });
    await page.goto("/#automations");
    await page.getByRole("button", { name: "Hide controls", exact: true }).click();
    const link = page.getByRole("link", { name: /Open automation: Check CI/u });
    await expect(link).toBeVisible();
    expect(await link.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await link.click();
    await expect(page.getByRole("link", { name: "Open chat" })).toHaveAttribute(
      "href",
      `#chats/${id}?run=first`,
    );
    await expect(page.getByText(/^completed$/iu)).toHaveCount(1);
    await expect(page.locator("#main-content time")).toHaveText("Jan 12, 2030, 12:00 PM EST");
    await expect(page.getByRole("heading", { name: "Run history" })).toHaveCount(0);
    const heading = page.getByRole("heading", { name: item.instructions });
    await expect(heading).toBeVisible();
    expect(await heading.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  });
}
