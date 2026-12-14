import { test, expect, publicChatID } from "./fixtures.ts";

for (const width of [1280, 360]) {
  test(`command palette keeps drafts and searches across categories at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 760 });
    await page.goto("/#chats/new");
    await page.getByRole("button", { name: "Hide controls" }).click();
    const editor = page.getByRole("combobox", { name: "Message", exact: true });
    const search = page.getByRole("searchbox", { name: "Search commands" });
    const results = page.getByRole("menu", { name: "Command palette" });
    await editor.fill("Review the workspace");
    await editor.press("ControlOrMeta+k");
    await expect(search).toBeFocused();
    await expect(
      results.getByRole("group", { name: "Recent chats" }).getByRole("menuitem"),
    ).toHaveCount(3);
    await expect(results.getByRole("menuitem", { name: "Next unread chat" })).toBeDisabled();
    const categories = page.getByRole("group", { name: "Category", exact: true });
    const status = categories.getByRole("status");
    await search.press("ArrowLeft");
    await expect(
      categories.getByRole("button", { name: "Settings", pressed: true }),
    ).toBeInViewport();
    await expect(status).toHaveText("Settings category selected");
    await expect(results.getByRole("menuitem", { name: "Security" })).toBeVisible();
    await search.press("ArrowRight");
    await expect(categories.getByRole("button", { name: "All", pressed: true })).toBeInViewport();
    await expect(search).toBeFocused();
    await search.press("Shift+ArrowRight");
    await search.dispatchEvent("keydown", { key: "ArrowRight", isComposing: true });
    await expect(status).toHaveText("All category selected");
    await search.fill("abc");
    await search.press("ArrowRight");
    await search.press("ArrowLeft");
    await search.press("Shift+ArrowLeft");
    await search.press("x");
    await expect(search).toHaveValue("axc");
    await search.press("Home");
    await search.press("ArrowLeft");
    await expect(status).toHaveText("All category selected");
    await search.press("Tab");
    await expect(search).toHaveValue("axc");
    await expect(
      page.getByRole("button", { name: "Chats", exact: true, pressed: true }),
    ).toBeVisible();
    await search.fill("no match anywhere");
    await expect(results.getByText("No matching results")).toBeVisible();
    await search.press("Enter");
    await expect(search).toBeFocused();
    await search.press("Escape");
    await expect(editor).toBeFocused();
    await expect(editor).toHaveText("Review the workspace");
    await page.keyboard.press("Control+k");
    await expect(search).toHaveValue("");
    await search.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "Settings", pressed: true })).toBeInViewport();
    await search.fill("security");
    await expect(results.getByRole("menuitem", { name: "Security" })).toBeVisible();
    await search.press("Enter");
    await expect(page).toHaveURL(/#settings\/security$/u);
    await expect(search).toHaveCount(0);
    if (width < 768) await page.getByRole("button", { name: "Menu", exact: true }).click();
    const trigger = page.getByRole("button", { name: "Command palette", exact: true });
    await trigger.click();
    await expect(search).toBeFocused();
    await search.press("Escape");
    await expect(trigger).toBeFocused();
    await trigger.click();
    await page.getByRole("button", { name: "Chats", exact: true }).click();
    await expect(search).toBeFocused();
    await search.fill("fieldnotes duplicate");
    const id = await publicChatID(page, "pagination");
    await expect(results.getByRole("menuitem")).toHaveCount(1);
    await expect(results).toContainText(id);
    await search.press("Enter");
    await expect(page).toHaveURL(`/#chats/${id}`);
    await expect(search).toHaveCount(0);
    const heading = page.getByRole("heading", {
      name: "Fix duplicate notes between pages",
      exact: true,
    });
    if (width < 768) {
      // The sheet can move focus from the heading to its title button as it unmounts.
      await expect(page.locator('[data-sidebar="sidebar"][data-mobile]')).toHaveCount(0);
      await expect
        .poll(() => heading.evaluate((node) => node.contains(document.activeElement)))
        .toBe(true);
    } else {
      await expect(heading).toBeFocused();
    }
  });
}

