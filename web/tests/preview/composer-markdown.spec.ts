import { test, expect } from "./fixtures.ts";

test("live Markdown retains all punctuation and stays still when the caret moves", async ({
  page,
}) => {
  await page.goto("/#chats/new");
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const editor = page.getByLabel("Message", { exact: true });
  const line = "See [the guide](https://example.org/docs) for **details**.";
  await editor.fill(line);
  const link = editor.locator(".composer-md-link");
  await expect(link).toHaveText("the guide");
  await expect(link).toHaveCSS("text-decoration-line", "underline");
  await expect(editor.locator(".composer-md-marker")).toHaveText([
    "[",
    "]",
    "(https://example.org/docs)",
    "**",
    "**",
  ]);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const before = await editor.boundingBox();
    await link.click();
    await expect(editor).toBeFocused();
    await expect(editor).toHaveText(line);
    expect(await editor.boundingBox()).toEqual(before);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await editor.press("ArrowRight");
  await page.keyboard.insertText("x");
  await expect(link).toContainText("x");
});

test("the newest draft wins after a large paste and IME input", async ({ page }) => {
  await page.goto("/#chats/new");
  const editor = page.getByLabel("Message", { exact: true });
  await editor.focus();
  await editor.evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", ["```", "old text\n".repeat(1000)].join("\n"));
    element.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  });
  await editor.fill("**new**");
  await expect(editor.locator(".composer-md-strong")).toHaveText("new");
  await editor.dispatchEvent("compositionstart");
  await editor.fill("*文字*");
  await editor.dispatchEvent("compositionend");
  await expect(editor.locator(".composer-md-emphasis")).toHaveText("文字");
  await expect(editor).toHaveText("*文字*");
});
