import { usageReportSchema } from "../../src/usage-schemas.ts";
import { test, expect, publicChatID } from "./fixtures.ts";

test("usage ranges, breakdowns, metrics and chat links", async ({ page }) => {
  await page.goto("/#usage");
  await expect(page.getByRole("heading", { name: "Usage", exact: true })).toBeVisible();
  const rows = page.locator("tbody tr");
  await expect(rows).toHaveCount(4);
  await expect(page.getByRole("navigation", { name: "Chat pages" })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Group usage by" }).click();
  await page.getByRole("option", { name: "By model", exact: true }).click();
  await expect(page.getByText("anthropic/claude-sonnet-4-5", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Tokens", exact: true }).click();
  await expect(page.getByRole("button", { name: "Tokens", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("combobox", { name: "Sort chats" }).click();
  await page.getByRole("option", { name: "Most tokens", exact: true }).click();
  await page.getByRole("button", { name: "24h", exact: true }).click();
  await expect(page.getByText("UTC, Hourly", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Custom", exact: true }).click();
  await page.getByLabel("From", { exact: true }).fill("");
  await expect(page.getByRole("alert")).toContainText("Choose a date range");
  await page.getByRole("button", { name: "7d", exact: true }).click();
  await expect(rows).toHaveCount(4);
  await page.getByRole("button", { name: "Custom", exact: true }).click();
  await page.getByLabel("From", { exact: true }).fill("2000-01-01");
  await page.getByLabel("Through", { exact: true }).fill("2000-01-02");
  await expect(page.getByText("No usage in this period.")).toBeVisible();
  await page.getByRole("button", { name: "7d", exact: true }).click();
  await expect(rows).toHaveCount(4);
  await page.getByRole("link", { name: "Review the workspace changes", exact: true }).click();
  await expect(page).toHaveURL(`/#chats/${await publicChatID(page, "completed")}`);
});

test("usage pages the sorted chats independently of the report", async ({ page }) => {
  let count = 202;
  await page.route("**/api/usage?*", async (route) => {
    const response = await route.fetch();
    const report = usageReportSchema.parse(await response.json());
    const [chat] = report.chats;
    if (chat === undefined) throw new Error("Missing usage chat");
    const chats = Array.from({ length: count }, (_, index) => ({
      ...chat,
      id: String(index),
      publicChatID: `CHAT-${index + 1}`,
      label: `Chat ${index + 1}`,
      costUSD: index + 1,
      tokens: count - index,
    }));
    await route.fulfill({ response, json: { ...report, chats } });
  });
  await page.goto("/#usage");
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const rows = page.locator("tbody tr");
  const pages = page.getByRole("navigation", { name: "Chat pages" });
  const next = pages.getByRole("button", { name: "Go to next page" });
  const previous = pages.getByRole("button", { name: "Go to previous page" });
  const chart = page.getByRole("region", { name: "Usage over time" });
  await expect(rows).toHaveCount(25);
  await expect(rows.first().getByRole("link")).toHaveText("Chat 202");
  await expect(pages.locator("a")).toHaveCount(0);
  await expect(previous).toBeDisabled();
  const summary = await chart.ariaSnapshot();
  await rows.last().getByRole("link").focus();
  await page.keyboard.press("Tab");
  await expect(pages.getByRole("button", { name: "Page 1" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(rows.first().getByRole("link")).toHaveText("Chat 177");
  await expect(page.getByRole("heading", { name: "Chats", exact: true })).toBeFocused();
  await expect(pages.getByRole("button", { name: "Page 2" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page).toHaveURL("/#usage");

  await page.setViewportSize({ width: 320, height: 640 });
  await pages.scrollIntoViewIfNeeded();
  await expect(pages.getByRole("list")).toBeInViewport({ ratio: 1 });
  await pages.getByRole("button", { name: "Page 9" }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.last().getByRole("link")).toHaveAttribute("href", "#chats/CHAT-1");
  await expect(next).toBeDisabled();
  expect(await chart.ariaSnapshot()).toBe(summary);
  await previous.click();
  await expect(rows).toHaveCount(25);
  await expect(rows.first().getByRole("link")).toHaveText("Chat 27");
  await expect(rows.nth(9)).toBeInViewport();

  await page.getByRole("combobox", { name: "Sort chats" }).click();
  await page.getByRole("option", { name: "Most tokens" }).click();
  await expect(rows.first().getByRole("link")).toHaveText("Chat 1");
  await next.click();
  await expect(rows.first().getByRole("link")).toHaveText("Chat 26");
  await page.getByRole("button", { name: "30d", exact: true }).click();
  await expect(previous).toBeDisabled();
  await next.click();
  count = 25;
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(rows.first().getByRole("link")).toHaveText("Chat 25");
  await expect(rows).toHaveCount(25);
  await expect(pages).toHaveCount(0);
});

test("usage failure can be retried", async ({ page }) => {
  let failed = true;
  await page.route("**/api/usage?*", async (route) => {
    if (failed) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Could not load usage. Try again." }),
      });
      return;
    }
    await route.continue();
  });
  await page.goto("/#usage");
  await expect(page.getByRole("alert")).toContainText("Could not load usage");
  failed = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(4);
});
