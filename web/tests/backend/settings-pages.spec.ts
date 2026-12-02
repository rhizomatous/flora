import { test, expect } from "../fixtures.ts";
import { logIn, openSettings, pageErrors } from "../helpers.ts";
import { settingsSchema } from "../../src/settings-schemas";

test.use({ scenario: "settings" });

test("settings pages preserve concurrent edits, units, and failed drafts", async ({ page, backend }) => {
  const errors = pageErrors(page);
  await logIn(page);
  await openSettings(page);
  await page.getByRole("link", { name: "Chat defaults", exact: true }).click();
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  await expect(page.getByLabel("Memory per chat", { exact: true })).toHaveValue("8");
  await expect(page.getByLabel("Memory per chat unit", { exact: true })).toHaveValue("1073741824");
  await expect(page.getByLabel("Setup timeout", { exact: true })).toHaveValue("10");
  await page.getByLabel("CPUs per chat", { exact: true }).fill("3.5");
  await page.getByLabel("Memory per chat unit", { exact: true }).selectOption("1048576");
  await expect(page.getByLabel("Memory per chat", { exact: true })).toHaveValue("8192");
  await page.getByLabel("Setup timeout", { exact: true }).fill("2.5");
  const other = await page.context().newPage();
  await other.goto(`${backend.url}/#settings/chats`);
  await other.getByLabel("Git author name", { exact: true }).fill("Changed in another tab");
  await other.getByRole("button", { name: "Save", exact: true }).click();
  await expect(other.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await other.close();
  await page.route("**/api/settings/preferences", (route) => route.fulfill({
    status: 500, contentType: "application/json", body: JSON.stringify({ error: "Storage unavailable. Try again." }),
  }));
  await save.click();
  await expect(page.getByRole("alert")).toContainText("Storage unavailable");
  await expect(page.getByLabel("CPUs per chat", { exact: true })).toHaveValue("3.5");
  await expect(save).toBeEnabled();
  await page.unroute("**/api/settings/preferences");
  await save.click();
  await expect(save).toBeDisabled();
  const response = await page.request.get("/api/settings");
  const saved = settingsSchema.parse(await response.json()).preferences;
  expect(saved).toMatchObject({ cpus: 3.5, memoryBytes: 8 * 1024 ** 3, setupSeconds: 150, authorName: "Changed in another tab", messageBytes: 128 * 1024, inlineDiffBytes: 1024 ** 2 });
  await expect(page.getByLabel("Git author name", { exact: true })).toHaveValue("Changed in another tab");
  await page.getByRole("button", { name: "Advanced", exact: true }).click();
  await page.getByLabel("Processes per chat", { exact: true }).fill("1024");
  await page.getByRole("button", { name: "Advanced", exact: true }).click();
  await save.click();
  await expect(save).toBeDisabled();
  await page.getByRole("button", { name: "Advanced", exact: true }).click();
  await expect(page.getByLabel("Processes per chat", { exact: true })).toHaveValue("1024");
  await page.goto("/#settings/security");
  await expect(page.getByLabel("Session duration", { exact: true })).toHaveValue("7");
  await page.getByLabel("Session duration", { exact: true }).fill("0");
  await save.click();
  await expect(page.getByLabel("Session duration", { exact: true })).toBeFocused();
  await page.getByLabel("Session duration", { exact: true }).fill("2");
  await save.click();
  await expect(save).toBeDisabled();
  await page.reload();
  await expect(page.getByLabel("Session duration", { exact: true })).toHaveValue("2");
  expect(errors).toEqual([]);
});

test("focused settings pages fit both themes and viewport sizes", async ({ page }, testInfo) => {
  await logIn(page);
  const destinations = [
    ["settings", "Settings"], ["settings/general", "General"], ["settings/security", "Security"],
    ["settings/chats", "Chat defaults"], ["settings/environment", "Environment variables"], ["settings/system", "System"],
  ] as const;
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 900 });
    for (const theme of ["dark", "light"]) {
      await page.evaluate((dark) => { document.documentElement.classList.toggle("dark", dark); }, theme === "dark");
      for (const [path, title] of destinations) {
        await page.goto(`/#${path}`);
        const heading = page.getByRole("heading", { name: title, exact: true, level: 1 });
        await expect(heading).toBeFocused();
        await expect(page.getByText("Loading passkeys…", { exact: true })).toHaveCount(0);
        await expect(page.getByText("Loading environment variables…", { exact: true })).toHaveCount(0);
        if (path !== "settings") await expect(page.getByRole("navigation", { name: "Page breadcrumb", exact: true }).getByRole("link", { name: "Settings", exact: true })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        expect(await page.locator("#main-content").evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
        await expect(page.getByText("Inline diff threshold", { exact: false })).toHaveCount(0);
        await expect(page.getByText("Maximum message text", { exact: false })).toHaveCount(0);
        await expect(page.getByText("Account recovery", { exact: true })).toHaveCount(0);
        if (path === "settings/chats") {
          const x = await page.getByRole("heading", { name: "Resources", exact: true }).evaluate((node) => node.getBoundingClientRect().x);
          for (const label of ["Git author", "CPUs per chat", "Memory per chat"]) {
            const element = label === "Git author" ? page.getByRole("heading", { name: label, exact: true }) : page.locator("label").filter({ hasText: label });
            expect(Math.abs(await element.evaluate((node) => node.getBoundingClientRect().x) - x)).toBeLessThanOrEqual(1);
          }
          await expect(page.getByRole("button", { name: "Save", exact: true })).toBeInViewport();
        }
        await page.screenshot({ animations: "disabled", path: testInfo.outputPath(`${path.replaceAll("/", "-")}-${width}-${theme}.png`) });
      }
    }
  }
});

test("recovery help is available before signing in", async ({ page }, testInfo) => {
  await page.goto("/");
  const recovery = page.getByRole("link", { name: "Recover account", exact: true });
  await expect(recovery).toHaveAttribute("href", "https://github.com/rhizomatous/flora#account-recovery");
  await expect(page.getByText("-recover-account", { exact: true })).toHaveCount(0);
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 812 });
    for (const theme of ["dark", "light"]) {
      await page.evaluate((dark) => { document.documentElement.classList.toggle("dark", dark); }, theme === "dark");
      await recovery.focus();
      await expect(recovery).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ animations: "disabled", path: testInfo.outputPath(`recovery-link-${width}-${theme}.png`) });
    }
  }
});
