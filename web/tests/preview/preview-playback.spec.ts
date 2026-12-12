import { test, expect, publicChatID } from "./fixtures.ts";

test("preview navigation and pauseable chat replay", async ({ page }) => {
  for (const [id, name] of [
    ["preview", "Flora"],
    ["garden", "Garden storefront"],
    ["fieldnotes", "Fieldnotes API"],
  ] as const) {
    await page.goto("/#projects");
    await page.locator("#main-content").getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveURL(`/#projects/${id}`);
    await expect(page.getByRole("textbox", { name: "Project name", exact: true })).toHaveValue(
      name,
    );
    await expect(
      page.getByRole("textbox", { name: "Setup command (optional)", exact: true }),
    ).not.toBeEmpty();
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
  for (const [id, title, pull] of [
    ["checkout", "Keep the cart after signing in", "#42 Draft"],
    ["pagination", "Fix duplicate notes between pages", "#19 Open"],
    ["focus", "Restore focus after removing a repository", "#73 Merged"],
  ] as const) {
    await page.goto(`/#chats/${await publicChatID(page, id)}`);
    await expect(page).toHaveURL(`/#chats/${await publicChatID(page, id)}`);
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Chat messages", exact: true })
        .getByRole("link", { name: new RegExp(pull) }),
    ).toBeVisible();
    if (id === "pagination") {
      const originalPull = page
        .getByRole("region", { name: "Chat messages", exact: true })
        .getByRole("link", { name: /#18 Closed/ });
      await expect(originalPull).toHaveCount(2);
      await expect(originalPull.last()).toBeVisible();
    }
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "Replay chat", exact: true })).toBeEnabled();
    await page.keyboard.press("Escape");
  }
  await page.goto(`/#chats/${await publicChatID(page, "recovery")}`);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  // Hold the first frame while the browser reloads, even on a slow runner.
  await page.route(
    "**/__preview/control?*action=restart",
    async (route) => {
      const restart = await route.fetch();
      await expect(restart).toBeOK();
      const url = new URL(route.request().url());
      url.searchParams.set("action", "pause");
      await expect(await page.request.post(url.href)).toBeOK();
      await route.fulfill({ response: restart });
    },
    { times: 1 },
  );
  await Promise.all([
    page.waitForEvent("load"),
    page.getByRole("menuitem", { name: "Replay chat", exact: true }).click(),
  ]);
  await expect(page).toHaveURL(`/#chats/${await publicChatID(page, "recovery")}`);
  await expect(
    page.getByRole("heading", { name: "Fix the workspace checks", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Current activity")).toBeVisible();
  await expect(page.getByLabel("Current activity")).toContainText("pending");
  await expect(page.locator('[data-slot="work-summary"]')).not.toContainText("1 failed");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await page.getByRole("menuitem", { name: "Play", exact: true }).click();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await page.getByRole("menuitem", { name: "Pause", exact: true }).click();
  await expect(page.getByRole("button", { name: "Preview", exact: true })).toBeEnabled();
  await expect(page.getByLabel("Current activity")).toBeVisible();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await page.getByRole("menuitem", { name: "Play", exact: true }).click();
  await expect(page.getByLabel("Current activity")).toContainText("Check workspace", {
    timeout: 10_000,
  });
  await expect(page.getByLabel("Current activity")).toContainText("running");
  await expect(page.getByLabel("Current activity")).not.toContainText(/\d+m/);
  await expect(
    page
      .locator('[data-slot="work-summary"]')
      .getByRole("button", { name: /Worked for.*2 steps.*1 failed/ }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(`/#chats/${await publicChatID(page, "recovery")}`);
  await page.goto(`/#chats/${await publicChatID(page, "waiting")}`);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await Promise.all([
    page.waitForEvent("load"),
    page.getByRole("menuitem", { name: "Replay chat", exact: true }).click(),
  ]);
  await expect(page.getByRole("form", { name: "Questions", exact: true })).toBeVisible();
  await expect(page).toHaveURL(`/#chats/${await publicChatID(page, "waiting")}`);
  await page.goto("/#chats/new");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Replay chat", exact: true })).toBeDisabled();
});
