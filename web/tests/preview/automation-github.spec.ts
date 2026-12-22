import { test, expect } from "./fixtures.ts";

for (const width of [1440, 390]) {
  test(`GitHub triggers compose with schedules and resume the opening chat at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/#automations/new");
    await page.getByRole("button", { name: "Hide controls", exact: true }).click();
    await page.getByRole("textbox", { name: "Name", exact: true }).fill("Review feedback");
    await page
      .getByRole("textbox", { name: "Instructions" })
      .fill("Address straightforward feedback and verify changes.");
    const add = page.getByRole("button", { name: "Add trigger" });
    await add.focus();
    await add.press("Enter");
    await page.getByRole("menuitem", { name: "GitHub" }).click();
    const actor = page.getByRole("textbox", { name: "GitHub username" });
    await actor.fill("@invalid");
    await expect(actor).toBeFocused();
    expect(await actor.evaluate((element) => element.matches(":invalid"))).toBe(true);
    await actor.fill("octo-cat");
    await expect(page.getByRole("group", { name: "Run schedule" })).toBeVisible();
    await add.click();
    await page.getByRole("menuitem", { name: "GitHub" }).click();
    const second = page.getByRole("combobox", { name: "GitHub event" }).last();
    await second.selectOption("check.completed");
    await expect(page.getByRole("combobox", { name: "Check result" })).toHaveValue("failure");
    for (const theme of ["light", "dark"]) {
      await page.evaluate((value) => {
        document.documentElement.classList.toggle("dark", value === "dark");
      }, theme);
      expect(
        await second.evaluate((element) => element.getBoundingClientRect().right),
      ).toBeLessThan(width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    await second.selectOption("issue.labeled");
    await page.getByRole("textbox", { name: "Label" }).fill("flora");
    await page.getByRole("button", { name: "Remove schedule" }).click();
    await expect(page.getByRole("option", { name: "The opening chat" })).toHaveCount(0);
    await page.getByRole("button", { name: "Remove GitHub trigger" }).last().click();
    const where = page.getByRole("combobox", { name: "Runs in" });
    await where.selectOption("origin");
    await add.click();
    await expect(page.getByRole("menuitem", { name: "On a schedule" })).toBeDisabled();
    const menu = page.getByRole("menu");
    const schedule = page.getByRole("menuitem", { name: "On a schedule" });
    const github = page.getByRole("menuitem", { name: "GitHub" });
    expect(await schedule.evaluate((el) => el.clientHeight)).toBe(
      await github.evaluate((el) => el.clientHeight),
    );
    if (process.env.FLORA_SCREENSHOT_DIR !== undefined) {
      await page.screenshot({
        path: `${process.env.FLORA_SCREENSHOT_DIR}/menu-${width}.png`,
        animations: "disabled",
      });
    }
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(add).toBeFocused();
    await expect(actor).toHaveValue("octo-cat");
    await expect(page.getByRole("combobox", { name: "Review outcome" })).toHaveValue(
      "CHANGES_REQUESTED",
    );
    await expect(page.getByRole("group", { name: "GitHub trigger" })).toBeVisible();
    const event = page.getByRole("combobox", { name: "GitHub event" });
    const remove = page.getByRole("button", { name: "Remove GitHub trigger" });
    const [removeBox, eventBox, repoBox, actorBox, outcomeBox] = await Promise.all([
      remove.boundingBox(),
      event.boundingBox(),
      page.getByRole("combobox", { name: "Repository" }).boundingBox(),
      actor.boundingBox(),
      page.getByRole("combobox", { name: "Review outcome" }).boundingBox(),
    ]);
    if (!removeBox || !eventBox || !repoBox || !actorBox || !outcomeBox) {
      throw new Error("Missing trigger controls");
    }
    expect(removeBox.y).toBe(eventBox.y);
    expect(repoBox.y).toBe(eventBox.y);
    expect(actorBox.y).toBe(outcomeBox.y);
    if (width === 1440) expect(actorBox.y).toBe(eventBox.y);
    await actor.focus();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if (process.env.FLORA_SCREENSHOT_DIR !== undefined) {
      await page.screenshot({
        animations: "disabled",
        path: `${process.env.FLORA_SCREENSHOT_DIR}/github-${width}.png`,
      });
    }
    await page.getByRole("button", { name: "Create automation" }).click();
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await page.reload();
    await expect(where).toHaveValue("origin");
    await expect(actor).toHaveValue("octo-cat");
    await expect(page.getByRole("button", { name: "Run now" })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Run schedule" })).toHaveCount(0);
  });
}
