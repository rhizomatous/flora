import { feedSchema } from "../../src/chat-schemas";
import { expect, publicChatID, test } from "./fixtures.ts";

test("J and K follow the sidebar through collapsed projects and wrap in both directions", async ({
  page,
}) => {
  const first = await publicChatID(page, "working");
  const last = await publicChatID(page, "checkout");
  await page.goto(`/#chats/${last}`);
  await page.getByRole("button", { name: "Hide controls" }).click();
  await page.getByRole("button", { name: "Collapse Fieldnotes API" }).click();
  const heading = page.locator("#chats-heading");
  await page.keyboard.press("j");
  await expect(page).toHaveURL(`/#chats/${first}`);
  await expect(heading).toHaveText("Check the project setup");
  await expect(heading).toBeFocused();
  await page.keyboard.press("k");
  await expect(page).toHaveURL(`/#chats/${last}`);
  await expect(heading).toHaveText("Keep the cart after signing in");
  await expect(heading).toBeFocused();
  await page.keyboard.press("ControlOrMeta+k");
  const next = page.getByRole("menuitem", { name: "Next chat", exact: true });
  await expect(next).toHaveAttribute("href", `#chats/${first}`);
  await expect(next).toHaveAttribute("aria-keyshortcuts", "J");
  await next.click();
  await expect(page).toHaveURL(`/#chats/${first}`);
});

test("attention shortcuts share live palette targets and skip archived chats and automatic retries", async ({
  page,
}) => {
  const start = await publicChatID(page, "pagination");
  const waiting = await publicChatID(page, "waiting");
  const unread = await publicChatID(page, "checkout");
  await page.route("**/api/notifications*", async (route) => {
    const response = await route.fetch();
    const feed = feedSchema.parse(await response.json());
    for (const chat of feed.chats) {
      if (chat.ID === "checkout" || chat.ID === "completed") {
        chat.ActivityRevision = 5;
        chat.LastViewedRevision = 4;
      }
      if (chat.ID === "completed") chat.Archived = true;
      if (chat.ID === "working") {
        chat.Status = "waiting";
        chat.StatusReason = "Waiting for the model provider to retry";
      }
    }
    await route.fulfill({ response, json: feed });
  });
  await page.goto(`/#chats/${start}`);
  await page.getByRole("button", { name: "Hide controls" }).click();
  const heading = page.locator("#chats-heading");
  await heading.press("ControlOrMeta+k");
  const needsYou = page.getByRole("menuitem", { name: "Next chat that needs you" });
  const nextUnread = page.getByRole("menuitem", { name: "Next unread chat" });
  await expect(needsYou).toHaveAttribute("href", `#chats/${waiting}`);
  await expect(needsYou.locator("kbd[data-slot=kbd]")).toHaveText(["G", "N"]);
  await expect(nextUnread).toHaveAttribute("href", `#chats/${unread}`);
  await page.keyboard.press("Escape");
  await expect
    .poll(() => heading.evaluate((node) => node.contains(document.activeElement)))
    .toBe(true);
  await page.keyboard.press("g");
  await page.keyboard.press("Escape");
  await page.keyboard.press("n");
  await expect(page).toHaveURL(`/#chats/${start}`);
  await page.keyboard.press("g");
  await page.keyboard.press("n");
  await expect(page).toHaveURL(`/#chats/${waiting}`);
  await expect(heading).toHaveText("Move project settings into the menu");
  await page.keyboard.press("g");
  await page.keyboard.press("u");
  await expect(page).toHaveURL(`/#chats/${unread}`);
  await expect(heading).toHaveText("Keep the cart after signing in");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(nextUnread).toBeDisabled();
  await page.unrouteAll({ behavior: "wait" });
});

for (const width of [1280, 360]) {
  test(`reply, review and return keep the draft at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await page.route("**/api/commands?*", (route) =>
      route.fulfill({
        json: { items: [{ name: "review", source: "project", description: "Review changes" }] },
      }),
    );
    const id = await publicChatID(page, "pagination");
    await page.goto(`/#chats/${id}`);
    await page.getByRole("button", { name: "Hide controls" }).click();
    const editor = page.getByRole("combobox", { name: "Follow-up", exact: true });
    await expect(editor).toBeVisible();
    const heading = page.locator("#chats-heading");
    await heading.dispatchEvent("keydown", { key: "j", isComposing: true });
    await heading.dispatchEvent("keydown", { key: "j", repeat: true });
    await page.keyboard.press("Shift+j");
    await page.keyboard.press("r");
    await expect(editor).toBeFocused();
    await editor.press("/");
    await expect(editor).toHaveAttribute("aria-expanded", "true");
    await editor.press("Escape");
    await expect(editor).toHaveAttribute("aria-expanded", "false");
    await expect(editor).toBeFocused();
    await editor.press("Backspace");
    await page.keyboard.type("jk gn gu rd");
    await expect(editor).toHaveText("jk gn gu rd");
    await editor.press("Escape");
    await expect(heading).toBeFocused();
    await page.keyboard.press("d");
    const diffs = page.getByRole("tab", { name: "Diffs", selected: true });
    await expect(diffs).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(heading).toBeFocused();
    await expect(diffs).toBeVisible();
    await page.keyboard.press("r");
    await expect(editor).toBeFocused();
    await expect(editor).toHaveText("jk gn gu rd");
    await editor.press("Escape");
    await expect(heading).toBeFocused();
    await page.keyboard.press("j");
    await expect(page).not.toHaveURL(`/#chats/${id}`);
    await expect(heading).toHaveText("Check the project setup");
    await page.keyboard.press("k");
    await expect(page).toHaveURL(`/#chats/${id}`);
    await expect(editor).toHaveText("jk gn gu rd");
    await page.keyboard.press("ControlOrMeta+Shift+o");
    await expect(page).toHaveURL("/#chats/new");
    await expect(page.getByRole("combobox", { name: "Message", exact: true })).toBeFocused();
  });
}

test("turning off letter shortcuts leaves palette commands and modifier shortcuts available", async ({
  page,
}) => {
  const id = await publicChatID(page, "pagination");
  await page.goto(`/#chats/${id}`);
  await page.getByRole("button", { name: "Hide controls" }).click();
  const workspace = page.getByRole("button", { name: "Workspace menu" });
  await workspace.click();
  const help = page.getByRole("menuitem", { name: "Keyboard shortcuts" });
  await help.press("j");
  await expect(page).toHaveURL(`/#chats/${id}`);
  await help.click();
  const toggle = page.getByRole("switch", { name: "Letter shortcuts" });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await page.reload();
  const editor = page.getByRole("combobox", { name: "Follow-up", exact: true });
  await expect(editor).toBeVisible();
  await page.keyboard.type("jkgnrd?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toHaveCount(0);
  await expect(page).toHaveURL(`/#chats/${id}`);
  await expect(editor).not.toBeFocused();
  await page.keyboard.press("ControlOrMeta+k");
  const search = page.getByRole("searchbox", { name: "Search commands" });
  await search.fill("focus composer");
  const reply = page.getByRole("menuitem", { name: "Focus composer" });
  await expect(reply).toBeEnabled();
  await expect(reply.locator("kbd")).toHaveCount(0);
  await search.press("Enter");
  await expect(editor).toBeFocused();
  await editor.press("ControlOrMeta+b");
  await expect(page.getByRole("button", { name: "Menu", exact: true })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
});
