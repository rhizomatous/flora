import { expect, publicChatID, test } from "./fixtures.ts";

test("the shortcut reference searches actions, key sequences and platform modifiers", async ({
  page,
}) => {
  await page.goto(`/#chats/${await publicChatID(page, "pagination")}`);
  await page.getByRole("button", { name: "Hide controls" }).click();
  const trigger = page.getByRole("button", { name: "Command palette", exact: true });
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  const search = dialog.getByRole("searchbox", { name: "Search shortcuts" });
  await trigger.dispatchEvent("keydown", { key: "?", shiftKey: true, isComposing: true });
  await expect(dialog).toHaveCount(0);
  await trigger.press("Shift+Slash");
  await expect(search).toBeFocused();
  await expect(dialog.getByRole("heading", { level: 3 })).toHaveText([
    "Chat navigation",
    "Workspace",
    "Conversation",
    "Files",
  ]);
  await expect(dialog.getByRole("term")).toHaveCount(12);
  await expect(dialog.getByText("Next unread chat").locator("..")).toContainText("→");
  for (const query of ["reply", "composer", "R"]) {
    await search.fill(query);
    await expect(dialog.getByRole("term")).toHaveText(["Focus composer"]);
  }
  await search.fill("g u");
  await expect(dialog.getByRole("term")).toHaveText(["Next unread chat"]);
  await search.fill("Ctrl+Shift+O");
  await expect(dialog.getByRole("term")).toHaveText(["New chat"]);
  await search.fill("⌘ K");
  await expect(dialog.getByRole("term")).toHaveText(["Command palette"]);
  await search.fill("?");
  await expect(dialog.getByRole("term")).toHaveText(["Keyboard shortcuts"]);
  await search.fill("no shortcut matches this");
  await expect(dialog.getByText("No matching shortcuts")).toBeVisible();
  await search.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.press("?");
  await expect(search).toHaveValue("");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(trigger).toBeFocused();
});

for (const width of [1280, 360]) {
  test(`shortcut help keeps the draft, menu focus and scrollable results at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 600 });
    await page.goto(`/#chats/${await publicChatID(page, "pagination")}`);
    await page.getByRole("button", { name: "Hide controls" }).click();
    if (width < 768) {
      await page.evaluate(() => {
        document.documentElement.classList.remove("dark");
      });
    }
    const editor = page.getByRole("combobox", { name: "Follow-up", exact: true });
    const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
    const search = dialog.getByRole("searchbox");
    await editor.pressSequentially("Ready?");
    await expect(editor).toHaveText("Ready?");
    await expect(dialog).toHaveCount(0);
    await editor.press("ControlOrMeta+k");
    const palette = page.getByRole("searchbox", { name: "Search commands" });
    await palette.fill("keyboard shortcuts");
    await expect(page.getByRole("menuitem", { name: "Keyboard shortcuts" })).toHaveAttribute(
      "aria-keyshortcuts",
      "?",
    );
    await palette.press("Enter");
    await expect(search).toBeFocused();
    await expect(palette).toHaveCount(0);
    const last = dialog.getByText("Search workspace files");
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await expect(search).toBeInViewport();
    await expect(dialog.getByRole("switch")).toBeInViewport();
    expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await search.press("Escape");
    await expect(editor).toBeFocused();
    await expect(editor).toHaveText("Ready?");
    if (width < 768) await page.getByRole("button", { name: "Menu", exact: true }).click();
    const menu = page.getByRole("button", { name: "Workspace menu" });
    await menu.click();
    await page.getByRole("menuitem", { name: "Keyboard shortcuts" }).click();
    await expect(search).toBeFocused();
    await search.press("Escape");
    await expect(menu).toBeFocused();
  });
}

test("sidebar and chat list buttons teach their shortcuts on hover and keyboard focus", async ({
  page,
}) => {
  await page.goto("/#chats");
  await page.getByRole("button", { name: "Hide controls" }).click();
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const create = page.getByRole("button", { name: "New chat", exact: true });
  const tip = page.locator('[data-slot="tooltip-content"][data-open]');
  await menu.hover();
  await expect(tip).toContainText("Toggle sidebar");
  await expect(tip.locator('[data-slot="kbd"]').last()).toHaveText("B");
  await page.mouse.move(430, 380);
  await expect(tip).toHaveCount(0);
  await menu.focus();
  await menu.press("Tab");
  await create.focus();
  await expect(tip).toContainText("New chat");
  await expect(tip.locator('[data-slot="kbd"]').last()).toHaveText("O");
  await create.press("?");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog.getByRole("searchbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(create).toBeFocused();
  await create.click();
  await expect(page).toHaveURL("/#chats/new");
});
