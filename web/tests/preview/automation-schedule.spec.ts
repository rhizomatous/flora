import { test, expect } from "./fixtures.ts";

const base = process.env.FLORA_PREVIEW_URL ?? "http://127.0.0.1:5199";

for (const width of [1440, 390]) {
  test(`weekday picker supports multiple days and keyboard dismissal at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${base}/#automations/new`);
    await page.getByRole("button", { name: "Hide controls", exact: true }).click();
    await page.getByRole("combobox", { name: "Schedule", exact: true }).selectOption("weekly");
    const trigger = page.getByRole("button", { name: "Days", exact: true });
    await expect(trigger).toHaveText("onMonday");
    await expect(trigger.locator("svg")).toHaveCount(0);

    await trigger.click();
    const friday = page.getByRole("menuitemcheckbox", { name: "Friday", exact: true });
    await friday.click();
    await expect(friday).toBeChecked();
    await expect(trigger).toHaveText("onMon, Fri");
    await page.getByRole("menuitemcheckbox", { name: "Wednesday", exact: true }).click();
    await expect(trigger).toHaveText("on3 days");
    await expect(trigger).toHaveAccessibleDescription("Monday, Wednesday, Friday");
    await friday.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(friday).not.toBeVisible();
    await trigger.press("Enter");
    await expect(friday).toBeChecked();
    for (const day of ["Monday", "Wednesday", "Friday"]) {
      await page.getByRole("menuitemcheckbox", { name: day, exact: true }).click();
    }
    await expect(trigger).toHaveText("onChoose days");
    await friday.press("Escape");
    await expect(
      page.getByRole("button", { name: "Create automation", exact: true }),
    ).toBeDisabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await page.getByRole("combobox", { name: "Schedule", exact: true }).selectOption("daily");
    await expect(trigger).not.toBeVisible();
  });
}

test.describe("time zone selection", () => {
  test.use({ timezoneId: "America/New_York" });

  test("reselecting the current zone keeps a completed preview for create and save", async ({
    page,
  }) => {
    await page.goto(`${base}/#automations/new`);
    await page.getByRole("button", { name: "Hide controls", exact: true }).click();
    const name = page.getByRole("textbox", { name: "Name", exact: true });
    await name.fill("Daily review");
    await page.getByRole("textbox", { name: "Instructions" }).fill("Review recent changes.");

    const zone = page.getByRole("button", { name: "Time zone", exact: true });
    const search = page.getByRole("searchbox", { name: "Search time zones" });
    async function reselectNewYork() {
      await expect(zone).toHaveText("inAmerica/New_York");
      await zone.click();
      await search.fill("New York");
      await search.press("Enter");
      await expect(search).not.toBeVisible();
    }

    const create = page.getByRole("button", { name: "Create automation", exact: true });
    await expect(create).toBeEnabled();
    await reselectNewYork();
    await expect(create).toBeEnabled();
    await create.click();

    const save = page.getByRole("button", { name: "Save", exact: true });
    await expect(save).toBeDisabled();
    await name.fill("Daily project review");
    await expect(save).toBeEnabled();
    await reselectNewYork();
    await expect(save).toBeEnabled();
    await save.click();
    await expect(page.getByRole("heading", { name: "Daily project review" })).toBeVisible();
    await expect(save).toBeDisabled();
  });
});
