import { publicChatID, logIn, pageErrors } from "../helpers.ts";

import assert from "node:assert/strict";

import { test, expect } from "../fixtures.ts";

test.use({ scenario: "context" });

test("context picker adds live references, restores drafts, and supports keyboard selection in both composers", async ({
  page,
  backend,
}) => {
  const errors = pageErrors(page);
  await logIn(page);
  await page.goto(`${backend.url}/#chats/${await publicChatID(page, backend.chatID)}`);
  const composer = page.getByLabel("Follow-up", { exact: true });
  await composer.fill("Review ");
  await page.getByRole("button", { name: "Add attachments and context" }).click();
  await page.getByRole("menuitem", { name: "Files", exact: true }).click();
  const search = page.getByRole("combobox", { name: "Search context" });
  await expect(search).toBeFocused();
  await search.fill("README.md");
  await expect(
    page.getByRole("listbox", { name: "Context results" }).getByRole("option"),
  ).toHaveCount(2);
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(composer.locator(".inline-reference")).toContainText("README.md");
  await expect(composer).toHaveText("Review README.md");
  await expect(composer).toBeFocused();
  await page.reload();
  await expect(composer.locator(".inline-reference")).toContainText("README.md");
  await expect(composer).toHaveText("Review README.md");
  await composer.fill("Review @Explore");
  await expect(page.getByRole("dialog", { name: "Add context" })).toBeVisible();
  await expect(
    page.getByRole("listbox", { name: "Context results" }).getByRole("option"),
  ).toHaveCount(1);
  await composer.press("Enter");
  await expect(composer.locator(".inline-reference")).toContainText("Explore workspace files");
  await expect(composer).toHaveText(/^Review .*Explore workspace files/u);
  await composer.fill("Review @literal");
  await composer.press("Escape");
  await expect(page.getByRole("dialog", { name: "Add context" })).toHaveCount(0);
  await expect(composer).toHaveText("Review @literal");
  await expect(composer.locator(".inline-reference")).toHaveCount(0);
  await composer.dispatchEvent("compositionstart");
  await composer.fill("Review @入力");
  await expect(page.getByRole("dialog", { name: "Add context" })).toHaveCount(0);
  await composer.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true });
  await expect(page.getByLabel("Sent context")).toHaveCount(0);
  await composer.dispatchEvent("compositionend");
  await composer.press("Escape");
  await composer.fill("Review selected context");
  await page.getByRole("button", { name: "Add attachments and context" }).click();
  await page.getByRole("menuitem", { name: "Pull requests", exact: true }).click();
  await expect(
    page.getByRole("listbox", { name: "Context results" }).getByRole("option").first(),
  ).toContainText("#42");
  await search.press("Enter");
  await expect(composer.locator(".inline-reference")).toContainText("#42");
  await expect(composer.locator(".inline-reference").getByRole("img", { name: "open pull request", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.getByLabel("Sent context")).toContainText("#42");
  await expect(page.getByLabel("Sent context")).not.toContainText("Snapshot");
  await expect(composer.locator(".inline-reference")).toHaveCount(0);
  await expect(page.getByText("Saved response 1",{exact:true})).toBeVisible();
  await page.goto(`${backend.url}/#chats/new`);
  const newComposer = page.getByLabel("Message", { exact: true });
  await newComposer.fill("New draft");
  await page.getByRole("button", { name: "Add attachments and context" }).click();
  await page.getByRole("menuitem", { name: "Files", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Add context" })).toContainText(
    "Workspace files are available after",
  );
  await page.setViewportSize({ width: 375, height: 812 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
  await page.getByRole("button", { name: "Chats", exact: true }).click();
  await search.fill("Explore");
  await expect(
    page.getByRole("listbox", { name: "Context results" }).getByRole("option"),
  ).toHaveCount(2);
  await search.press("Enter");
  await expect(newComposer.locator(".inline-reference")).toContainText("Explore");
  await expect(newComposer).toHaveText(/^New draft .*Explore/u);
  await page.reload();
  await expect(newComposer.locator(".inline-reference")).toContainText("Explore");
  await expect(newComposer).toHaveText(/^New draft .*Explore/u);

  await page.getByRole("button",{name:"Start chat",exact:true}).click();
  await expect(page.getByLabel("Sent context")).toContainText("Explore");
  assert.deepEqual(errors, []);
});

test("file references do not copy large contents and keep the draft", async ({
  page,
  backend,
}) => {
  await logIn(page);
  await page.goto(`${backend.url}/#chats/${await publicChatID(page, backend.chatID)}`);
  const composer = page.getByLabel("Follow-up", { exact: true });
  await composer.fill("Keep this draft");
  await page.getByRole("button", { name: "Add attachments and context" }).click();
  await page.getByRole("menuitem", { name: "Files", exact: true }).click();
  const search = page.getByRole("combobox", { name: "Search context" });
  await search.fill("no-such-file");
  await expect(page.getByText("No files found", { exact: true })).toBeVisible();
  await search.fill("large.log");
  await expect(
    page.getByRole("listbox", { name: "Context results" }).getByRole("option"),
  ).toHaveCount(2);
  await search.press("Enter");
  await expect(composer.locator(".inline-reference")).toContainText("large.log");
  await expect(page.getByRole("dialog",{name:"Add context"})).toHaveCount(0);
  await expect(page.getByLabel("Follow-up", { exact: true })).toHaveText("Keep this draft large.log");
});

test("file mentions stay in the sentence through keyboard editing, copy, reload and send", async ({page, backend, context}, testInfo) => {
  await logIn(page);
  await page.goto(`${backend.url}/#chats/${await publicChatID(page, backend.chatID)}`);
  const editor = page.getByLabel("Follow-up", {exact:true});
  const mentions = editor.locator(".inline-reference");
  const options = page.getByRole("listbox", { name: "Context results" }).getByRole("option");
  await editor.fill("Compare @README.md");
  await expect(options).toHaveCount(2);
  await editor.press("Enter");
  await expect(mentions).toHaveText("README.md");
  await editor.press("ArrowLeft");
  await editor.press("ArrowRight");
  await editor.press("Backspace");
  await expect(editor.locator(".ProseMirror-selectednode")).toHaveText("README.md");
  await editor.press("Backspace");
  await expect(mentions).toHaveCount(0);
  await editor.press("ControlOrMeta+z");
  await expect(mentions).toHaveText("README.md");
  await editor.press("ArrowRight");
  await editor.pressSequentially(" with @README.md");
  await expect(options).toHaveCount(2);
  await editor.press("ArrowDown");
  await editor.press("Enter");
  await expect(mentions).toHaveCount(2);
  await editor.pressSequentially(" first.");
  await expect(editor).toHaveText("Compare README.md with README.md first.");
  const first = await mentions.nth(0).locator("[title]").getAttribute("title");
  const second = await mentions.nth(1).locator("[title]").getAttribute("title");
  expect(first).not.toEqual(second);
  const text = `Compare @${first} with @${second} first.`;
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await editor.press("ControlOrMeta+a");
  await editor.press("ControlOrMeta+c");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  await page.reload();
  await expect(editor).toHaveText("Compare README.md with README.md first.");
  await expect(mentions).toHaveCount(2);
  await page.locator(".composer-box").screenshot({path:testInfo.outputPath("inline.png")});
  await page.setViewportSize({width:375,height:812});
  await page.locator(".composer-box").screenshot({path:testInfo.outputPath("inline-phone.png")});
  const accepted = page.waitForResponse((r)=>r.url().endsWith("/messages") && r.request().method() === "POST");
  await editor.press("Enter");
  expect((await (await accepted).json()).Message.Text).toBe(text);
  await expect(page.getByLabel("Sent context")).toHaveCount(2);
  await expect(mentions).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel("Sent context")).toHaveCount(2);
  await expect(page.locator(".chat-message-body").filter({has:page.getByLabel("Sent context")})).toHaveText("Compare README.md with README.md first.");
});

test("a PR mention replaces only the query in the middle of a sentence", async ({page, backend}) => {
  await logIn(page);
  await page.goto(`${backend.url}/#chats/${await publicChatID(page, backend.chatID)}`);
  const editor = page.getByLabel("Follow-up", {exact:true});
  await editor.fill("Review  first");
  for (let i = 0; i < 6; i++) await editor.press("ArrowLeft");
  await editor.pressSequentially("@#42");
  await expect(page.getByRole("listbox", {name:"Context results"}).getByRole("option").first()).toContainText("#42");
  await editor.press("Enter");
  await expect(editor.locator(".inline-reference")).toContainText("#42");
  await expect(editor).toHaveText(/^Review #42 .* first$/u);
  await editor.press("ArrowLeft");
  await editor.press("Delete");
  await editor.press("Delete");
  await expect(editor).toHaveText(/^Review  first$/u);
  await expect(page.locator('input[name="references"]')).toHaveCount(0);
});
