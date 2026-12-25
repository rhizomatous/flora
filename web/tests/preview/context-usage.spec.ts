import { publicChatID, test, expect } from "./fixtures.ts";

test("context displays the reported snapshot and handles an unknown limit", async ({ page }) => {
  const usage = {
    tokens: 79_600 as number | null,
    limit: 200_000 as number | null,
    provider: "anthropic",
    model: "claude-sonnet-4-6",
  };
  await page.route("**/api/chats/completed", async (route) => {
    const response = await route.fetch();
    const body: unknown = await response.json();
    if (typeof body !== "object" || body === null) throw new Error("Missing detail");
    await route.fulfill({ response, json: { ...body, contextUsage: usage } });
  });
  await page.goto(`/#chats/${await publicChatID(page, "completed")}`);
  const trigger = page.getByRole("button", { name: "Context usage", exact: true });
  await trigger.click();
  await expect(page.getByText("79.6K / 200K (40%)", { exact: true })).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Context window used" })).toHaveAttribute(
    "aria-valuenow",
    "40",
  );
  await expect(page.getByText("System prompt", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Compact at", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  usage.tokens = 2800;
  usage.limit = 16_001;
  usage.model = "small";
  await page.reload();
  await trigger.click();
  await expect(page.getByText("2.8K / 16K (17%)", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  usage.limit = null;
  await page.reload();
  await trigger.click();
  await expect(page.getByText("2.8K / Unknown", { exact: true })).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveCount(0);
  await page.keyboard.press("Escape");
  usage.tokens = null;
  await page.reload();
  await trigger.click();
  await expect(page.getByText("No usage yet", { exact: true })).toBeVisible();
  await expect(page.getByRole("progressbar")).toHaveCount(0);
});
