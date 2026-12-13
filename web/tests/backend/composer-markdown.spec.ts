import { acceptanceSchema } from "../../src/chat-schemas.ts";
import { test, expect } from "../fixtures.ts";
import { logIn, pageErrors, publicChatID } from "../helpers.ts";

test.use({ scenario: "context" });

test("editing a formatted draft preserves references, source and the sent message", async ({
  page,
  backend,
  context,
}) => {
  const errors = pageErrors(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await logIn(page);
  await page.goto(`${backend.url}/#chats/${await publicChatID(page, backend.chatID)}`);
  const editor = page.getByLabel("Follow-up", { exact: true });
  await editor.pressSequentially("**Check @README.md");
  const options = page.getByRole("listbox", { name: "Context results" }).getByRole("option");
  await expect(options).toHaveCount(2);
  await editor.press("Enter");
  const mention = editor.locator(".inline-reference");
  await expect(mention).toHaveText("README.md");
  const file = await mention.locator("[title]").getAttribute("title");
  if (!file) throw new Error("Missing reference path");
  await editor.pressSequentially(" first**");
  await expect(editor.locator(".composer-md-strong").first()).toHaveCSS("font-weight", "650");
  await editor.press("Shift+Enter");
  const line = "Keep `cursor` and [the guide](https://example.org).";
  await page.evaluate((value) => navigator.clipboard.writeText(value), line);
  await editor.press("ControlOrMeta+v");
  await expect(editor.locator(".composer-md-code")).toHaveText("cursor");
  await editor.press("ControlOrMeta+z");
  await expect(editor.locator(".composer-md-code")).toHaveCount(0);
  await editor.press("ControlOrMeta+Shift+z");
  await expect(editor.locator(".composer-md-link")).toHaveText("the guide");
  const source = `**Check @${file} first**\n${line}`;
  await editor.press("ControlOrMeta+a");
  await editor.press("ControlOrMeta+c");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(source);
  await page.reload();
  await expect(editor.locator(".composer-md-code")).toHaveText("cursor");
  await expect(mention).toHaveText("README.md");
  const accepted = page.waitForResponse(
    (response) => response.url().endsWith("/messages") && response.request().method() === "POST",
  );
  await editor.press("Enter");
  const { Message: sent } = acceptanceSchema.parse(await (await accepted).json());
  expect(sent.Text).toBe(source);
  expect(sent.Payload.references?.[0]?.offsets).toEqual([source.indexOf("@")]);
  await expect(editor).toHaveText("");
  await expect(page.getByLabel("Sent context")).toHaveText("README.md");
  await expect(page.getByRole("button", { name: "the guide", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
