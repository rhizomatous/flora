import { detailSchema } from "../../src/chat-schemas.ts";
import { test, expect, publicChatID } from "./fixtures.ts";

test.use({ locale: "en-US", timezoneId: "America/New_York" });

test("only automated prompts link to the automation, including repeated runs", async ({ page }) => {
  const id = await publicChatID(page, "focus");
  await page.route("**/api/chats/focus", async (route) => {
    const response = await route.fetch();
    const detail = detailSchema.parse(await response.json());
    const [first] = detail.automationRuns;
    const last = detail.messages.findLast((message) => message.Role === "user");
    if (!first || !last) throw new Error("Missing preview messages");
    first.scheduledAt = "2026-12-13T04:53:31Z";
    detail.automationRuns.push({
      ...first,
      id: "second-run",
      messageID: last.ID,
      scheduledAt: "2026-12-13T14:00:00Z",
    });
    await route.fulfill({ response, json: detail });
  });
  await page.goto(`/#chats/${id}`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const sent = page.locator('[data-slot="message"][data-align="end"]');
  const links = sent.getByRole("link", { name: "Open automation: Review keyboard accessibility" });
  await expect(links).toHaveCount(2);
  await expect(sent.first().locator("time")).toHaveText("Dec 12, 11:53 PM");
  await expect(sent.nth(1)).toContainText("You");
  await expect(sent.nth(1).locator("time")).toHaveCount(0);
  await expect(sent.last().locator("time")).toHaveText("Dec 13, 9:00 AM");
  await page.setViewportSize({ width: 320, height: 720 });
  await links.last().focus();
  await expect(links.last()).toBeInViewport({ ratio: 1 });
  await expect(sent.last().locator("time")).toBeInViewport({ ratio: 1 });
  await expect(sent.last().getByRole("button", { name: "Copy message" })).toBeInViewport({
    ratio: 1,
  });
  await links.last().press("Enter");
  await expect(page).toHaveURL(/#automations\/accessibility$/u);

  await page.goto(`/#chats/${await publicChatID(page, "completed")}`);
  await expect(sent.first()).toContainText("You");
  await expect(sent.locator("time")).toHaveCount(0);
  await expect(links).toHaveCount(0);
});
