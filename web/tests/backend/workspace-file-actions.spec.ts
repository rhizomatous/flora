import { test, expect } from "../fixtures.ts";
import { logIn, publicChatID } from "../helpers.ts";

test.use({ scenario: "workspace" });

test.beforeEach(async ({ page, backend }) => {
  await logIn(page);
  await page.goto(`${backend.url}/#chats/${await publicChatID(page, backend.chatID)}`);
  await page.getByRole("button", { name: "Chat views", exact: true }).click();
  await page.getByRole("menuitem", { name: "Files", exact: true }).click();
});

test("background tabs preserve the tree, search, and repository identity without fetching previews", async ({
  page,
}) => {
  const previews: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).searchParams.get("action") === "preview") {
      previews.push(request.url());
    }
  });
  const files = page.getByRole("tab", { name: "Files", exact: true });
  const background = page.getByRole("menuitem", { name: "Open in background tab" });
  for (const repository of ["flora/web", "flora/api"]) {
    const readme = page
      .getByRole("region", { name: repository, exact: true })
      .getByRole("button", { name: "README.txt", exact: true });
    await readme.click({ button: "right" });
    await background.click();
    await expect(readme).toBeFocused();
    await expect(files).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("tab", { name: `${repository}/README.txt`, exact: true }),
    ).toHaveCount(1);
  }

  const search = page.getByRole("textbox", { name: "Search workspace files" });
  await search.fill("navigation");
  const actions = page.getByRole("button", { name: "Actions for flora/api/src/navigation.ts" });
  await actions.press("Enter");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await expect(background).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(actions).toBeFocused();
  await expect(search).toHaveValue("navigation");
  await expect(files).toHaveAttribute("aria-selected", "true");
  const tab = page.getByRole("tab", { name: "flora/api/src/navigation.ts", exact: true });
  await expect(tab).toHaveCount(1);
  await actions.click();
  await expect(background).toBeDisabled();
  expect(previews).toEqual([]);
  await page.getByRole("menuitem", { name: "Open", exact: true }).click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: "Show files" })).toBeFocused();
  await expect(page.getByLabel("File contents")).toContainText("export const views");
});

test("copying either path keeps the file closed and preserves tree keyboard navigation", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const api = page.getByRole("region", { name: "flora/api", exact: true });
  const src = api.getByRole("button", { name: "src", exact: true });
  await src.click();
  const file = api.getByRole("button", { name: "navigation.ts", exact: true });
  await file.click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Copy relative path" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(file).toBeFocused();
  await file.press("ContextMenu");
  await page.getByRole("menuitem", { name: "Copy relative path" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("src/navigation.ts");
  await expect(file).toBeFocused();
  await file.press("Tab");
  const actions = api.getByRole("button", { name: "Actions for flora/api/src/navigation.ts" });
  await expect(actions).toBeFocused();
  await actions.press("Enter");
  await page.getByRole("menuitem", { name: "Copy path with repository" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("flora/api/src/navigation.ts");
  await expect(page.getByRole("tab", { name: "flora/api/src/navigation.ts" })).toHaveCount(0);
  await expect(actions).toBeFocused();
  await file.press("ArrowDown");
  await expect(api.getByRole("button", { name: ".gitignore", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(file).toBeFocused();
  await file.press("ArrowLeft");
  await expect(src).toBeFocused();
});

test("a blocked clipboard leaves search results available", async ({ page }) => {
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined });
  });
  const search = page.getByRole("textbox", { name: "Search workspace files" });
  await search.fill("navigation");
  const result = page
    .getByRole("region", { name: "flora/api search results" })
    .getByRole("button", { name: "src/navigation.ts", exact: true });
  await result.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Copy relative path" }).click();
  await expect(page.getByText("Could not copy path.", { exact: true })).toBeVisible();
  await expect(result).toBeFocused();
  await expect(search).toHaveValue("navigation");
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test.describe("touch", () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 812 } });

  test("long press, the actions button and a tap keep distinct behavior", async ({
    page,
    context,
  }) => {
    const tree = page.getByRole("region", { name: "flora/web", exact: true });
    const file = tree.getByRole("button", { name: "README.txt", exact: true });
    await file.scrollIntoViewIfNeeded();
    const point = await file.evaluate((button) => {
      const { x, y, width, height } = button.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    });
    const client = await context.newCDPSession(page);
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    const background = page.getByRole("menuitem", { name: "Open in background tab" });
    await expect(background).toBeVisible();
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await background.tap();
    await expect(page.getByRole("tab", { name: "Files", exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await tree.getByRole("button", { name: "Actions for flora/web/README.txt" }).tap();
    await expect(background).toBeDisabled();
    await page.getByRole("menuitem", { name: "Open", exact: true }).tap();
    await expect(page.getByRole("button", { name: "Show files" })).toBeVisible();
    await page.getByRole("tab", { name: "Files", exact: true }).tap();
    await file.tap();
    await expect(page.getByRole("tab", { name: "flora/web/README.txt" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});
