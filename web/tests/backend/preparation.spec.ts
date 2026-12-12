import { test, expect } from "../fixtures.ts";
import { assertFitsPhone, logIn } from "../helpers.ts";

test.use({ scenario: "preparation" });
test("preparation survives reload, stops, retries and falls back with one prompt", async ({
  page,
}) => {
  await logIn(page);
  await page.goto("/#chats/new");
  await page.getByLabel("Message", { exact: true }).fill("Review the devcontainer");
  await page.getByRole("button", { name: "Start chat", exact: true }).click();
  await page.waitForURL(/#chats\/(?!new)/);
  const summary = page.getByTestId("preparation");
  await expect(summary.getByText("Building devcontainer")).toBeVisible();
  await expect(summary.getByRole("button", { name: /Preparing environment.*\ds/ })).toBeVisible();
  await page.reload();
  const build = summary.getByRole("button", { name: "Building devcontainer" });
  await build.focus();
  await page.keyboard.press("Enter");
  await expect(summary.getByText("Installing packages")).toBeVisible();
  await page.getByRole("button", { name: "Stop preparation" }).click();
  await expect(summary.getByText("Preparation stopped")).toBeVisible();
  await summary.getByRole("button", { name: "Retry" }).click();
  await expect(summary.getByText(/Unable to locate package/)).toBeVisible();
  await expect(summary).not.toContainText("provider-test-secret");
  await expect(summary).not.toContainText("--build-arg");
  const log = summary.getByLabel("Building devcontainer output");
  await expect.poll(() => log.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await assertFitsPhone(page);
  await expect(summary.getByText(/Unable to locate package/)).toBeVisible();
  await expect(page.getByText(/Check the repository configuration/)).toHaveCount(0);
  await summary.getByRole("button", { name: "Use Flora default" }).click();
  await expect(page.getByText("Saved response 1", { exact: true })).toBeVisible();
  await expect(summary.getByRole("button", { name: /Prepared environment/ })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(
    page.getByLabel("Chat messages").getByText("Review the devcontainer", { exact: true }),
  ).toHaveCount(1);
  await expect(summary.getByText("Retry")).toHaveCount(0);
});