test("switches views, returns to the composer, and opens pull requests and automations", async ({
  page,
}) => {
  const id = await publicChatID(page, "pagination");
  await page.goto(`/#chats/${id}`);
  await page.getByRole("button", { name: "Hide controls" }).click();
  const editor = page.getByRole("combobox", { name: "Follow-up", exact: true });
  await editor.fill("Keep my draft");
  const search = page.getByRole("searchbox", { name: "Search commands" });
  async function choose(query: string) {
    await page.keyboard.press("Meta+k");
    await search.fill(query);
    await page.getByRole("menuitem").first().waitFor();
    await search.press("Enter");
    await expect(search).toHaveCount(0);
  }
  await choose("diffs");
  await expect(page.getByRole("tab", { name: "Diffs", selected: true })).toBeFocused();
  await choose("focus composer");
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText("Keep my draft");
  await choose("browse files");
  const files = page.getByRole("tab", { name: "Files", selected: true });
  await expect(files).toBeFocused();
  await page.keyboard.press("ControlOrMeta+p");
  const fileSearch = page.getByRole("textbox", { name: "Search workspace files" });
  await expect(fileSearch).toBeFocused();
  await fileSearch.press("Escape");
  await expect(files).toBeFocused();
  await page.setViewportSize({ width: 375, height: 744 });
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Command palette", exact: true }).click();
  await search.fill("Focus composer");
  await search.press("Enter");
  await expect(page.getByRole("dialog", { name: "Sidebar" })).toHaveCount(0);
  await expect(editor).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole("button", { name: "Command palette", exact: true })).toBeVisible();
  await choose("fieldnotes #19");
  await expect(page.locator('[role="tab"][data-pull-url$="/19"]')).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await choose("keyboard accessibility");
  await expect(page).toHaveURL(/#automations\/accessibility$/u);
  await choose("new chat");
  await expect(page.getByRole("combobox", { name: "Message", exact: true })).toBeFocused();
});

test("palette scrolls, keeps disabled choices inactive, and opens a link in another tab", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 960, height: 500 });
  await page.goto("/#chats/new");
  await page.getByRole("button", { name: "Hide controls" }).click();
  await page.evaluate(() => {
    document.documentElement.classList.remove("dark");
  });
  const trigger = page.getByRole("button", { name: "Command palette", exact: true });
  await trigger.click();
  const search = page.getByRole("searchbox", { name: "Search commands" });
  const results = page.getByRole("menu", { name: "Command palette" });
  await results.getByRole("menuitem", { name: "Next chat that needs you" }).hover();
  await search.press("ArrowDown");
  await expect(results.getByRole("menuitem", { name: "Next unread chat" })).toHaveAttribute(
    "data-highlighted",
    "",
  );
  await search.press("Enter");
  await expect(search).toBeFocused();
  await search.press("ArrowDown");
  await expect(results.getByRole("menuitem", { name: "Toggle sidebar" })).toHaveAttribute(
    "data-highlighted",
    "",
  );
  await search.press("End");
  await expect(results.getByRole("menuitem").last()).toBeInViewport();
  await search.fill("automations");
  await expect(results.getByRole("menuitem", { name: "Automations", exact: true })).toHaveAttribute(
    "data-highlighted",
    "",
  );
  const opened = context.waitForEvent("page", { timeout: 5000 });
  await search.press("ControlOrMeta+Enter");
  const tab = await opened;
  await expect(tab).toHaveURL(/#automations$/u);
  await tab.close();
  await expect(page).toHaveURL(/#chats\/new$/u);
  await trigger.click();
  await expect(search).toBeFocused();
  await page.mouse.click(10, 10);
  await expect(search).toHaveCount(0);
});
