import { feedSchema } from "../../src/chat-schemas";
import { expect, test } from "./fixtures.ts";

test("startup keeps the login layout hidden until the workspace loads", async ({ page }) => {
  const session = Promise.withResolvers<boolean>();
  const settings = Promise.withResolvers<boolean>();
  await page.route("**/api/auth/status", async (route) => {
    await session.promise;
    await route.continue();
  });
  await page.route("**/api/settings", async (route) => {
    await settings.promise;
    await route.continue();
  });

  await page.goto("/#pulls");
  const loading = page.getByRole("progressbar", { name: "Loading Flora" });
  await expect(loading).toBeVisible();
  await expect(loading).not.toHaveAttribute("aria-valuenow");
  await expect(page.getByRole("main").getByText("Flora", { exact: true })).toBeVisible();
  await expect(page.locator(".welcome-layout")).toHaveCount(0);

  const loadingSettings = page.waitForRequest("**/api/settings");
  session.resolve(true);
  await loadingSettings;
  await expect(loading).toBeVisible();
  await expect(page.locator(".welcome-layout")).toHaveCount(0);

  settings.resolve(true);
  await expect(page.getByRole("heading", { name: "Pull requests", exact: true })).toBeVisible();
});

test("a failed startup offers retry without showing login", async ({ page }) => {
  await page.route("**/api/onboarding", async (route) => {
    await route.fulfill({ status: 503, json: { error: "Service unavailable" } });
  });
  await page.goto("/#pulls");
  await expect(page.getByRole("alert")).toHaveText("Service unavailable");
  await expect(page.getByRole("progressbar", { name: "Loading Flora" })).toHaveCount(0);
  await expect(page.locator(".welcome-layout")).toHaveCount(0);

  await page.unroute("**/api/onboarding");
  await page.getByRole("button", { name: "Retry loading Flora" }).click();
  await expect(page.getByRole("heading", { name: "Pull requests", exact: true })).toBeVisible();
});

for (const width of [1280, 390]) {
  test(`chat navigation loads, fails, and recovers at ${width}px`, async ({ page }) => {
    const { promise: pending, resolve: release } = Promise.withResolvers<boolean>();
    let offline = true;
    await page.setViewportSize({ width, height: 844 });
    await page.route("**/api/notifications*", async (route) => {
      await pending;
      await (offline
        ? route.fulfill({ status: 503, json: { error: "Unavailable" } })
        : route.continue());
    });
    await page.route("**/api/folders", async (route) => {
      await pending;
      await (offline
        ? route.fulfill({ status: 503, json: { error: "Unavailable" } })
        : route.continue());
    });
    await page.goto("/#chats");
    await page.getByRole("button", { name: "Hide controls", exact: true }).click();
    await page.evaluate(
      (dark) => document.documentElement.classList.toggle("dark", dark),
      width === 1280,
    );
    const results = page.getByRole("region", { name: "Chats", exact: true }).last();
    await expect(results.getByRole("status", { name: "Loading chats" })).toBeVisible();
    await expect(results.getByRole("group", { name: "Chat state", exact: true })).not.toContainText(
      "0",
    );
    if (width === 390) await page.getByRole("button", { name: "Menu", exact: true }).click();
    const navigation = page.locator(".sidebar-chats");
    await expect(navigation.getByRole("status", { name: "Loading chats" })).toBeVisible();
    await expect(navigation.locator('[data-slot="sidebar-menu-skeleton"]')).toHaveCount(4);
    await expect(navigation.locator(".florets-navigation-count")).toHaveCount(0);
    release(true);
    await expect(navigation.getByText("Couldn’t load chats", { exact: true })).toBeVisible();
    await expect(navigation.getByRole("status", { name: "Loading chats" })).toHaveCount(0);
    await expect(navigation).not.toContainText("Folders unavailable");
    const workspace = page.getByRole("button", { name: "Workspace menu", exact: true });
    await expect(
      page.getByRole("img", { name: "Live updates unavailable", exact: true }),
    ).toBeVisible();
    await expect(workspace).toHaveText("Flora");
    offline = false;
    await expect(navigation.getByRole("link", { name: "Flora 5", exact: true })).toBeVisible();
    await expect(navigation.getByText("Couldn’t load chats", { exact: true })).toHaveCount(0);
    await expect(workspace).toHaveText("Flora");
    if (width === 390) {
      await page.getByRole("button", { name: "Toggle Sidebar", exact: true }).click();
    }
    await expect(results.getByRole("status", { name: "Loading chats" })).toHaveCount(0);
    await expect(results.getByRole("group", { name: "Chat state", exact: true })).toContainText(
      "9",
    );
    await expect(results.getByText("Couldn’t load chats", { exact: true })).toHaveCount(0);
  });
}

