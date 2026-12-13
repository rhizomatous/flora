import { test, expect, publicChatID } from "./fixtures.ts";

test("sidebar searches, collapses projects, and preserves navigation on narrow screens", async ({
  page,
}) => {
  await page.goto(`/#chats/${await publicChatID(page, "pagination")}`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Main", exact: true });
  const target = nav.getByRole("link", { name: /Fix duplicate notes between pages/ });
  await expect(target).toHaveAttribute("aria-current", "page");
  await nav.getByRole("button", { name: "Search chats", exact: true }).click();
  const search = nav.getByRole("textbox", { name: "Search chats", exact: true });
  await expect(search).toBeFocused();
  await search.fill("duplicate");
  await expect(target).toBeVisible();
  await expect(nav.getByRole("link", { name: /Keep the cart/ })).toHaveCount(0);
  await search.fill("no-matching-chat");
  await expect(nav.getByText("No chats found.")).toBeVisible();
  await search.press("Escape");
  await nav.getByRole("button", { name: "Collapse Fieldnotes API", exact: true }).click();
  await expect(target).toHaveCount(0);
  await nav.getByRole("button", { name: "Expand Fieldnotes API", exact: true }).click();
  await target.hover();
  await expect(page.locator(".sidebar-chat-preview")).toContainText(
    "Fix duplicate notes between pages",
  );
  await nav
    .getByRole("button", { name: "Actions for Fix duplicate notes between pages", exact: true })
    .click();
  await expect(page.getByRole("menuitem", { name: "Archive", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  await nav.getByRole("button", { name: "Chat list options", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: /^Sort:/ })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Group by Project", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await expect(nav).toBeVisible();
  await nav.getByRole("link", { name: /Keep the cart after signing in/ }).click();
  await expect(page).toHaveURL(`/#chats/${await publicChatID(page, "checkout")}`);
  await expect(nav).not.toBeVisible();
  const heading = page.getByRole("heading", {
    name: "Keep the cart after signing in",
    exact: true,
  });
  await expect
    .poll(() => heading.evaluate((node) => node.contains(document.activeElement)))
    .toBe(true);
});

test("sidebar and page topbars align while settings leave room for navigation", async ({
  page,
}) => {
  for (const route of ["projects", `chats/${await publicChatID(page, "pagination")}`]) {
    await page.goto(`/#${route}`);
    const header = await page.locator(".florets-topbar").boundingBox();
    const brand = await page.locator(".sidebar-brand-row").boundingBox();
    if (!header || !brand) throw new Error("Missing topbar");
    expect(brand.y + brand.height / 2).toBe(header.y + header.height / 2);
  }
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const header = await page.locator(".florets-topbar").boundingBox();
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  const brand = await page.locator(".sidebar-brand-row").boundingBox();
  if (!header || !brand) throw new Error("Missing mobile topbar");
  expect(brand.y + brand.height / 2).toBe(header.y + header.height / 2);
  await page.keyboard.press("Escape");

  await page.goto("/#settings");
  const heading = page.getByRole("heading", { name: "Settings", exact: true });
  await expect(heading).toBeVisible();
  await expect(page.locator(".florets-topbar")).toHaveCount(1);
  for (const width of [390, 700]) {
    await page.setViewportSize({ width, height: 844 });
    const title = await heading.boundingBox();
    const toggle = await page.getByRole("button", { name: "Menu", exact: true }).boundingBox();
    if (!title || !toggle) throw new Error("Missing settings navigation");
    expect(title.x).toBeGreaterThanOrEqual(toggle.x + toggle.width);
    expect(title.y + title.height / 2).toBe(toggle.y + toggle.height / 2);
  }
});

test("selected sidebar links retain the hover foreground", async ({ page }) => {
  await page.goto("/#chats/new");
  const nav = page.getByRole("navigation", { name: "Main", exact: true });
  const selected = nav.getByRole("link", { name: "New chat", exact: true });
  const other = nav.getByRole("link", { name: "All chats", exact: true });
  await expect(selected).toHaveAttribute("aria-current", "page");
  const resting = await selected.evaluate((node) => getComputedStyle(node).color);
  expect(resting).not.toBe(await other.evaluate((node) => getComputedStyle(node).color));
  await selected.hover();
  await expect(selected).toHaveCSS("color", resting);
  await other.click();
  await expect(other).toHaveAttribute("aria-current", "page");
  await page.mouse.move(700, 100);
  await expect(other).toHaveCSS("color", resting);
});

test("mobile sidebar focuses its toggle and keeps the skip link keyboard accessible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#chats/${await publicChatID(page, "pagination")}`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Main", exact: true });
  await expect(nav.getByRole("button", { name: "Toggle Sidebar", exact: true })).toBeFocused();
  const skip = nav.getByRole("link", { name: "Skip to content", exact: true });
  await expect(skip).not.toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(skip).toBeFocused();
  await skip.press("Enter");
  await expect(nav).not.toBeVisible();
  await expect
    .poll(() =>
      page.locator("#main-content").evaluate((node) => node.contains(document.activeElement)),
    )
    .toBe(true);
});

test("one desktop toggle moves between sidebar and page without losing focus", async ({ page }) => {
  await page.goto(`/#chats/${await publicChatID(page, "pagination")}`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const toggle = page.getByRole("button", { name: "Menu", exact: true });
  await expect(page.locator('[data-slot="sidebar-trigger"]')).toHaveCount(1);
  const original = await toggle.elementHandle();
  const opened = await toggle.boundingBox();
  if (!opened) throw new Error("Missing sidebar toggle");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toBeFocused();
  await expect
    .poll(async () => {
      const bounds = await toggle.boundingBox();
      return bounds?.x;
    })
    .toBe(20);
  expect(await original.evaluate((node) => node.isConnected)).toBe(true);
  expect(opened.x).toBeGreaterThan(200);
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect
    .poll(async () => {
      const bounds = await toggle.boundingBox();
      return bounds?.x;
    })
    .toBe(opened.x);
  expect(await original.evaluate((node) => node.isConnected)).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(toggle).toHaveCSS("transition-duration", "0s");
});

test("sidebar previews move both canvases without squeezing the chat", async ({ page }) => {
  await page.goto("/__preview/sidebar");
  const edge = page.frameLocator('iframe[title="44px edge"]');
  const full = page.frameLocator('iframe[title="Full width"]');
  const toggle = page.getByRole("button", { name: "Toggle", exact: true });
  const speed = page.getByRole("button", { name: "1× speed" });
  for (const frame of [edge, full]) {
    await expect(frame.getByRole("button", { name: "Menu", exact: true })).toBeVisible();
  }

  await speed.click();
  await toggle.click();
  for (const frame of [edge, full]) {
    const canvas = frame.locator("#main-content");
    await expect(canvas).toHaveCSS("transition-duration", "0.9s");
    const gap = frame === edge ? 44 : 0;
    await expect
      .poll(() =>
        canvas.evaluate((node) => {
          const bounds = node.getBoundingClientRect();
          return [
            window.innerWidth - bounds.x,
            bounds.width - window.innerWidth,
            document.documentElement.scrollWidth - window.innerWidth,
          ];
        }),
      )
      .toEqual([gap, 0, 0]);
  }
  await toggle.click();
  await expect(edge.getByRole("dialog")).toHaveCount(0);
  await expect(full.getByRole("dialog")).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await toggle.click();
  await expect(edge.locator("#main-content")).toHaveCSS("transition-duration", "0s");
  const screen = await page.locator('iframe[title="44px edge"]').boundingBox();
  if (!screen) throw new Error("Missing edge preview");
  await page.mouse.click(screen.x + screen.width - 20, screen.y + 200);
  await expect(edge.getByRole("button", { name: "Menu", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Full width" }).click();
  await expect(full.getByRole("navigation", { name: "Main", exact: true })).toBeVisible();
});

test("the mobile toggle travels with search unless pinned", async ({ page }) => {
  await page.goto("/__preview/sidebar");
  const frames = [
    page.frameLocator('iframe[title="44px edge"]'),
    page.frameLocator('iframe[title="Full width"]'),
  ];
  const toggle = page.getByRole("button", { name: "Toggle", exact: true });
  for (const frame of frames) {
    await expect(frame.getByRole("button", { name: "Menu", exact: true })).toBeVisible();
  }

  await page.getByRole("button", { name: "1× speed" }).click();
  for (const pinned of [false, true]) {
    if (pinned) await page.getByRole("button", { name: "Pin icon" }).click();
    await toggle.click();
    for (const frame of frames) {
      await expect(frame.locator("[data-mobile]")).toBeInViewport({ ratio: 0.99 });
      const icon = frame.locator('.sidebar-brand-row [data-slot="sidebar-trigger"] svg');
      await expect
        .poll(() =>
          icon.evaluate((node) => {
            const { left, width } = node.getBoundingClientRect();
            return Math.round(left + width / 2);
          }),
        )
        .toBe(pinned ? 22 : await frame.locator("body").evaluate(() => window.innerWidth - 22));
    }
    await toggle.click();
    for (const frame of frames) {
      const closing = frame.locator(
        '[data-ending-style] .sidebar-brand-row [data-slot="sidebar-trigger"]',
      );
      await expect(closing).toBeInViewport();
      await expect(closing).toHaveCSS("visibility", "visible");
      if (!pinned) {
        const spacing = await closing.evaluate((button) => {
          const search = button.parentElement?.querySelector('[aria-label="Search sidebar chats"]');
          if (!search) throw new Error("Missing sidebar search");
          return button.getBoundingClientRect().left - search.getBoundingClientRect().left;
        });
        expect(spacing).toBeCloseTo(44);
      }
    }
    for (const frame of frames) await expect(frame.locator("[data-mobile]")).toHaveCount(0);
  }
});
