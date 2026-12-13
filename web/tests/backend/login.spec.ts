import { test, expect } from "../fixtures.ts";

test("sign-in keeps the form busy and the flower in place until the workspace opens", async ({ page }) => {
  const settings = Promise.withResolvers<boolean>();
  await page.route("**/api/settings", async (route) => {
    await settings.promise;
    await route.continue();
  });
  await page.goto("/");
  const home = page.getByRole("link", { name: "Flora home" });
  const flower = home.locator("img");
  await expect(home).toHaveText("Flora");
  const initial = await flower.boundingBox();
  const password = page.getByLabel("Password", { exact: true });
  await password.fill("browser test password");
  const loading = page.waitForRequest("**/api/settings");
  const login = page.getByRole("button", { name: "Log in", exact: true });
  await login.click();
  await loading;
  await expect(page.getByRole("region", { name: "Log in" })).toHaveAttribute("aria-busy", "true");
  await expect(password).toBeDisabled();
  await expect(login).toBeDisabled();
  await expect(page.getByRole("progressbar", { name: "Loading Flora" })).toHaveCount(0);
  expect(await flower.boundingBox()).toEqual(initial);

  settings.resolve(true);
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(home).toHaveText("");
  expect(await flower.boundingBox()).toEqual(initial);
});

test("retry after sign-in loads the workspace without submitting credentials again", async ({ page }) => {
  await page.route("**/api/onboarding", async (route) => {
    await route.fulfill({ status: 503, json: { error: "Service unavailable" } });
  }, { times: 1 });
  await page.goto("/");
  const password = page.getByLabel("Password", { exact: true });
  await password.fill("browser test password");
  await password.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("Service unavailable");
  await expect(password).toHaveCount(0);
  await page.getByRole("button", { name: "Retry loading Flora" }).click();
  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
});