test("cached folders and chats survive an outage with one background status", async ({ page }) => {
  let foldersOffline = false;
  let feedOffline = false;
  await page.route("**/api/folders", async (route) => {
    await (foldersOffline
      ? route.fulfill({ status: 503, json: { error: "Unavailable" } })
      : route.fulfill({ json: [{ id: "saved", name: "Saved folder", revision: 0 }] }));
  });
  await page.route("**/api/notifications*", async (route) => {
    if (feedOffline) return route.fulfill({ status: 503, json: { error: "Unavailable" } });
    const response = await route.fetch();
    const feed = feedSchema.parse(await response.json());
    const chat = feed.chats[0];
    if (!chat) throw new Error("The preview must contain a chat");
    chat.FolderID = "saved";
    await route.fulfill({ response, json: feed });
  });
  await page.goto("/#chats");
  const navigation = page.locator(".sidebar-chats");
  const folder = navigation.getByRole("region", { name: "Saved folder", exact: true });
  await expect(folder.getByRole("listitem")).toHaveCount(1);
  const original = await folder.innerText();
  const workspace = page.getByRole("button", { name: "Workspace menu", exact: true });
  foldersOffline = true;
  await expect(
    page.getByRole("img", { name: "Folder updates unavailable", exact: true }),
  ).toBeVisible();
  await expect(folder).toHaveText(original, { useInnerText: true });
  await expect(navigation).not.toContainText("unavailable");
  await expect(page.locator('[data-slot="page-canvas"]')).not.toContainText("unavailable");
  feedOffline = true;
  await expect(
    page.getByRole("img", { name: "Live updates unavailable", exact: true }),
  ).toBeVisible();
  await expect(workspace).toHaveText("Flora");
  await expect(folder).toHaveText(original, { useInnerText: true });
  await expect(page.getByText("Folder updates unavailable", { exact: true })).toHaveCount(0);
  foldersOffline = false;
  feedOffline = false;
  await expect(page.getByRole("status", { name: "Connection status" })).toBeEmpty();
  await expect(workspace).toHaveText("Flora");
});

test("missing folders leave chats accessible and recover without a folder retry control", async ({
  page,
}) => {
  let offline = true;
  await page.route("**/api/folders", async (route) => {
    await (offline
      ? route.fulfill({ status: 503, json: { error: "Unavailable" } })
      : route.continue());
  });
  await page.goto("/#chats");
  const navigation = page.locator(".sidebar-chats");
  await expect(navigation.getByRole("link", { name: "Flora 5", exact: true })).toBeVisible();
  const workspace = page.getByRole("button", { name: "Workspace menu", exact: true });
  await expect(page.getByRole("img", { name: "Folders unavailable", exact: true })).toBeVisible();
  await expect(navigation).not.toContainText("unavailable");
  await expect(page.getByRole("button", { name: /Retry folders/ })).toHaveCount(0);
  offline = false;
  await expect(page.getByRole("status", { name: "Connection status" })).toBeEmpty();
  await expect(workspace).toHaveText("Flora");
});
