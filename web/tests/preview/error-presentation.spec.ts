import { statusSchema } from "../../src/auth-schemas";
import { feedSchema } from "../../src/chat-schemas";
import { expect, test } from "./fixtures.ts";

const base = process.env.FLORA_PREVIEW_URL ?? "http://127.0.0.1:5199";

test("logout errors persist, retry in place, and clear after success", async ({ page }) => {
  let attempts = 0;
  let authenticated = true;
  await page.route("**/api/auth/logout", async (route) => {
    attempts++;
    if (attempts < 3) {
      await route.fulfill({ status: 503, json: { error: "Service unavailable" } });
    } else {
      authenticated = false;
      await route.fulfill({ json: { authenticated: false } });
    }
  });
  await page.route("**/api/auth/status", async (route) => {
    const response = await route.fetch();
    const body = statusSchema.parse(await response.json());
    await route.fulfill({ response, json: { ...body, authenticated } });
  });
  await page.goto(`${base}/#pulls`);
  await page.getByRole("button", { name: "Workspace menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Log out", exact: true }).click();
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Couldn’t log out" });
  await expect(toast).toBeVisible();
  await expect(page.getByRole("menu", { name: "Workspace menu" })).toHaveCount(0);
  await expect(page.locator('[data-slot="page-canvas"]')).not.toContainText("Couldn’t log out");
  // The error must outlive the toaster's normal four-second timeout.
  await page.waitForTimeout(4500);
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Retry", exact: true }).click();
  await expect.poll(() => attempts).toBe(2);
  await expect(toast).toHaveCount(1);
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Retry", exact: true }).click();
  await expect.poll(() => attempts).toBe(3);
  await expect(toast).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Workspace menu", exact: true })).toHaveCount(0);
});

for (const width of [1280, 390]) {
  for (const theme of ["dark", "light"]) {
    test(`connection status preserves layout in ${theme} at ${width}px`, async ({ page }) => {
      let offline = false;
      await page.setViewportSize({ width, height: 844 });
      await page.route("**/api/notifications*", async (route) => {
        await (offline
          ? route.fulfill({ status: 503, json: { error: "Unavailable" } })
          : route.continue());
      });
      await page.goto(`${base}/#pulls`);
      await page.getByRole("button", { name: "Hide controls", exact: true }).click();
      await page.evaluate((value) => {
        document.documentElement.classList.toggle("dark", value === "dark");
      }, theme);
      await expect(
        page.getByRole("list", { name: "Ready for review pull requests" }),
      ).toBeVisible();
      const canvas = page.locator('[data-slot="page-canvas"]');
      const heading = page.getByRole("heading", { name: "Pull requests", exact: true });
      const initialCanvas = await canvas.boundingBox();
      const initialHeading = await heading.boundingBox();
      offline = true;
      const status = page.getByRole("status", { name: "Connection status" });
      await expect(status).toContainText("Live updates unavailable");
      expect(await canvas.boundingBox()).toEqual(initialCanvas);
      expect(await heading.boundingBox()).toEqual(initialHeading);
      await expect(canvas).not.toContainText("Live updates unavailable");
      await expect(
        page.getByRole("list", { name: "Ready for review pull requests" }),
      ).toBeVisible();
      const menu = page.getByRole("button", { name: "Menu", exact: true });
      await expect(menu).not.toHaveAttribute("aria-describedby");
      const indicator = page.getByRole("img", { name: "Live updates unavailable", exact: true });
      await expect(indicator).toBeVisible();
      await expect(indicator).toHaveCount(1);
      expect(await indicator.evaluate((node) => node.tagName)).toBe("SPAN");
      const beforeIndicator =
        width === 1280 ? page.getByRole("link", { name: "Flora home", exact: true }) : menu;
      await beforeIndicator.press("Tab");
      await expect(indicator).toBeFocused();
      await expect(page.locator('[data-slot="tooltip-content"]')).toHaveText(
        "Live updates unavailable",
      );
      await indicator.press("Escape");
      await expect(page.locator('[data-slot="tooltip-content"]')).toHaveCount(0);
      if (width === 390) await menu.click();
      const workspace = page.getByRole("button", { name: "Workspace menu", exact: true });
      await expect(workspace).toHaveText("Flora");
      await expect(workspace).not.toHaveAttribute("aria-describedby");
      await expect(indicator).toBeVisible();
      await expect(indicator).toHaveCount(1);
      if (width === 1280) {
        await menu.click();
        await expect(menu).toHaveAttribute("aria-expanded", "false");
        await expect(indicator).toBeVisible();
        await expect
          .poll(async () => {
            const bounds = await menu.boundingBox();
            return bounds?.x;
          })
          .toBe(20);
        const collapsedHeading = await heading.boundingBox();
        const collapsedCanvas = await canvas.boundingBox();
        offline = false;
        await expect(status).toBeEmpty();
        await expect(indicator).toHaveCount(0);
        expect(await heading.boundingBox()).toEqual(collapsedHeading);
        expect(await canvas.boundingBox()).toEqual(collapsedCanvas);
        offline = true;
        await expect(indicator).toBeVisible();
        await menu.click();
      }
      await page.getByRole("link", { name: "All chats", exact: true }).click();
      await expect(status).toContainText("Reconnecting…");
      await page.goto(`${base}/#chats/new`);
      await expect(status).toContainText("Live updates unavailable");
      offline = false;
      await expect(status).toBeEmpty();
      await expect(menu).not.toHaveAttribute("aria-describedby");
      if (width === 390) await menu.click();
      await expect(workspace).toHaveText("Flora");
    });
  }
}

