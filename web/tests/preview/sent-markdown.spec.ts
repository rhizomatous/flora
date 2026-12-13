import type { Page } from "@playwright/test";

import { detailSchema } from "../../src/chat-schemas.ts";
import type { MessageReference } from "../../src/context-schema.ts";
import { test, expect, publicChatID } from "./fixtures.ts";

async function showMessage(page: Page, text: string, references: MessageReference[] = []) {
  const id = await publicChatID(page, "pagination");
  await page.route("**/api/chats/pagination", async (route) => {
    const response = await route.fetch();
    const detail = detailSchema.parse(await response.json());
    const sent = detail.messages.findLast((message) => message.Role === "user");
    if (!sent) throw new Error("Expected a sent message");
    sent.Text = text;
    sent.Payload = { parts: [], references };
    await route.fulfill({ response, json: detail });
  });
  await page.goto(`/#chats/${id}`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  return page.locator('[data-slot="message"][data-align="end"]').last();
}

test("sent messages format Markdown, preserve single line breaks and copy the source", async ({
  page,
  context,
}) => {
  const text = [
    "## Review",
    "Keep **existing** cursors and check `next`.",
    "Read the [API guide](https://example.org/docs) or https://example.org.",
    "",
    "- *Check* old cursors",
    "- ~~Update clients~~",
    "",
    "> Keep the original format",
    "",
    "```ts",
    "const next = getNotes({ cursor })",
    "```",
    "",
    "| Case | Status |",
    "| --- | --- |",
    "| Legacy | OK |",
  ].join("\n");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const message = await showMessage(page, text);
  await expect(message.getByRole("heading", { name: "Review" })).toBeVisible();
  await expect(message.locator('[data-streamdown="strong"]')).toHaveText("existing");
  await expect(message.locator("p code")).toHaveText("next");
  await expect(message.locator("p br")).toHaveCount(1);
  await expect(message.locator("li em")).toHaveText("Check");
  await expect(message.locator("li del")).toHaveText("Update clients");
  await expect(message.locator("blockquote")).toContainText("Keep the original format");
  await expect(message.locator('[data-slot="code-block"]')).toContainText("const next");
  await expect(message.getByRole("table")).toContainText("Legacy");
  await expect(message.getByRole("button", { name: "https://example.org", exact: true })).toHaveCSS(
    "cursor",
    "pointer",
  );
  await message.getByRole("button", { name: "API guide" }).press("Enter");
  await expect(page.locator('[data-streamdown="link-safety-modal"]')).toContainText(
    "https://example.org/docs",
  );
  await page.keyboard.press("Escape");
  await message.getByRole("button", { name: "Copy message" }).press("Enter");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("only selected references become interactive inside formatting", async ({ page }) => {
  const file = "@example/fieldnotes/src/[slug]/two words.ts";
  const text = [
    `🌿 **Review ${file} first**`,
    `- Then ${file} and @FL-42`,
    `- Compare @example/fieldnotes#19 with ${file}`,
    `- Literal: \`${file}\``,
  ].join("\n");
  const message = await showMessage(page, text, [
    {
      kind: "file",
      repository: "example/fieldnotes",
      path: "src/[slug]/two words.ts",
      label: "two words.ts",
      offsets: [
        text.indexOf(file),
        text.indexOf(file, text.indexOf(file) + 1),
        text.lastIndexOf(file),
      ],
    },
    { kind: "chat", chatID: "FL-42", label: "Older chat", offsets: [text.indexOf("@FL-42")] },
    {
      kind: "pr",
      repository: "example/fieldnotes",
      number: 19,
      label: "#19",
      offsets: [text.indexOf("@example/fieldnotes#19")],
    },
  ]);
  await expect(message.getByLabel("Sent context")).toHaveCount(4);
  await expect(message.locator('[data-streamdown="strong"] button')).toHaveText("two words.ts");
  await expect(message.getByRole("button", { name: "two words.ts" })).toHaveCount(2);
  await expect(message.getByRole("link", { name: "Older chat" })).toHaveAttribute(
    "href",
    "#chats/FL-42",
  );
  await expect(message.getByRole("link", { name: /#19/ })).toHaveAttribute(
    "href",
    "https://github.com/example/fieldnotes/pull/19",
  );
  await expect(message.getByRole("listitem").nth(1)).toContainText(file);
  await expect(message.locator("code")).toHaveText(file);
});

test("pasted HTML, image syntax and unfinished emphasis remain visible", async ({ page }) => {
  const text = "<button>Save</button>\n![diagram](https://example.org/image.png)\nKeep **this";
  const message = await showMessage(page, text);
  const markdown = message.locator('[data-slot="markdown"]');
  await expect(markdown).toContainText(text);
  await expect(markdown.locator("img, button")).toHaveCount(0);
});
