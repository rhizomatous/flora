import { expect, publicChatID, test } from "./fixtures.ts";

test("page through a workspace folder with the tree keyboard controls", async ({ page }) => {
  await page.route("**/api/chats/completed/workspace?*", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (!params.has("repository")) {
      await route.fulfill({ json: { repositories: [{ name: "flora", role: "primary" }] } });
      return;
    }
    const root = params.get("path") === ".";
    const offset = Number(params.get("offset"));
    const entries = root
      ? [{ name: "src", kind: "directory" }]
      : Array.from({ length: offset === 0 ? 500 : 1 }, (_, index) => ({
          name: `file-${offset + index}.ts`,
          kind: "file",
        }));
    const truncated = !root && offset === 0;
    await route.fulfill({ json: { entries, truncated, nextOffset: truncated ? 500 : 0 } });
  });
  const url = `/#chats/${await publicChatID(page, "completed")}`;
  await page.goto(url);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  await page.getByRole("button", { name: "Chat views", exact: true }).click();
  await page.getByRole("menuitem", { name: "Files", exact: true }).click();
  const tree = page.getByRole("navigation", { name: "Workspace file tree" });
  const folder = tree.getByRole("button", { name: "src", exact: true });
  await folder.click();
  const pages = tree.getByRole("navigation", { name: "flora/src pages" });
  const next = pages.getByRole("button", { name: "Go to next page" });
  const previous = pages.getByRole("button", { name: "Go to previous page" });
  await expect(previous).toBeDisabled();
  await folder.press("End");
  await expect(next).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(folder).toBeFocused();
  await folder.press("End");
  await page.keyboard.press("Enter");
  await expect(folder).toBeFocused();
  await expect(next).toBeDisabled();
  await expect(tree.getByText("file-500.ts", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 640 });
  await folder.press("ArrowRight");
  await expect(tree.getByRole("button", { name: "file-500.ts", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(previous).toBeFocused();
  await expect(pages.getByRole("list")).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Space");
  await expect(tree.getByText("file-0.ts", { exact: true })).toBeVisible();
  await expect(folder).toBeFocused();
  await expect(previous).toBeDisabled();
  await expect(page).toHaveURL(url);
});
