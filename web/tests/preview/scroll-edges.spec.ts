import { expect, test } from "./fixtures.ts";

const base = process.env.FLORA_PREVIEW_URL ?? "http://127.0.0.1:5199";

for (const width of [1000, 390]) {
  test(`content fades follow overflow and clear after resizing at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 560 });
    await page.goto(`${base}/#settings/chats`);
    await page.getByRole("button", { name: "Hide controls", exact: true }).click();
    await page.getByRole("button", { name: "Advanced", exact: true }).click();
    const viewport = page.locator("#main-content .florets-scroll-fade");
    const edges = () =>
      viewport.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          top: Number(style.getPropertyValue("--scroll-fade-t").replace("px", "")),
          bottom: Number(style.getPropertyValue("--scroll-fade-b").replace("px", "")),
        };
      });

    await viewport.evaluate((element) => {
      element.scrollTop = 0;
    });
    await expect.poll(() => edges().then((value) => value.top)).toBe(0);
    await expect.poll(() => edges().then((value) => value.bottom)).toBeGreaterThan(0);
    await viewport.evaluate((element) => {
      element.scrollTop = (element.scrollHeight - element.clientHeight) / 2;
    });
    await expect.poll(() => edges().then((value) => value.top)).toBeGreaterThan(0);
    await expect.poll(() => edges().then((value) => value.bottom)).toBeGreaterThan(0);
    await viewport.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect.poll(() => edges().then((value) => value.bottom)).toBe(0);

    await page.setViewportSize({ width, height: 2000 });
    await expect.poll(edges).toEqual({ top: 0, bottom: 0 });
    await page.setViewportSize({ width, height: 560 });
    await expect.poll(() => edges().then((value) => value.bottom)).toBeGreaterThan(0);

    await viewport.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect.poll(() => edges().then((value) => value.top)).toBeGreaterThan(0);
    await page.goto(`${base}/#projects/preview/environment`);
    await expect(page.getByRole("button", { name: "Add variable", exact: true })).toBeVisible();
    await expect.poll(edges).toEqual({ top: 0, bottom: 0 });
  });

  test(`environment dialog keeps actions outside the scrolling content at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 560 });
    await page.goto(`${base}/#projects/preview/environment`);
    await page.getByRole("button", { name: "Hide controls", exact: true }).click();
    await page.getByRole("button", { name: "Add variable", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Add another variable", exact: true }).click();
    const viewport = dialog.locator('[data-slot="scroll-area-viewport"]');
    const title = dialog.getByRole("heading", { name: "Add environment variables" });
    const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
    const titleBounds = await title.boundingBox();
    const cancelBounds = await cancel.boundingBox();
    await viewport.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    await expect(cancel).toBeInViewport();
    expect(await title.boundingBox()).toEqual(titleBounds);
    expect(await cancel.boundingBox()).toEqual(cancelBounds);
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(560);
    await expect(viewport).toHaveCSS("--scroll-fade-b", "0px");
    await cancel.click();
    await expect(page.getByRole("button", { name: "Add variable", exact: true })).toBeFocused();
  });
}

test("filtering a scrolled collection removes fades when the results fit", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 460 });
  await page.goto(`${base}/#chats`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const viewport = page.locator("#main-content .florets-scroll-fade");
  await viewport.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await page.getByRole("button", { name: /^Working / }).click();
  await expect
    .poll(() =>
      viewport.evaluate((element) => {
        const style = getComputedStyle(element);
        return [
          style.getPropertyValue("--scroll-fade-t"),
          style.getPropertyValue("--scroll-fade-b"),
        ];
      }),
    )
    .toEqual(["0px", "0px"]);
});
