import { test, expect, publicChatID } from "./fixtures.ts";

const base = process.env.FLORA_PREVIEW_URL ?? "http://127.0.0.1:5199";

for (const width of [390, 1440]) {
  for (const theme of ["dark", "light"]) {
    test(`preview menu keeps navigation clear at ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 720 });
      await page.goto(`${base}/#chats/${await publicChatID(page, "completed")}`);
      await page.evaluate((value) => {
        document.documentElement.classList.toggle("dark", value === "dark");
      }, theme);
      const bar = page.getByRole("navigation", { name: "Preview controls", exact: true });
      const trigger = bar.getByRole("button", { name: "Preview", exact: true });
      const menu = page.getByRole("menu", { name: "Preview", exact: true });
      await expect(bar).toBeVisible();
      await expect(menu).toHaveCount(0);
      const screenshotDir = process.env.FLORA_SCREENSHOT_DIR;
      if (screenshotDir !== undefined) {
        await page.screenshot({ path: `${screenshotDir}/preview-${width}-${theme}.png` });
      }
      const barBox = await bar.boundingBox();
      const mainBox = await page.locator("#main-content").boundingBox();
      const toggleBox = await page.locator(".sidebar-floating-toggle").boundingBox();
      if (!barBox || !mainBox || !toggleBox) throw new Error("Missing preview layout");
      expect(barBox.height).toBeLessThanOrEqual(40);
      expect(mainBox.y).toBeGreaterThanOrEqual(barBox.y + barBox.height);
      expect(toggleBox.y).toBeGreaterThanOrEqual(barBox.y + barBox.height);
      expect(mainBox.y + mainBox.height).toBeLessThanOrEqual(720);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(720);
      await trigger.focus();
      await page.keyboard.press("Enter");
      await expect(menu.getByRole("menuitem", { name: "Replay chat", exact: true })).toBeEnabled();
      await page.keyboard.press("Home");
      await expect(menu.getByRole("menuitem", { name: "Replay chat", exact: true })).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(menu.getByRole("menuitem", { name: "Play", exact: true })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await trigger.click();
      await expect(menu).toBeVisible();
      if (screenshotDir !== undefined) {
        await page.screenshot({ path: `${screenshotDir}/preview-menu-${width}-${theme}.png` });
      }
      const menuBox = await menu.boundingBox();
      if (!menuBox) throw new Error("Missing preview menu");
      expect(menuBox.x).toBeGreaterThanOrEqual(0);
      expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(width);
      await menu.getByRole("menuitem", { name: "Passing", exact: true }).click();
      await expect(menu).toHaveCount(0);
      await expect(trigger).toBeEnabled();
      await trigger.click();
      await expect(menu.getByRole("menuitem", { name: "Passing", exact: true })).toHaveAttribute(
        "data-checked",
        "true",
      );
      await menu.getByRole("menuitem", { name: "Saved scenario", exact: true }).click();
      await expect(menu).toHaveCount(0);
      await expect(trigger).toBeEnabled();
      await trigger.click();
      await bar.getByText("Demo", { exact: true }).click();
      await expect(menu).toHaveCount(0);
      await page.goto(`${base}/#chats/new`);
      await trigger.click();
      await expect(menu.getByRole("menuitem", { name: "Replay chat", exact: true })).toBeDisabled();
      await expect(menu.getByRole("menuitem", { name: "Play", exact: true })).toBeDisabled();
      await expect(menu.getByRole("menuitem", { name: "Passing", exact: true })).toBeDisabled();
      await page.keyboard.press("Escape");
      await bar.getByRole("button", { name: "Hide controls", exact: true }).click();
      await expect(bar).toHaveCount(0);
      await expect(page.locator("#main-content")).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(720);
    });
  }
}

test("preview action failures close the menu and use a toast", async ({ page }) => {
  await page.goto(`${base}/#chats/${await publicChatID(page, "completed")}`);
  await page.route("**/__preview/checks?**", async (route) => {
    await route.fulfill({ status: 500, json: { error: "Unavailable" } });
  });
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await page.getByRole("menuitem", { name: "Failing", exact: true }).click();
  await expect(page.getByRole("menu", { name: "Preview", exact: true })).toHaveCount(0);
  await expect(page.getByText("Could not update preview", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Preview", exact: true })).toBeEnabled();
});
