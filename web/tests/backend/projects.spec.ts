import { test, expect } from "../fixtures.ts";
import { logIn, pageErrors } from "../helpers.ts";

test.use({ scenario: "projects" });

test("choose repositories, recover from validation, edit settings and search projects", async ({
  page,
  backend,
}, testInfo) => {
  const errors = pageErrors(page);
  await logIn(page);
  await page.goto(`${backend.url}/#projects`);
  let failed = false;
  const longName = "long-organization-name/a-very-long-repository-name-that-wraps-on-a-phone";
  await page.route("**/api/github/repositories*", (route) =>
    failed
      ? route.fulfill({ status: 503, json: { error: "Discovery failed" } })
      : route.fulfill({
          json: {
            repositories: [
              "first/app",
              longName,
              ...Array.from({ length: 12 }, (_, i) => `org/tool-${i}`),
            ].map((full_name) => ({
              full_name,
              html_url: `https://github.com/${full_name}`,
              default_branch: "main",
            })),
            nextPage: 0,
          },
        }),
  );
  const open = page.getByRole("button", { name: "New project", exact: true });
  const search = page.getByRole("combobox", { name: "Search repositories" });
  const action = page.getByRole("button", { name: "Create project" });
  await open.press("Enter");
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await open.click();
  await expect(action).toBeDisabled();
  await search.fill("first");
  await expect(page.getByRole("option", { name: "first/app" })).toBeVisible();
  await search.press("Enter");
  await expect(page.getByRole("button", { name: "Remove first/app" })).toBeVisible();
  await search.fill("very-long");
  await page.getByRole("option", { name: longName }).click();
  const selected = page.getByRole("group", { name: "Selected repositories" });
  await expect(selected.getByRole("button")).toHaveCount(2);
  async function layouts(view: string) {
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      for (const theme of ["dark", "light"]) {
        await page.evaluate((value) => {
          document.documentElement.classList.toggle("dark", value === "dark");
        }, theme);
        if (view === "picker") {
          await search.blur();
          await expect(action).toBeInViewport({ ratio: 1 });
          await expect(page.getByRole("dialog")).toBeInViewport({ ratio: 1 });
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.screenshot({
          animations: "disabled",
          path: testInfo.outputPath(`${view}-${width}-${theme}.png`),
        });
      }
    }
  }
  await layouts("picker");
  await expect(page.getByRole("link", { name: "Manage GitHub access" })).toHaveAttribute(
    "target",
    "_blank",
  );
  failed = true;
  await page.getByRole("button", { name: "Refresh repositories" }).click();
  await expect(page.getByText("Discovery failed")).toBeVisible();
  await expect(selected.getByRole("button")).toHaveCount(2);
  await search.fill("https://github.com/third/extra.git");
  await page.getByRole("option", { name: "third/extra" }).click();
  await search.fill("other/remove");
  await page.getByRole("option", { name: "other/remove" }).click();
  await selected.getByRole("button", { name: "Remove other/remove" }).click();
  await expect(search).toBeFocused();
  await page.route(
    "**/api/projects",
    (route) => route.fulfill({ status: 400, json: { error: "Check access" } }),
    { times: 1 },
  );
  await action.click();
  await expect(page.getByText("Check access")).toBeVisible();
  await expect(selected.getByRole("button")).toHaveCount(3);
  await action.click();
  const name = page.getByRole("textbox", { name: "Project name" });
  await expect(name).toHaveValue("app");
  const branch = page.getByRole("button", { name: "Base branch for first/app" });
  await expect(branch).toHaveText("main");
  await layouts("settings");
  await name.fill("Collection");
  await branch.click();
  const branches = page.getByRole("searchbox", { name: "Search branches" });
  await branches.fill("no spaces");
  await expect(page.getByText("No matching results.")).toBeVisible();
  await branches.press("Escape");
  await expect(branch).toBeFocused();
  await branch.click();
  await branches.fill("release");
  await expect(page.getByRole("menuitem", { name: "release", exact: true })).toBeVisible();
  await branches.press("Enter");
  await expect(branch).toHaveText("release");
  await expect(branch).toBeFocused();
  await page.getByLabel("Role for third/extra").selectOption("extra");
  await page.getByLabel("Setup command").fill("printf ready");
  await page.getByRole("button", { name: `Remove ${longName}` }).click();
  const add = page.getByRole("button", { name: "Add repositories" });
  await expect(add).toBeFocused();
  await add.click();
  await search.fill("fourth/tools");
  await page.getByRole("option", { name: "fourth/tools" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Add repositories" }).click();
  const custom = page.getByLabel("Base branch for fourth/tools");
  await custom.click();
  await branches.fill("missing");
  await branches.press("Enter");
  await expect(custom).toHaveText("missing");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(page.getByRole("alert")).toContainText("Base branch was not found");
  await custom.click();
  await branches.fill("next");
  await branches.press("Enter");
  await expect(custom).toHaveText("next");
  await save.click();
  await expect(page.getByText("Project saved.")).toBeVisible();
  await page.reload();
  await expect(name).toHaveValue("Collection");
  await expect(branch).toHaveText("release");
  await expect(page.getByLabel("Role for third/extra")).toHaveValue("extra");
  await expect(page.getByLabel("Setup command")).toHaveValue("printf ready");
  await expect(page.getByRole("button", { name: "Base branch for fourth/tools" })).toHaveText(
    "next",
  );
  await page
    .getByRole("navigation", { name: "Page breadcrumb" })
    .getByRole("link", { name: "Projects" })
    .click();
  await page.getByRole("button", { name: "Search projects" }).click();
  const filter = page.getByPlaceholder("Search projects or repositories");
  await filter.fill("THIRD");
  const row = page.getByRole("listitem").filter({ hasText: "Collection" });
  await expect(row.getByRole("link", { name: "Start chat" })).toHaveAttribute(
    "href",
    /^#chats\/new\?project=/,
  );
  await filter.fill("absent");
  await expect(page.getByText("No matching projects")).toBeVisible();
  await filter.fill("collection");
  await expect(row.getByRole("link", { name: "Settings" })).toBeVisible();
  await layouts("list");
  expect(errors).toEqual([]);
});
