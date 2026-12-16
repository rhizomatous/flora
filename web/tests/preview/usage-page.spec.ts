import type { Page } from "@playwright/test";

import { test, expect, publicChatID } from "./fixtures.ts";

test("usage ranges, breakdowns, metrics and chat links", async ({ page }) => {
  await page.goto("/#usage");
  await expect(page.getByRole("heading", { name: "Usage", exact: true })).toBeVisible();
  const rows = page.locator("tbody tr");
  await expect(rows).toHaveCount(4);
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
  await page.getByRole("button", { name: "30d", exact: true }).click();
  await expect(page.getByText("UTC, Daily", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "7d", exact: true }).click();
  await expect(rows).toHaveCount(4);
  await page.getByRole("link", { name: "Review the workspace changes", exact: true }).click();
  await expect(page).toHaveURL(`/#chats/${await publicChatID(page, "completed")}`);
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

function nextReport(page: Page) {
  return page.waitForRequest("**/api/usage?*").then((request) => {
    const params = new URL(request.url()).searchParams;
    return { from: params.get("from"), to: params.get("to") };
  });
}

async function openCustomRange(page: Page) {
  await page.goto("/#usage");
  await expect(page.getByText("UTC, Daily", { exact: true })).toBeVisible();
  const report = nextReport(page);
  await page.getByRole("button", { name: "Custom", exact: true }).click();
  const { from, to } = await report;
  await expect(page.getByText("UTC, Daily", { exact: true })).toBeVisible();
  const trigger = page.getByRole("button", { name: /Custom date range/ });
  await trigger.press("Enter");
  const picker = page.getByRole("dialog", { name: "Custom date range" });
  const day = (date: Date) =>
    picker.locator(`td[data-day="${date.toISOString().slice(0, 10)}"]`).getByRole("button");
  if (from === null || to === null) throw new Error("Missing report dates");
  const start = new Date(from);
  await expect(day(start)).toBeFocused();
  return { picker, trigger, day, start, end: new Date(Date.parse(to) - 1) };
}

test.describe("custom usage west of UTC", () => {
  test.use({ timezoneId: "America/New_York" });

  test("a partial range can be cancelled and a completed range includes both months", async ({
    page,
  }) => {
    const { picker, trigger, day, start, end } = await openCustomRange(page);
    await expect(day(end)).toHaveAttribute("data-range-end", "true");
    await expect(picker.getByRole("grid")).toHaveCount(2);
    const requests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/usage?")) requests.push(request.url());
    });
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(picker.locator("[data-selected-single=true]")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(day(start)).toHaveAttribute("data-range-start", "true");
    const nextMonth = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1);
    const last = new Date(nextMonth - 86_400_000);
    await day(last).click();
    await expect(day(last)).toHaveAttribute("data-selected-single", "true");
    expect(requests).toHaveLength(0);
    const report = nextReport(page);
    await day(new Date(nextMonth)).click();
    await expect(trigger).toBeFocused();
    expect(await report).toEqual({
      from: last.toISOString(),
      to: new Date(nextMonth + 86_400_000).toISOString(),
    });
    await trigger.click();
    await expect(day(last)).toHaveAttribute("data-range-start", "true");
    await expect(day(new Date(nextMonth))).toHaveAttribute("data-range-end", "true");
  });
});

test.describe("custom usage east of UTC", () => {
  test.use({ timezoneId: "Asia/Tokyo", viewport: { width: 390, height: 640 } });

  test("the narrow picker supports one day by keyboard and Refresh keeps the range", async ({
    page,
  }) => {
    const { picker, trigger, start, day } = await openCustomRange(page);
    await expect(picker.getByRole("grid")).toHaveCount(1);
    await expect(picker).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("PageUp");
    await page.keyboard.press("PageUp");
    const previous = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - 2, 1));
    await day(previous).focus();
    await page.keyboard.press("Enter");
    const report = nextReport(page);
    await page.keyboard.press("Enter");
    await expect(trigger).toBeFocused();
    const expected = {
      from: previous.toISOString(),
      to: new Date(previous.getTime() + 86_400_000).toISOString(),
    };
    expect(await report).toEqual(expected);
    await expect(page.getByText("No usage in this period.")).toBeVisible();
    const refresh = nextReport(page);
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    expect(await refresh).toEqual(expected);
  });

  test("the calendar allows 366 inclusive days and disables the next day", async ({ page }) => {
    const { day, start } = await openCustomRange(page);
    const from = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 15));
    await day(from).click();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Shift+PageDown");
    const last = new Date(from.getTime() + 365 * 86_400_000);
    const to = new Date(from.getTime() + 366 * 86_400_000);
    await expect(day(to)).toBeDisabled();
    const report = nextReport(page);
    await day(last).click();
    expect(await report).toEqual({ from: from.toISOString(), to: to.toISOString() });
  });
});
