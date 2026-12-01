import { expect, publicChatID, test } from "./fixtures.ts";

const base = process.env.FLORA_PREVIEW_URL ?? "http://127.0.0.1:5199";

for (const width of [1440, 390]) {
  test(`breadcrumb links navigate to parents with the keyboard at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route("**/api/mcps", async (route) => {
      await route.fulfill({ json: [] });
    });
    const chat = await publicChatID(page, "pagination");
    for (const [from, parent, to] of [
      ["connections/github", "Connections", "connections"],
      ["connections", "Settings", "settings"],
      ["models", "Settings", "settings"],
      ["mcps/new", "MCP servers", "mcps"],
      ["automations/new", "Automations", "automations"],
      ["automations/accessibility", "Automations", "automations"],
      ["projects/preview", "Projects", "projects"],
      ["projects/new", "Projects", "projects"],
      ["chats?view=archived", "Chats", "chats"],
      [`chats/${chat}`, "Fieldnotes API", "projects/fieldnotes"],
    ] as const) {
      await page.goto(`${base}/#${from}`);
      const breadcrumb = page.getByRole("navigation", { name: "Page breadcrumb", exact: true });
      const link = breadcrumb.getByRole("link", { name: parent, exact: true });
      await expect(link).toBeVisible();
      await expect(breadcrumb.locator('[data-slot="breadcrumb-separator"]').first()).toHaveText(
        "/",
      );
      await link.focus();
      await expect(link).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(`${base}/#${to}`);
      const destination =
        from === "connections/github"
          ? page.getByRole("link", { name: "GitHub connection", exact: true })
          : page.locator("#main-content").getByRole("heading", { level: 1 });
      await expect(destination).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    await page.goto(`${base}/#chats/${chat}`);
    await page.getByRole("button", { name: "Hide controls", exact: true }).click();
    const draft = page.getByLabel("Follow-up", { exact: true });
    await draft.fill("Keep this breadcrumb navigation draft");
    await page.getByRole("button", { name: "Chat views", exact: true }).click();
    await page.getByRole("menuitem", { name: "Diffs", exact: true }).click();
    const chatTab = page.getByRole("tab", {
      name: "Fix duplicate notes between pages",
      exact: true,
    });
    const bounds = await chatTab.boundingBox();
    if (!bounds) throw new Error("Missing chat tab");
    expect(bounds.width).toBeGreaterThan(100);
    await chatTab.click();
    await expect(draft).toHaveValue("Keep this breadcrumb navigation draft");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}
