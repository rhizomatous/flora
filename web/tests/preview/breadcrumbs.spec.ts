import { expect, publicChatID, test } from "./fixtures.ts";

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
      await page.goto(`/#${from}`);
      const breadcrumb = page.getByRole("navigation", { name: "Page breadcrumb", exact: true });
      const inSummary = width === 390 && from === `chats/${chat}`;
      const separator = breadcrumb.locator('[data-slot="breadcrumb-separator"]');
      if (inSummary) {
        await breadcrumb.getByRole("button", { name: "Fix duplicate notes between pages" }).focus();
        await expect(separator).toHaveCount(0);
      } else {
        await expect(separator.first()).toHaveText("/");
      }
      const container = inSummary ? page.getByLabel("Chat summary", { exact: true }) : breadcrumb;
      const link = container.getByRole("link", { name: parent, exact: true });
      await expect(link).toBeVisible();
      await link.focus();
      await expect(link).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(`/#${to}`);
      const destination =
        from === "connections/github"
          ? page.getByRole("link", { name: "GitHub connection", exact: true })
          : page.locator("#main-content").getByRole("heading", { level: 1 });
      await expect(destination).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    await page.goto(`/#chats/${chat}`);
    await page.getByRole("button", { name: "Hide controls", exact: true }).click();
    const draft = page.getByLabel("Follow-up", { exact: true });
    await draft.fill("Keep this breadcrumb navigation draft");
    await page.getByRole("button", { name: "Chat views", exact: true }).click();
    await page.getByRole("menuitem", { name: "Diffs", exact: true }).click();
    const chatTab = page.getByRole("tab", {
      name: "Fix duplicate notes between pages",
      exact: true,
    });
    await expect(page.getByRole("tab", { name: "Diffs", exact: true })).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(chatTab).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(chatTab).toHaveAttribute("aria-selected", "true");
    await expect(chatTab).toBeInViewport({ ratio: 1 });
    const row = page.getByRole("tablist", { name: "Chat views", exact: true });
    const available = await row.evaluate((list) => list.getBoundingClientRect().width);
    const target = await chatTab.evaluate((tab) => tab.getBoundingClientRect().width);
    expect(target).toBeGreaterThanOrEqual(Math.min(104, available));
    await expect(draft).toHaveText("Keep this breadcrumb navigation draft");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

for (const width of [1440, 560]) {
  test(`chat title keeps its breadcrumb spacing and hover fill across views at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(`/#chats/${await publicChatID(page, "waiting")}`);
    await page.getByRole("button", { name: "Hide controls", exact: true }).click();
    const breadcrumb = page.getByRole("navigation", { name: "Page breadcrumb" });
    const title = breadcrumb.locator(".chat-title");
    const views = page.getByRole("button", { name: "Chat views", exact: true });
    const summary = page.getByLabel("Chat summary", { exact: true });
    await expect(title).toHaveText("Move project settings into the menu");
    await page.evaluate(() => document.fonts.ready);

    const spacing = () =>
      breadcrumb.evaluate((nav) => {
        const slash = nav
          .querySelector('[data-slot="breadcrumb-separator"]')
          ?.getBoundingClientRect();
        const button = nav.querySelector(".chat-title");
        const text = button?.firstElementChild?.getBoundingClientRect();
        if (!button || !text) throw new Error("Missing chat title");
        const box = button.getBoundingClientRect();
        return {
          gap: text.left - (slash?.right ?? nav.getBoundingClientRect().left),
          left: text.left - box.left,
          right: box.right - text.right,
          height: box.height,
        };
      });
    const alone = await spacing();
    expect(alone.left).toBeGreaterThan(1);
    expect(alone.right).toBe(alone.left);
    await title.hover();
    await expect(summary).toBeVisible();
    const hover = await title.evaluate((button) => getComputedStyle(button).backgroundColor);
    expect(hover).not.toBe("rgba(0, 0, 0, 0)");
    expect(await spacing()).toEqual(alone);

    for (const view of ["Diffs", "Files"]) {
      await views.click();
      await page.getByRole("menuitem", { name: view, exact: true }).click();
      const tab = breadcrumb.getByRole("tab", { name: view, exact: true });
      await expect(tab).toBeFocused();
      expect(await spacing()).toEqual(alone);
      await title.hover();
      await expect(summary).toBeVisible();
      await expect(title).toHaveCSS("background-color", hover);
      expect(await spacing()).toEqual(alone);
      await title.click();
      await expect(title).toHaveAttribute("aria-selected", "true");
      await expect(title).toHaveCSS("background-color", hover);
      expect(await spacing()).toEqual(alone);
      await tab.hover();
      await breadcrumb.getByRole("button", { name: `Close ${view}` }).click();
      await expect(tab).toHaveCount(0);
      expect(await spacing()).toEqual(alone);
    }
  });
}
