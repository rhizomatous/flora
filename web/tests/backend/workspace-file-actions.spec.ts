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
  await expect(page.getByRole("menuitem", { name: "Open", exact: true })).toBeFocused();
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
  await expect(actions).toHaveCSS("opacity", "1");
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
    const actions = tree.getByRole("button", { name: "Actions for flora/web/README.txt" });
    await expect(actions).toHaveCSS("opacity", "1");
    await actions.tap();
    // Both menus offer the same actions while the long-press menu is closing.
    await expect(page.locator('[data-slot="context-menu-content"]')).toHaveCount(0);
    await expect(page.locator('[data-slot="dropdown-menu-content"]:focus-within')).toBeVisible();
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

test("file tab actions operate on the clicked tab and leave other views alone", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const tab = (name: string) => page.getByRole("tab", { name, exact: true });
  const item = (name: string) => page.getByRole("menuitem", { name, exact: true });
  const [readme, flake, config] = [
    "flora/web/README.txt",
    "flora/web/flake.nix",
    "flora/api/package.json",
  ] as const;
  async function addFile(path: string) {
    const actions = page.getByRole("button", { name: `Actions for ${path}`, exact: true });
    await page.locator(".workspace-tree-item").filter({ has: actions }).hover();
    await actions.click();
    await item("Open in background tab").click();
    await expect(actions).toBeFocused();
    await expect(tab(path)).toHaveCount(1);
  }
  await addFile(readme);
  await addFile(flake);
  await addFile(config);
  await tab(config).click();
  await tab(flake).click({ button: "right" });
  await expect(page.locator('[role="tab"][aria-selected="true"]')).toHaveAttribute(
    "aria-label",
    config,
  );
  await item("Copy path with repository").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(flake);
  await expect(tab(flake)).toBeFocused();
  await expect(tab(config)).toHaveAttribute("aria-selected", "true");
  await tab(flake).press("ContextMenu");
  await item("Close files to the right").click();
  await expect(tab(config)).toHaveCount(0);
  await expect(tab(flake)).toHaveAttribute("aria-selected", "true");
  await expect(tab(flake)).toBeFocused();
  await page.getByRole("button", { name: `Actions for file tab ${flake}` }).click();
  await expect(item("Close files to the right")).toBeDisabled();
  await item("Close other files").click();
  await expect(tab(readme)).toHaveCount(0);
  await tab("Files").click();
  await addFile(config);
  await tab(flake).click({ button: "right" });
  await item("Close").click();
  await expect(tab(flake)).toHaveCount(0);
  await expect(tab("Files")).toBeFocused();
  await tab(config).click({ button: "right" });
  await expect(item("Close other files")).toBeDisabled();
  await item("Close all files").click();
  await expect(tab(config)).toHaveCount(0);
  await expect(tab("Files")).toHaveAttribute("aria-selected", "true");
});

test("folder actions collapse only descendants and reveal restores the exact nested file", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const web = page.getByRole("region", { name: "flora/web", exact: true });
  const btn = (name: string) => web.getByRole("button", { name, exact: true });
  const item = (name: string) => page.getByRole("menuitem", { name, exact: true });
  const path = "flora/web/.github/workflows/check.yml";
  const actions = btn("Actions for flora/web/.github");
  await btn("src").click();
  await expect(actions).toHaveCSS("opacity", "0");
  await btn(".github").click();
  await btn("workflows").click();
  await btn("check.yml").click({ button: "right" });
  await item("Open in background tab").click();
  await btn("workflows").click({ button: "right" });
  await item("Copy relative path").click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(".github/workflows");
  await btn(".github").hover();
  await expect(actions).toHaveCSS("opacity", "1");
  await actions.click();
  await item("Collapse descendants").click();
  await expect(btn("workflows")).toHaveAttribute("aria-expanded", "false");
  await expect(btn("src")).toHaveAttribute("aria-expanded", "true");
  await btn("flora/web").click();
  await page.getByRole("textbox", { name: "Search workspace files" }).fill("navigation");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: path, exact: true }).click({ button: "right" });
  await item("Reveal in file explorer").click();
  await expect(btn("check.yml")).toBeFocused();
  await expect(btn("check.yml")).toBeInViewport();
  await expect(btn("src")).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("textbox", { name: "Search workspace files" })).toHaveValue("");
  await btn("check.yml").press("ArrowLeft");
  await expect(btn("workflows")).toBeFocused();
  await btn("workflows").press("ArrowRight");
  await expect(btn("check.yml")).toBeFocused();
});