test("a brief polling failure does not flash connection status", async ({ page }) => {
  let failNext = false;
  let failed = false;
  await page.route("**/api/notifications*", async (route) => {
    if (failNext) {
      failNext = false;
      failed = true;
      await route.fulfill({ status: 503, json: { error: "Unavailable" } });
      return;
    }
    await route.continue();
  });
  await page.goto(`${base}/#pulls`);
  await expect(page.getByRole("list", { name: "Ready for review pull requests" })).toBeVisible();
  failNext = true;
  await expect.poll(() => failed).toBe(true);
  // Allow the three-second grace period to elapse after the successful next poll.
  await page.waitForTimeout(3500);
  await expect(page.getByRole("status", { name: "Connection status" })).toBeEmpty();
});

test("a failed first load offers retry without claiming there are no pull requests", async ({
  page,
}) => {
  let offline = true;
  await page.route("**/api/notifications*", async (route) => {
    await (offline
      ? route.fulfill({ status: 503, json: { error: "Unavailable" } })
      : route.continue());
  });
  await page.goto(`${base}/#pulls`);
  await expect(page.getByText("Couldn’t load pull requests", { exact: true })).toBeVisible();
  await expect(page.getByText("No linked pull requests yet.", { exact: true })).toHaveCount(0);
  offline = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByRole("list", { name: "Ready for review pull requests" })).toBeVisible();
  await expect(page.getByText("Couldn’t load pull requests", { exact: true })).toHaveCount(0);
});

for (const width of [1280, 390]) {
  for (const theme of ["dark", "light"]) {
    test(`PR notices identify affected chats and wrap in ${theme} at ${width}px`, async ({
      page,
    }) => {
      let multiple = false;
      let refresh = false;
      let empty = false;
      let recovered = false;
      let affectedID = "";
      await page.setViewportSize({ width, height: 844 });
      await page.route("**/api/notifications*", async (route) => {
        const response = await route.fetch();
        const feed = feedSchema.parse(await response.json());
        const affected = feed.chats
          .filter((chat) => (chat.pulls?.items.length ?? 0) > 0)
          .slice(0, multiple ? 2 : 1);
        affectedID = affected[0]?.PublicID ?? "";
        if (empty) {
          for (const chat of feed.chats) {
            if (chat.pulls) chat.pulls.items = [];
          }
        }
        if (!recovered) {
          for (const chat of affected) {
            if (!chat.pulls) continue;
            chat.Title =
              "Keep the shopping cart and all saved product selections after signing in on another device";
            chat.pulls.error = "Diagnostic text must not determine the displayed failure kind";
            chat.pulls.errorKind = refresh ? "refresh" : "load";
          }
        }
        await route.fulfill({ response, json: feed });
      });
      await page.goto(`${base}/#pulls`);
      await page.getByRole("button", { name: "Hide controls", exact: true }).click();
      await page.evaluate((value) => {
        document.documentElement.classList.toggle("dark", value === "dark");
      }, theme);
      const notice = page
        .locator('[data-slot="alert"]')
        .filter({ hasText: "Couldn’t load pull requests for" });
      await expect(notice).toBeVisible();
      const link = notice.getByRole("link", { name: "Open chat", exact: true });
      await expect(link).toHaveAttribute("href", `#chats/${affectedID}`);
      await link.focus();
      await expect(link).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await expect(notice).not.toContainText("Diagnostic text");
      refresh = true;
      await expect(
        page.getByText(`Couldn’t refresh pull request statuses for ${affectedID}`, { exact: true }),
      ).toBeVisible();
      multiple = true;
      const disclosure = page.getByRole("button", { name: "View affected chats (2)", exact: true });
      await expect(disclosure).toBeVisible();
      await disclosure.press("Enter");
      await expect(disclosure).toHaveAttribute("aria-expanded", "true");
      await expect(page.locator('[data-slot="alert"] ul li')).toHaveCount(2);
      await disclosure.press("Enter");
      await expect(disclosure).toHaveAttribute("aria-expanded", "false");
      empty = true;
      await expect(page.getByRole("list", { name: "Ready for review pull requests" })).toHaveCount(
        0,
      );
      await expect(page.getByText("No linked pull requests yet.", { exact: true })).toHaveCount(0);
      recovered = true;
      await expect(page.locator('[data-slot="alert"]')).toHaveCount(0);
      await expect(page.getByText("No linked pull requests yet.", { exact: true })).toBeVisible();
    });
  }
}
