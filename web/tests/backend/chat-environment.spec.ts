import { test, expect } from "../fixtures.ts";
import { logIn } from "../helpers.ts";

test.use({ scenario: "preparation" });

test("the environment follows the branch and Flora default skips the build for one chat", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#chats/new");
  const picker = page.getByRole("button", { name: /^Environment:/ });
  const branch = page.getByRole("button", { name: /^Base branches:/ });
  await expect(picker).toHaveAccessibleName("Environment: Devcontainer");
  await branch.click();
  await page.getByRole("menuitem", { name: "release", exact: true }).click();
  await expect(picker).toHaveCount(0);
  await branch.click();
  await page.getByRole("menuitem", { name: "main Default" }).click();
  await expect(picker).toHaveAccessibleName("Environment: Devcontainer");
  await picker.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio")).toHaveCount(2);
  await expect(page.getByRole("menuitemradio", { name: "Devcontainer" })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(picker).toBeFocused();
  await expect(page.getByRole("menuitemradio")).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 812 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  await picker.press("ArrowDown");
  await expect(page.getByRole("menuitemradio", { name: "Devcontainer" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitemradio", { name: "Flora default" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(picker).toHaveAccessibleName("Environment: Flora default");
  await expect(picker).toBeFocused();
  await page.reload();
  await expect(picker).toHaveAccessibleName("Environment: Flora default");
  await page.getByLabel("Message", { exact: true }).fill("Skip the build");
  await page.getByRole("button", { name: "Start chat", exact: true }).click();
  await expect(page.getByText("Saved response 1", { exact: true })).toBeVisible();
  await page.goto("/#chats/new");
  await expect(picker).toHaveAccessibleName("Environment: Devcontainer");
});

test("send still discovers the devcontainer if the picker check fails", async ({ page }) => {
  await logIn(page);
  await page.route("**/api/projects/*/devcontainer", (route) => route.abort());
  await page.goto("/#chats/new");
  await page.getByLabel("Message", { exact: true }).fill("Check the environment");
  await page.getByRole("button", { name: "Start chat", exact: true }).click();
  await expect(page.getByTestId("preparation").getByText("Building devcontainer")).toBeVisible();
});

test("an explicit devcontainer choice survives a lost response and a failed lookup", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#chats/new");
  const picker = page.getByRole("button", { name: /^Environment:/ });
  await picker.click();
  await page.getByRole("menuitemradio", { name: "Flora default" }).click();
  await picker.click();
  await page.getByRole("menuitemradio", { name: "Devcontainer" }).click();
  await expect(picker).toHaveAccessibleName("Environment: Devcontainer");
  const start = page.getByRole("button", { name: "Start chat", exact: true });
  await page.getByLabel("Message", { exact: true }).fill("Use the devcontainer");
  await page.route(
    "**/api/projects/*/chats",
    async (route) => {
      expect(route.request().postDataJSON()).toMatchObject({ agentImage: "devcontainer" });
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  await start.click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.route("**/api/projects/*/devcontainer", (route) => route.abort());
  await page.reload();
  await start.click();
  await expect(page.getByTestId("preparation").getByText("Building devcontainer")).toBeVisible();
  expect(await (await page.request.get("/api/chats")).json()).toHaveLength(1);
});
