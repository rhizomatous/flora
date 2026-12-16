import { publicChatID, expect, test } from "./fixtures.ts";

test("mobile chat keeps the side panel button at the edge and leaves room for the title", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#chats/${await publicChatID(page, "pagination")}`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const size = 44;
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const panel = button("Open side panel");
    for (const [name, x] of [
      ["Menu", 0],
      ["Chat views", width - 3 * size],
      ["More chat actions", width - 2 * size],
      ["Open side panel", width - size],
    ] as const) {
      await expect
        .poll(() => button(name).boundingBox())
        .toEqual({ x, y: 0, width: size, height: size });
    }
    const title = button("Fix duplicate notes between pages");
    expect(await title.boundingBox()).toMatchObject({ x: size, width: width - 4 * size });
    await panel.click();
    const close = button("Close side panel");
    await expect
      .poll(() => close.boundingBox())
      .toEqual({ x: width - size, y: 0, width: size, height: size });
    await close.click();
    await expect(title).toBeVisible();
  }
  await button("Chat views").click();
  await page.getByRole("menuitem", { name: "Diffs", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Diffs", exact: true })).toBeFocused();
  await expect(page.getByRole("tab", { name: "Fix duplicate notes between pages" })).toBeInViewport(
    { ratio: 1 },
  );
});

test("side panel keeps chat drafts, resizes, and hosts independent diff tabs", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/#chats/${await publicChatID(page, "pagination")}`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const draft = page.getByLabel("Follow-up", { exact: true });
  await draft.fill("Keep this split-view draft");
  const toggle = page.getByRole("button", { name: "Open side panel", exact: true });
  const toggleBounds = await toggle.boundingBox();
  const toggleIcon = await toggle.locator("svg").evaluate((svg) => svg.outerHTML);
  await page.getByRole("button", { name: "Open side panel", exact: true }).click();
  await expect(page.getByRole("button", { name: "Close side panel", exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Open side panel", exact: true })).toHaveCount(0);
  const closeToggle = page.getByRole("button", { name: "Close side panel", exact: true });
  expect(await closeToggle.boundingBox()).toEqual(toggleBounds);
  expect(await closeToggle.locator("svg").evaluate((svg) => svg.outerHTML)).toBe(toggleIcon);
  await expect(page.getByRole("button", { name: "Expand side panel", exact: true })).toHaveCount(0);
  const side = page.getByRole("complementary", { name: "Side panel" });
  await expect(side.getByRole("tab", { name: "Overview", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(side.getByRole("list", { name: "Linked pull requests" })).toBeVisible();
  const section = side.locator("summary").first();
  await section.click();
  await expect(side.getByRole("list", { name: "Linked pull requests" })).toBeHidden();
  await section.click();
  await expect(side.getByRole("list", { name: "Linked pull requests" })).toBeVisible();
  await expect(draft).toBeVisible();
  const handle = page.getByRole("separator", { name: "Resize side panel" });
  const before = await side.boundingBox();
  const bounds = await handle.boundingBox();
  expect(bounds).not.toBeNull();
  if (bounds) {
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 100);
    await page.mouse.down();
    await page.mouse.move(bounds.x - 100, bounds.y + 100, { steps: 8 });
    await page.mouse.up();
  }
  await expect
    .poll(async () => {
      const box = await side.boundingBox();
      return box?.width ?? 0;
    })
    .toBeGreaterThan((before?.width ?? 0) + 50);
  await handle.focus();
  await page.keyboard.press("ArrowLeft");
  await side.getByRole("button", { name: "Side panel views" }).click();
  await page.getByRole("menuitem", { name: "Diffs", exact: true }).click();
  await expect(side.getByRole("region", { name: "Chat changes" })).toBeVisible();
  await expect(draft).toHaveText("Keep this split-view draft");
  await page.getByRole("button", { name: "Chat views", exact: true }).click();
  await page.getByRole("menuitem", { name: "Diffs", exact: true }).click();
  await expect(page.getByRole("region", { name: "Chat changes", exact: true })).toHaveCount(2);
  await side.getByRole("tab", { name: "Overview", exact: true }).click();
  await expect(
    page.locator(".chat-main-pane").getByRole("region", { name: "Chat changes" }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Fix duplicate notes between pages", exact: true }).click();
  await side.getByRole("tab", { name: "Diffs", exact: true }).click();
  await side.getByRole("tab", { name: "Diffs", exact: true }).hover();
  await side.getByRole("button", { name: "Close side panel Diffs" }).click();
  await expect(side.getByRole("tab", { name: "Overview" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(side).toBeVisible();
  await expect(draft).toBeHidden();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await side.getByRole("button", { name: "Close side panel", exact: true }).click();
  await expect(draft).toBeVisible();
  await expect(draft).toHaveText("Keep this split-view draft");
});

test("panel preferences survive closing, chat navigation, and reload", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(`/#chats/${await publicChatID(page, "pagination")}`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const rail = page.getByRole("navigation", { name: "Chat turns" });
  await expect(rail).toBeVisible();
  await page.getByRole("button", { name: "Open side panel" }).click();
  await expect(rail).toBeHidden();
  const side = page.getByRole("complementary", { name: "Side panel" });
  await side.locator("summary").first().click();
  const handle = page.getByRole("separator", { name: "Resize side panel" });
  await handle.focus();
  await page.keyboard.press("ArrowLeft");
  const resized = await side.boundingBox();
  await side.getByRole("button", { name: "Side panel views" }).click();
  await page.getByRole("menuitem", { name: "Diffs", exact: true }).click();
  await side.getByRole("button", { name: "Close side panel", exact: true }).click();
  await expect(rail).toBeVisible();
  await page.getByRole("button", { name: "Open side panel" }).click();
  await expect(side.getByRole("tab", { name: "Diffs", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect
    .poll(async () => {
      const box = await side.boundingBox();
      return box?.width;
    })
    .toBe(resized?.width);
  await page.getByRole("link", { name: /Keep the cart after signing in/ }).click();
  await expect(side).toBeHidden();
  await page.getByRole("link", { name: /Fix duplicate notes between pages/ }).click();
  await expect(side.getByRole("tab", { name: "Diffs", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.reload();
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  await expect(side.getByRole("tab", { name: "Diffs", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await side.getByRole("tab", { name: "Overview", exact: true }).click();
  await expect(side.getByRole("list", { name: "Linked pull requests" })).toBeHidden();
  await expect(side.locator("details:visible")).not.toHaveAttribute("open");
});