test("diff header actions use workspace files, keep the diff open, and skip deleted files", async ({
  page,
  backend,
}) => {
  const change = {
    repository: "flora/api",
    binary: false,
    undisplayable: false,
    diff: "",
    bytes: 0,
    truncated: false,
  };
  await page.route(`**/api/chats/${backend.chatID}/changes`, (route) =>
    route.fulfill({
      json: {
        snapshot: {
          id: "changes",
          base: "initial",
          capturedAt: "",
          files: [
            { ...change, path: "old.md", status: "D" },
            { ...change, path: "src/navigation.ts", previous: "navigation.ts", status: "R100" },
            { ...change, path: "README.txt", status: "M" },
          ],
        },
        stale: false,
        error: "",
        pulls: { items: [], error: "", checkedAt: "" },
      },
    }),
  );
  const item = (name: string) => page.getByRole("menuitem", { name, exact: true });
  const tab = (name: string) => page.getByRole("tab", { name, exact: true });
  await page.getByRole("button", { name: "Close Files" }).click();
  await page.getByRole("button", { name: "Chat views", exact: true }).click();
  await item("Diffs").click();
  const changes = page.getByRole("region", { name: "Chat changes" });
  const header = changes.locator("summary").filter({ hasText: "navigation.ts" });
  await changes.locator("summary").filter({ hasText: "old.md" }).click({ button: "right" });
  await expect(item("Open workspace file")).toBeDisabled();
  await expect(item("Open in background tab")).toBeDisabled();
  await expect(item("Reveal in file explorer")).toBeDisabled();
  await expect(item("Copy relative path")).toBeEnabled();
  await page.keyboard.press("Escape");
  await header.click({ button: "right" });
  await item("Collapse other files").click();
  await expect(changes.locator("details[open]")).toHaveCount(1);
  await expect(header).toBeFocused();
  await header.press("Enter");
  await expect(changes.locator("details[open]")).toHaveCount(0);
  const path = "flora/api/src/navigation.ts";
  const actions = changes.getByRole("button", { name: `Actions for diff ${path}` });
  await actions.click();
  await item("Open in background tab").click();
  await expect(tab(path)).toHaveCount(1);
  await expect(tab("Diffs")).toHaveAttribute("aria-selected", "true");
  await expect(changes.locator("details[open]")).toHaveCount(0);
  await actions.click();
  await expect(item("Open in background tab")).toBeDisabled();
  await item("Open workspace file").click();
  await expect(tab(path)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("File contents")).toContainText("export const views");
  await tab("Diffs").click();
  await header.click({ button: "right" });
  await item("Reveal in file explorer").click();
  await expect(
    page
      .getByRole("region", { name: "flora/api", exact: true })
      .getByRole("button", { name: "navigation.ts", exact: true }),
  ).toBeFocused();
  await tab(path).click();
  await page.getByRole("button", { name: "Open side panel" }).click();
  await page.getByRole("button", { name: "Side panel views" }).click();
  await item("Diffs").click();
  await header.click({ button: "right" });
  await item("Open workspace file").click();
  await expect(tab(path)).toBeFocused();
});

test("reveal finds later pages and reports files removed from the workspace", async ({
  page,
  backend,
}) => {
  const path = "flora/web/src/navigation.ts";
  const web = page.getByRole("region", { name: "flora/web", exact: true });
  await web.getByRole("button", { name: "src", exact: true }).click();
  const target = web.getByRole("button", { name: "navigation.ts", exact: true });
  await target.click();
  const tab = page.getByRole("tab", { name: path, exact: true });
  let removed = false;
  await page.route(`**/api/chats/${backend.chatID}/workspace?*`, (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (
      params.get("repository") !== "flora/web" ||
      params.get("path") !== "src" ||
      params.has("action")
    ) {
      return route.continue();
    }
    const first = params.get("offset") === "0";
    return route.fulfill({
      json: {
        entries: first || removed ? [] : [{ name: "navigation.ts", kind: "file" }],
        truncated: first,
        nextOffset: first ? 500 : 0,
      },
    });
  });
  async function reveal() {
    await tab.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Reveal in file explorer" }).click();
  }
  await reveal();
  await expect(target).toBeFocused();
  await expect(web.getByRole("button", { name: "Previous page" })).toBeEnabled();
  await tab.click();
  removed = true;
  await reveal();
  await expect(
    page.getByText("Could not find the file in the workspace.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Search workspace files" })).toBeFocused();
});
