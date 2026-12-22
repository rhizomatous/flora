import { detailSchema } from "../../src/chat-schemas.ts";
import { test, expect, publicChatID } from "./fixtures.ts";

test.use({ locale: "en-US", timezoneId: "Europe/London" });
for (const width of [1440, 320]) {
  test(`manage an agent follow-up at ${width}px`, async ({ page }) => {
    const id = await publicChatID(page, "focus");
    await page.setViewportSize({ width, height: 800 });
    const item = {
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
    await page.route("**/api/chats/focus", async (route) => {
      const response = await route.fetch();
      const detail = detailSchema.parse(await response.json());
      const sourceMessageID = detail.messages.findLast((m) => m.Role === "user")?.ID;
      await route.fulfill({
        response,
        json: { ...detail, followUps: [{ ...item, sourceMessageID }] },
      });
    });
    await page.route("**/api/automations/one-shot/follow-up", async (route) => {
      const cancel = item.revision === 2;
      expect(route.request().method()).toBe("PUT");
      expect(route.request().postDataJSON()).toEqual({
        revision: item.revision,
        cancel,
        timeZone: item.timeZone,
        ...(cancel ? {} : { at: "2030-01-12T14:30" }),
      });
      item.revision++;
      item.enabled = !cancel;
      item.nextRun = "2030-01-12T19:30:00Z";
      await route.fulfill({ json: item });
    });
    await page.goto(`/#chats/${id}`);
    await page.getByRole("button", { name: "Hide controls", exact: true }).click();
    const card = page.locator('[data-slot="card"]').filter({ hasText: item.instructions });
    await expect(card).toContainText("12:00:00 PM GMT-5 · America/New_York");
    await card.getByRole("button", { name: "Reschedule" }).press("Enter");
    const field = card.getByLabel("Follow-up time in America/New_York");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("2030-01-12T12:00");
    await field.fill("2030-01-12T14:30");
    expect(await card.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await card.getByRole("button", { name: "Save" }).click();
    await expect(card).toContainText("2:30:00 PM");
    await card.getByRole("button", { name: "Cancel follow-up" }).click();
    await expect(card).toContainText("Canceled");
    await expect(card.getByRole("button")).toHaveCount(0);
  });
}
