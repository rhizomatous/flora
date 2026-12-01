import { projectSchema } from "../../src/project-schemas";
import { expect, publicChatID, test } from "./fixtures.ts";

const base = process.env.FLORA_PREVIEW_URL ?? "http://127.0.0.1:5199";

for (const width of [1440, 390]) {
  for (const theme of ["dark", "light"]) {
    test(`page titles stay above the canvas in ${theme} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 640 });
      await page.route("**/api/mcps", async (route) => {
        await route.fulfill({ json: [] });
      });
      const projectTitle =
        "Customer experience and accessibility improvements across all storefronts";
      await page.route("**/api/projects/preview", async (route) => {
        const response = await route.fetch();
        const project = projectSchema.parse(await response.json());
        await route.fulfill({ response, json: { ...project, name: projectTitle } });
      });
      await page.goto(`${base}/#chats`);
      await page.getByRole("button", { name: "Hide controls", exact: true }).click();
      await page.evaluate((value) => {
        document.documentElement.classList.toggle("dark", value === "dark");
      }, theme);
      const main = page.locator("#main-content");
      const header = main.locator(":scope > header");
      const canvas = main.locator(':scope > [data-slot="page-canvas"]');
      for (const route of [
        "chats",
        "pulls",
        "models",
        "connections",
        "connections/github",
        "mcps",
        "mcps/new",
        "automations",
        "automations/new",
        "settings",
        "usage",
        "projects",
        "projects/preview",
      ]) {
        await page.goto(`${base}/#${route}`);
        await expect(header.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(header.getByRole("heading", { level: 1 })).toHaveCSS("font-weight", "400");
        await expect(header.getByRole("heading", { level: 1 })).toHaveCSS("font-size", "14px");
        await expect(canvas.getByRole("heading", { level: 1 })).toHaveCount(0);
        if (route === "projects/preview") {
          await expect(header.getByRole("heading", { level: 1 })).toHaveText(projectTitle);
        }
        const top = await header.boundingBox();
        const body = await canvas.boundingBox();
        if (!top || !body) throw new Error("Missing page surfaces");
        expect(body.y).toBe(top.y + top.height);
        expect(body.y + body.height).toBeLessThanOrEqual(640);
        expect(
          await canvas.evaluate((element) => getComputedStyle(element).backgroundColor),
        ).not.toBe(await main.evaluate((element) => getComputedStyle(element).backgroundColor));
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(640);
      }
      await page.goto(`${base}/#chats/${await publicChatID(page, "pagination")}`);
      const chatHeader = main.locator(".chat-header");
      const chatCanvas = main.locator('[data-slot="page-canvas"]');
      const conversation = main.locator(".chat-main-pane");
      await expect(chatHeader).toBeVisible();
      expect(
        await chatHeader.evaluate((element) => element.closest('[data-slot="page-canvas"]')),
      ).toBeNull();
      await expect(chatCanvas).toHaveCount(1);
      await expect(conversation.getByLabel("Follow-up", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Open side panel", exact: true }).click();
      const side = page.getByRole("complementary", { name: "Side panel" });
      await expect(chatCanvas).toHaveCount(1);
      const surface = await chatCanvas.boundingBox();
      const split = await main.locator(".chat-split").boundingBox();
      const topbar = await side.locator(".florets-topbar").boundingBox();
      if (!surface || !split || !topbar) throw new Error("Missing shared chat canvas");
      expect(surface.x).toBe(split.x);
      expect(surface.width).toBe(split.width);
      expect(surface.y).toBe(topbar.y + topbar.height);
      expect(surface.y + surface.height).toBe(split.y + split.height);
      if (width > 900) {
        await expect(conversation.locator(".chat-pane-content")).toHaveCSS(
          "border-top-right-radius",
          "0px",
        );
        await expect(side.locator(".chat-pane-content")).toHaveCSS("border-top-left-radius", "0px");
      }
      expect(
        await side
          .getByRole("tab", { name: "Overview", exact: true })
          .evaluate((element) => element.closest('[data-slot="page-canvas"]')),
      ).toBeNull();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });
  }
}
