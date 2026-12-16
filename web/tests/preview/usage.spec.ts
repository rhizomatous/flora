import { publicChatID, test, expect } from "./fixtures.ts";

test("chat cost distinguishes no usage, reported zero, and refresh failures", async ({ page }) => {
  const usage = {
    costUSD: 0.035 as number | null,
    steps: 3,
    input: 123,
    output: 45,
    reasoning: 6,
    cacheRead: 78,
    cacheWrite: 9,
    collection: "complete",
    checkedAt: "2026-01-01T00:00:00Z",
  };
  await page.route("**/api/chats/completed", async (route) => {
    const response = await route.fetch();
    const body: unknown = await response.json();
    if (typeof body !== "object" || body === null) throw new Error("Missing chat detail");
    await route.fulfill({ response, json: { ...body, usage } });
  });
  await page.goto(`/#chats/${await publicChatID(page, "completed")}`);
  const cost = page.getByRole("button", { name: "Estimated chat cost", exact: true });
  await expect(cost).toHaveText("$0.04");
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  await cost.click();
  await expect(page.getByText("Input tokens", { exact: true })).toBeVisible();
  await expect(page.locator("dl").filter({ hasText: "Input tokens" })).toContainText("123");
  await expect(page.getByText("Calls without pricing", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(cost).toBeHidden();
  const more = page.getByRole("button", { name: "More chat actions" });
  await more.click();
  await page.getByRole("menuitem", { name: "Usage", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Model usage" });
  await expect(dialog).toContainText("$0.04");
  await expect(dialog).toContainText("123");
  await expect(page.getByRole("menu")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(more).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 844 });

  usage.collection = "history_unavailable";
  await page.reload();
  await expect(cost).toHaveText("$0.04");
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  await cost.click();
  await expect(
    page.getByText("Showing saved usage. Couldn’t refresh.", { exact: false }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  usage.costUSD = null;
  usage.steps = 0;
  usage.collection = "pending";
  await page.reload();
  await expect(cost).toHaveText("Usage");
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  await cost.click();
  await expect(page.getByText("No usage yet.")).toBeVisible();
  await page.keyboard.press("Escape");

  usage.collection = "complete";
  usage.costUSD = 0;
  await page.reload();
  await expect(cost).toHaveText("$0.00");
  usage.costUSD = 0.001;
  await page.reload();
  await expect(cost).toHaveText("<$0.01");
});

test.describe("mobile model usage", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 568 }, reducedMotion: "reduce" });

  test("swipe and Close return focus to chat actions with reduced motion", async ({
    page,
    context,
  }) => {
    await page.goto(`/#chats/${await publicChatID(page, "completed")}`);
    await page.getByRole("button", { name: "Hide controls", exact: true }).tap();
    const more = page.getByRole("button", { name: "More chat actions" });
    const usage = page.getByRole("menuitem", { name: "Usage", exact: true });
    const drawer = page.getByRole("dialog", { name: "Model usage" });
    const handle = drawer.locator('[data-slot="drawer-swipe-handle"]');
    await more.tap();
    await usage.tap();
    await expect(drawer).toHaveCSS("transition-duration", "0s");
    await expect(page.locator('[data-slot="drawer-overlay"]')).toHaveCSS(
      "transition-duration",
      "0s",
    );
    await expect(drawer.locator('[data-slot="drawer-content"]')).toHaveCSS(
      "transition-duration",
      "0s",
    );
    await expect(handle).toHaveCSS("transition-duration", "0s");

    const start = await handle.evaluate((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    });
    const client = await context.newCDPSession(page);
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
    for (const offset of [10, 30, 50, 70, 90]) {
      await client.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: start.x, y: start.y + offset }],
      });
    }
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(drawer).toBeHidden();
    await expect(more).toBeFocused();

    await more.tap();
    await usage.tap();
    await page.setViewportSize({ width: 844, height: 390 });
    await drawer.getByRole("button", { name: "Close" }).tap();
    await expect(drawer).toBeHidden();
    await expect(more).toBeFocused();
  });
});
