import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { chromium, expect, type Locator } from "@playwright/test";
import { preview } from "vite";

async function assertSearchStaysVisible(menu: Locator, search: Locator) {
  if ((await menu.getByRole("menuitem").count()) <= 20) return;
  const before = await search.boundingBox();
  await menu.getByRole("menu").evaluate((list) => {
    list.scrollTop = list.scrollHeight;
  });
  const after = await search.boundingBox();
  assert.equal(after?.y, before?.y);
}

const server = await preview({
  root: fileURLToPath(new URL("../florets/docs", import.meta.url)),
  configFile: fileURLToPath(new URL("../florets/docs/vite.config.ts", import.meta.url)),
  preview: { host: "127.0.0.1", port: 0, open: false },
});
const browser = await chromium.launch();
try {
  const base = server.resolvedUrls?.local[0];
  assert.ok(base !== undefined && base !== "");
  const page = await browser.newPage();
  page.setDefaultTimeout(15_000);
  page.setDefaultNavigationTimeout(30_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const openExample = async (name: string) => {
    console.log(`Florets: checking ${name}`);
    await page.goto(`${base}example.html?component=${name}`, { waitUntil: "domcontentloaded" });
    await expect(
      page.locator(name.startsWith("sidebar") ? "main" : '[data-slot="example"]').first(),
      name,
    ).toBeVisible({ timeout: 15_000 });
    assert.deepEqual(errors, [], name);
  };

  console.log("Florets: checking documentation search");
  for (const width of [1200, 390]) {
    await page.setViewportSize({ width, height: 760 });
    await page.goto(base);
    if (width === 390) await page.getByRole("button", { name: "Switch to light theme" }).click();
    const trigger = page.getByRole("button", { name: "Search documentation" });
    const search = page.getByRole("searchbox", { name: "Search documentation" });
    const results = page.getByRole("menu", { name: "Documentation pages" });
    await trigger.click();
    await expect(search).toBeFocused();
    const bounds = await results.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
    await search.fill("one-time code");
    await expect(results.getByRole("menuitem", { name: "Input OTP" })).toBeVisible();
    await search.fill("AlertDialog");
    await expect(results.getByRole("menuitem")).toHaveText("Alert Dialog");
    await search.fill("no matching page");
    await expect(results.getByText("No matching results.")).toBeVisible();
    await search.press("Escape");
    await expect(trigger).toBeFocused();

    const theme = page.getByRole("button", { name: /Switch to .* theme/u });
    await theme.press("ControlOrMeta+k");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await search.press("ArrowLeft");
    await expect(page.getByRole("button", { name: "AI Elements", pressed: true })).toBeVisible();
    await search.press("Escape");
    await expect(theme).toBeFocused();

    await trigger.click();
    await search.fill("dialog");
    await expect(results.getByRole("menuitem").first()).toHaveText("Dialog");
    await search.press("Enter");
    await expect(page).toHaveURL(/#components\/dialog$/u);
    await expect(search).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: "Dialog" })).toBeFocused();
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  await openExample("pagination");
  const links = page.getByRole("region", { name: "Basic", exact: true });
  await expect(links.getByRole("link", { name: "2" })).toHaveAttribute("href", "#");
  await expect(links.getByRole("link", { name: "2" })).toHaveAttribute("aria-current", "page");
  const buttons = page.getByRole("region", { name: "Buttons", exact: true });
  await expect(buttons.locator('button[type="button"]')).toHaveCount(5);
  await expect(buttons.getByRole("button", { name: "Go to previous page" })).toBeDisabled();
  await buttons.getByRole("button", { name: "Go to next page" }).press("Enter");
  await expect(buttons.getByRole("button", { name: "2" })).toHaveAttribute("aria-current", "page");
  await buttons.getByRole("button", { name: "3" }).press("Space");
  await expect(buttons.getByRole("button", { name: "Go to next page" })).toBeDisabled();

  await openExample("scroll-area");
  for (const direction of ["Vertical", "Horizontal"]) {
    const area = page.getByRole("region", { name: direction, exact: true });
    const viewport = area.locator('[data-slot="scroll-area-viewport"]');
    const track = area.locator('[data-slot="scroll-area-scrollbar"]');
    const thumb = track.locator('[data-slot="scroll-area-thumb"]');
    const vertical = direction === "Vertical";

    await viewport.hover();
    await expect(track).toHaveCSS("opacity", "0");
    assert.equal(
      await track.evaluate((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      }),
      false,
    );

    await viewport.press(vertical ? "ArrowDown" : "ArrowRight");
    await expect(track).toBeVisible();
    await expect(track).toBeHidden();

    await page.mouse.wheel(vertical ? 0 : 60, vertical ? 60 : 0);
    const thickness = vertical ? "width" : "height";
    await expect(thumb).toHaveCSS(thickness, "17px");
    await expect(thumb.locator("span")).toHaveCSS(thickness, "6px");
    // Start the drag inside the transparent part of the thumb.
    const grip = vertical ? { x: 2, y: 8 } : { x: 8, y: 2 };
    await thumb.hover({ position: grip });
    await expect(thumb.locator("span")).toHaveCSS(thickness, "10px");
    await expect(track).not.toHaveAttribute("data-scrolling");
    await expect(track).toHaveCSS("opacity", "1");

    const offset = () =>
      viewport.evaluate((el, isVertical) => (isVertical ? el.scrollTop : el.scrollLeft), vertical);
    const before = await offset();
    const start = await thumb.boundingBox();
    assert.ok(start);
    await page.mouse.down();
    await page.mouse.move(
      start.x + grip.x + (vertical ? -40 : 40),
      start.y + grip.y + (vertical ? 40 : -40),
    );
    await expect.poll(offset).toBeGreaterThan(before);
    await expect(track).not.toHaveAttribute("data-scrolling");
    await expect(track).toHaveCSS("opacity", "1");
    await page.mouse.up();
    await expect(track).toBeHidden();
  }

  await page.emulateMedia({ reducedMotion: "reduce" });
  const verticalArea = page.getByRole("region", { name: "Vertical", exact: true });
  const verticalTrack = verticalArea.locator('[data-slot="scroll-area-scrollbar"]');
  await verticalArea.locator('[data-slot="scroll-area-viewport"]').press("ArrowDown");
  await expect(verticalTrack).toBeVisible();
  assert.equal(await verticalTrack.evaluate((el) => getComputedStyle(el).transitionDuration), "0s");
  await expect(verticalTrack).toBeHidden();
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await openExample("combobox");
  const frameworkForm = page.getByRole("region", { name: "Form with Combobox", exact: true });
  await frameworkForm.getByRole("combobox", { name: "Framework", exact: true }).fill("Astro");
  await page.getByRole("option", { name: "Astro", exact: true }).click();
  await frameworkForm.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.locator("[data-sonner-toast]")).toHaveText(
    "You selected Astro as your framework.",
  );

  await openExample("questionnaire");
  const questionnaire = page.getByRole("region", { name: "Standalone", exact: true });
  await questionnaire.getByRole("radio", { name: /Both together/ }).check();
  await questionnaire.getByRole("button", { name: "Next", exact: true }).click();
  await questionnaire.getByRole("checkbox", { name: /Progress/ }).check();
  await questionnaire.getByRole("checkbox", { name: /Decisions/ }).check();
  await questionnaire.getByRole("button", { name: "Next", exact: true }).click();
  await questionnaire.getByRole("radio", { name: /This week/ }).check();
  await questionnaire.getByRole("button", { name: "Save answers", exact: true }).click();
  await expect(page.locator("[data-sonner-toast]")).toContainText(
    "Direction: both, Progress signals: progress, decisions, Timing: week",
  );

  console.log("Florets: checking toast feedback");
  for (const theme of ["dark", "light"]) {
    for (const width of [1200, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${base}example.html?component=sonner&theme=${theme}`);
      await page.getByRole("button", { name: "Success", exact: true }).click();
      await page.mouse.move(0, 0);
      const saved = page.locator("[data-sonner-toast]").filter({ hasText: "Settings saved" });
      await expect(saved).toBeVisible();
      await expect(saved.getByRole("button", { name: "Close toast" })).toHaveCount(0);
      const colors = await saved.evaluate((element) => {
        const icon = element.querySelector("[data-icon] svg");
        if (!icon) throw new Error("Success toast has no icon");
        return {
          icon: getComputedStyle(icon).color,
          text: getComputedStyle(element).color,
        };
      });
      assert.notEqual(colors.icon, colors.text);
      const bounds = await saved.boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
      await expect(saved).toHaveCount(0, { timeout: 6000 });
    }
  }

  await openExample("sonner");
  await page.clock.install();
  const notices = page.locator("[data-sonner-toast]");
  const success = page.getByRole("button", { name: "Success", exact: true });
  await success.click();
  await page.getByRole("button", { name: "Error", exact: true }).click();
  await page.getByRole("button", { name: "Archive chat", exact: true }).click();
  await page.mouse.move(0, 0);
  await expect(notices).toHaveCount(3);
  await expect(notices.last()).toHaveAttribute("data-expanded", "false");
  await notices.first().hover();
  await expect(notices.last()).toHaveAttribute("data-expanded", "true");
  await page.clock.runFor(6000);
  await expect(notices).toHaveCount(3);
  await page.mouse.move(0, 0);
  await page.clock.runFor(4500);
  await expect(notices).toHaveCount(0);

  await page.getByRole("button", { name: "Archive chat", exact: true }).click();
  await page.mouse.move(0, 0);
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await undo.focus();
  await page.clock.runFor(6000);
  await expect(undo).toBeFocused();
  await success.focus();
  await expect(success).toBeFocused();
  await page.clock.runFor(4500);
  await expect(notices).toHaveCount(0);

  await page.getByRole("button", { name: "Loading", exact: true }).click();
  await expect(notices).toHaveAttribute("data-type", "loading");
  await notices.hover();
  await page.clock.runFor(2000);
  await expect(notices).toHaveAttribute("data-type", "error");
  await page.mouse.move(0, 0);
  await page.clock.runFor(4500);
  await expect(notices).toHaveCount(0);

  await page.getByRole("button", { name: "Upload file", exact: true }).click();
  await page.mouse.move(0, 0);
  await page.clock.runFor(6000);
  await expect(notices).toHaveText(/Upload failed/);
  const retry = notices.getByRole("button", { name: "Retry", exact: true });
  await retry.focus();
  await success.focus();
  await page.clock.runFor(6000);
  await expect(retry).toBeVisible();
  await notices.getByRole("button", { name: "Close toast", exact: true }).click();
  await page.clock.runFor(500);
  await expect(notices).toHaveCount(0);
  await page.clock.resume();

  await openExample("dropdown-menu-search");
  for (const dark of [true, false]) {
    await page.evaluate(
      (enabled) => document.documentElement.classList.toggle("dark", enabled),
      dark,
    );
    for (const width of [1200, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const menuExamples = await page.locator('[data-slot="example"]').all();
      for (const example of menuExamples.slice(0, 2)) {
        const trigger = example.getByRole("button", { name: "Views", exact: true });
        await trigger.click();
        const menu = page.getByRole("dialog", { name: "Views", exact: true });
        const search = menu.getByRole("searchbox");
        await expect(search).toHaveAccessibleName(/Search/);
        await expect(search).toBeFocused();
        await expect(menu.getByRole("menuitem", { name: "Overview", exact: true })).toHaveAttribute(
          "data-highlighted",
          "",
        );
        await search.press("ArrowDown");
        await expect(
          menu.getByRole("menuitem", { name: "Browser Unavailable", exact: true }),
        ).toHaveAttribute("data-highlighted", "");
        await search.press("Enter");
        await expect(menu).toBeVisible();
        await search.press("ArrowDown");
        await expect(menu.getByRole("menuitem", { name: "Diffs", exact: true })).toHaveAttribute(
          "data-highlighted",
          "",
        );
        await expect(search).toBeFocused();
        await expect(menu.getByRole("menuitem", { name: "Diffs", exact: true })).not.toHaveCSS(
          "background-color",
          "rgba(0, 0, 0, 0)",
        );
        await assertSearchStaysVisible(menu, search);
        const selectedID = await menu
          .getByRole("menuitem", { name: "Diffs", exact: true })
          .getAttribute("id");
        await expect(search).toHaveAttribute("aria-activedescendant", selectedID ?? "");
        await search.fill("no such view");
        await expect(menu.getByRole("status")).toHaveText(/No matching (views|results)\./);
        await search.press("Enter");
        await expect(menu).toBeVisible();
        await search.fill("diffs");
        await search.press("Enter");
        await expect(menu).toHaveCount(0);
        await expect(trigger).toBeFocused();
        await trigger.click();
        await search.fill("browser");
        await expect(menu.getByRole("menuitem", { name: "Browser Unavailable" })).toBeDisabled();
        const bounds = await menu.boundingBox();
        assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
        await search.press("Escape");
        await expect(trigger).toBeFocused();
        await expect(menu).toHaveCount(0);
      }
      const actions = page.getByRole("button", { name: "Actions", exact: true });
      await actions.click();
      const actionsMenu = page.getByRole("dialog", { name: "Actions", exact: true });
      const actionsSearch = actionsMenu.getByRole("searchbox", { name: "Search actions" });
      await actionsSearch.fill("Show status");
      await actionsSearch.press("Enter");
      const status = actionsMenu.getByRole("menuitemcheckbox", {
        name: "Show status",
        exact: true,
      });
      await expect(status).toBeChecked();
      await expect(actionsSearch).toBeFocused();
      await actionsSearch.press("Enter");
      await expect(status).not.toBeChecked();
      await actionsSearch.fill("Comfortable");
      await actionsSearch.press("Enter");
      await expect(
        actionsMenu.getByRole("menuitemradio", { name: "Comfortable", exact: true }),
      ).toBeChecked();
      await actionsSearch.fill("More views");
      await actionsSearch.press("ArrowRight");
      const nested = page.getByRole("dialog", { name: "More views", exact: true });
      const nestedSearch = nested.getByRole("searchbox", { name: "Search more views" });
      await expect(nestedSearch).toBeFocused();
      await nestedSearch.fill("History");
      await nestedSearch.press("Escape");
      await expect(nested).toHaveCount(0);
      await expect(actionsSearch).toBeFocused();
      await actionsSearch.press("Escape");
      await expect(actionsMenu).toHaveCount(0);
      await expect(actions).toBeFocused();
    }
  }

  await openExample("settings-group");
  for (const dark of [true, false]) {
    await page.evaluate(
      (enabled) => document.documentElement.classList.toggle("dark", enabled),
      dark,
    );
    for (const width of [1200, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const example of await page.locator('[data-slot="example"]').all()) {
        const project = example.getByLabel("Project", { exact: true });
        await project.selectOption("long");
        await expect(project).toHaveAccessibleDescription("The project this review works in");
        const row = project.locator('xpath=ancestor::*[@data-slot="field"]');
        const controlBox = await project.boundingBox();
        const rowBox = await row.boundingBox();
        assert.ok(controlBox && rowBox);
        assert.ok(
          controlBox.x >= rowBox.x && controlBox.x + controlBox.width <= rowBox.x + rowBox.width,
        );
        const toggle = example.getByRole("switch");
        await toggle.focus();
        const checked = await toggle.isChecked();
        await toggle.press("Space");
        assert.notEqual(await toggle.isChecked(), checked);
        const instructions = example.getByLabel("Instructions", { exact: true });
        await expect(instructions).toHaveAccessibleDescription("What to include in each review");
        await instructions.fill("A keyboard-editable review");
        await instructions.press("Tab");
        await expect(example.getByRole("combobox", { name: "Output format" })).toBeFocused();
      }
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      );
    }
  }

  console.log("Florets: checking editable text");
  for (const theme of ["dark", "light"]) {
    await page.goto(`${base}example.html?component=editable-text&theme=${theme}`, {
      waitUntil: "domcontentloaded",
    });
    const title = page.getByRole("textbox", { name: "Title", exact: true });
    await title.focus();
    await title.fill("A new title");
    await title.press("Tab");
    const description = page.getByRole("textbox", { name: "Description", exact: true });
    await expect(description).toBeFocused();
    await description.fill("First line\nSecond line");
    await expect(description).toHaveValue("First line\nSecond line");
    await expect(page.getByRole("textbox", { name: "Disabled title", exact: true })).toBeDisabled();
  }

  const files = await readdir(new URL("../florets/docs/src/examples/components/", import.meta.url));
  for (const file of files.filter((name) => name.endsWith(".tsx"))) {
    await openExample(file.slice(0, -4));
  }

  console.log(`Florets: ${files.length} component collections rendered.`);

  await openExample("dropdown-menu");
  const menuTrigger = page
    .getByRole("region", { name: "Basic", exact: true })
    .getByRole("button", { name: "Open", exact: true });
  await menuTrigger.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Profile", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menuitem", { name: "Billing", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menuTrigger).toBeFocused();
  await expect(page.getByRole("menu")).toHaveCount(0);

  await openExample("dialog");
  const dialogTrigger = page.getByRole("button", { name: "Edit Profile", exact: true });
  await dialogTrigger.click();
  const dialog = page.getByRole("dialog", { name: "Edit profile", exact: true });
  await expect(dialog.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(dialogTrigger).toBeFocused();

  await openExample("select");
  const select = page.getByRole("region", { name: "Basic", exact: true }).getByRole("combobox");
  await select.click();
  await page.getByRole("option", { name: "Banana", exact: true }).click();
  await expect(select.locator('[data-slot="select-value"]')).toHaveText("Banana");
  await expect(select).toBeFocused();

  await openExample("checkbox");
  const checkbox = page.getByRole("region", { name: "Basic", exact: true }).getByRole("checkbox");
  await checkbox.press("Space");
  await expect(checkbox).toBeChecked();
  await checkbox.press("Space");
  await expect(checkbox).not.toBeChecked();

  await openExample("tabs");
  const tabs = page.getByRole("region", { name: "Basic", exact: true });
  await tabs.getByRole("tab", { name: "Home", exact: true }).press("ArrowRight");
  await expect(tabs.getByRole("tab", { name: "Settings", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(tabs.getByRole("tab", { name: "Settings", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  await openExample("sheet");
  await page.setViewportSize({ width: 390, height: 844 });
  const sheetTrigger = page
    .getByRole("region", { name: "With Form", exact: true })
    .getByRole("button", { name: "Open", exact: true });
  await sheetTrigger.click();
  await expect(page.getByRole("dialog", { name: "Edit profile", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheetTrigger).toBeFocused();

  await openExample("drawer");
  await page.getByRole("button", { name: "Header and Footer", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Edit profile", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  assert.deepEqual(errors, []);
  console.log(
    "Florets: all component collections render; menu, dialog, select, checkbox, tabs, sheet, and drawer interactions passed.",
  );
} finally {
  await browser.close();
  await server.close();
}
