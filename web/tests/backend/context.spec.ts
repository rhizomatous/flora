import { publicChatID, logIn, pageErrors } from "../helpers.ts";

import assert from "node:assert/strict";

import { test, expect } from "../fixtures.ts";

test.use({ scenario: "context" });

test("switching context sources returns focus to the composer or search field", async ({
  page,
  backend,
}) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await logIn(page);
  await page.goto(`${backend.url}/#chats/${await publicChatID(page, backend.chatID)}`);
  const composer = page.getByLabel("Follow-up", { exact: true });
  const sources = page.getByRole("group", { name: "Context sources" });
  const pressed = sources.getByRole("button", { pressed: true });
  const chats = sources.getByRole("button", { name: "Chats" });
  const options = page.getByRole("listbox", { name: "Context results" }).getByRole("option");

  await composer.fill("@");
  await expect(sources.getByRole("button", { pressed: false })).toHaveCount(3);
  const close = page.getByRole("button", { name: "Close context picker" });
  await expect(close).toBeInViewport({ ratio: 1 });
  const rows = await sources.getByRole("button").evaluateAll((buttons) =>
    buttons.map((button) => button.getBoundingClientRect().top),
  );
  expect(new Set(rows).size).toBe(1);
  await chats.click();
  await expect(pressed).toHaveText("Chats");
  await expect(composer).toBeFocused();
  await page.keyboard.type("Explore");
  await expect(pressed).toHaveText("Chats");
  await expect(options).toHaveCount(1);
  await composer.press("Enter");
  await expect(composer.locator(".inline-reference")).toContainText("Explore workspace files");

  await page.getByRole("button", { name: "Add attachments and context" }).click();
  await page.getByRole("menuitem", { name: "Files", exact: true }).click();
  const search = page.getByRole("combobox", { name: "Search context" });
  await search.fill("README.md");
  await expect(options).toHaveCount(2);
  await search.press("Shift+Tab");
  await expect(close).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(pressed).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(chats).toBeFocused();
  await expect(pressed).toHaveText("Files");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(chats).toBeFocused();
  await expect(options.last()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(pressed).toHaveText("Chats");
  await expect(search).toBeFocused();
  await chats.click();
  await expect(pressed).toHaveText("Chats");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("README.md");
});

test("follow-ups restore references, support keyboard selection, and open PR details", async ({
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
  const pullLink = page.getByLabel("Sent context").getByRole("link");
  await expect(pullLink).toHaveAttribute("href", "https://github.com/flora/web/pull/42");
  const outside = await page.request.get(
    `${backend.url}/api/chats/${backend.chatID}/context/pulls/42?repository=other/repo`,
  );
  expect(outside.status()).toBe(400);
  await pullLink.press("Enter");
  const tab = page.getByRole("tab", {name:"PR #42", exact:true});
  await expect(tab).toBeFocused();
  await expect(page.locator("[data-pull-description]")).toContainText("Read referenced files and chats while working.");
  await page.reload();
  await expect(page.locator("[data-pull-description]")).toBeVisible();
  await expect(page.getByText("Saved checks may be out of date.")).toHaveCount(0);
  await tab.hover();
  await page.getByRole("button",{ name:"Close PR #42" }).click();
  await expect(tab).toHaveCount(0);
  await page.getByRole("button", {name:"Close side panel",exact:true}).click();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("**/context/pulls/42?*", (route) =>
    route.fulfill({ status: 404, json: { error: "Pull request not found." } }),
  );
  await pullLink.click();
  const panel = page.getByRole("complementary", { name: "Side panel" });
  await expect(panel.getByRole("alert")).toHaveText("Pull request not found.");
  await expect(panel.getByRole("link", { name: "Open PR #42 on GitHub" })).toHaveAttribute(
    "href", "https://github.com/flora/web/pull/42",
  );
  assert.deepEqual(errors, []);
});

test("new chats restore draft references and open the selected chat on mobile", async ({
  page,
  backend,
}) => {
  const errors = pageErrors(page);
  await logIn(page);
  const targetChatID = await publicChatID(page, backend.chatID);
  await page.goto(`${backend.url}/#chats/new`);
  const search = page.getByRole("combobox", { name: "Search context" });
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
  const options = page.getByRole("listbox", { name: "Context results" }).getByRole("option");
  await search.fill("Explore");
  await expect(options).toHaveCount(2);
  await search.fill(targetChatID);
  await expect(options).toHaveCount(1);
  await expect(options).toContainText(targetChatID);
  await search.press("Enter");
  await expect(newComposer.locator(".inline-reference")).toContainText("Explore");
  await expect(newComposer).toHaveText(/^New draft .*Explore/u);
  await page.reload();
  await expect(newComposer.locator(".inline-reference")).toContainText("Explore");
  await expect(newComposer).toHaveText(/^New draft .*Explore/u);

  await page.getByRole("button", { name: "Start chat", exact: true }).click();
  const chatLink = page.getByLabel("Sent context").getByRole("link", { name: /Explore/u });
  await expect(chatLink).toBeVisible();
  const destination = `#chats/${targetChatID}`;
  await expect(chatLink).toHaveAttribute("href", destination);
  await chatLink.click();
  await expect(page).toHaveURL(`${backend.url}/${destination}`);
  await expect(page.getByText("Help me understand this workspace.", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Follow-up", { exact: true })).toBeVisible();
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
  await expect(mentions).toHaveText(["web/README.md", "api/README.md"]);
  await editor.press("ControlOrMeta+z");
  await expect(mentions).toHaveText("README.md");
  await editor.press("ControlOrMeta+Shift+z");
  await expect(mentions).toHaveText(["web/README.md", "api/README.md"]);
  await editor.pressSequentially(" first.");
  await expect(editor).toHaveText("Compare web/README.md with api/README.md first.");
  const first = await mentions.nth(0).locator("[title]").getAttribute("title");
  const second = await mentions.nth(1).locator("[title]").getAttribute("title");
  expect(first).not.toEqual(second);
  const text = `Compare @${first} with @${second} first.`;
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await editor.press("ControlOrMeta+a");
  await editor.press("ControlOrMeta+c");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  await page.reload();
  await expect(editor).toHaveText("Compare web/README.md with api/README.md first.");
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
  const message = page.locator(".chat-message-body").filter({has:page.getByLabel("Sent context")});
  await expect(message).toHaveText("Compare web/README.md with api/README.md first.");
  await message.screenshot({path:testInfo.outputPath("sent-phone.png")});
  await editor.fill("Keep this draft");
  const api = message.getByRole("button", {name:"api/README.md"});
  await api.press("Enter");
  await expect(page.getByRole("button", {name:"Show files", exact:true})).toBeFocused();
  await expect(page.getByRole("region", {name:"flora/api/README.md preview"}).getByLabel("File contents")).toContainText("Flora workspace");
  const chat = page.getByRole("tab", { name:"Explore workspace files", exact:true });
  await chat.click();
  await expect(editor).toHaveText("Keep this draft");
  await page.setViewportSize({width:1280, height:860});
  await message.screenshot({path:testInfo.outputPath("sent.png")});
  await message.getByRole("button", {name:"web/README.md"}).click();
  await expect(page.getByRole("region", {name:"flora/web/README.md preview"})).toBeVisible();
  await chat.click();
  await api.click();
  await expect(page.getByRole("tab", {name:"flora/api/README.md"})).toHaveText("api/README.md");
  await expect(page.getByRole("tab", {name:"flora/web/README.md"})).toHaveText("web/README.md");
});

test("a PR mention replaces only the query in the middle of a sentence", async ({page, backend}) => {
  await logIn(page);
  await page.goto(`${backend.url}/#chats/${await publicChatID(page, backend.chatID)}`);
  const editor = page.getByLabel("Follow-up", {exact:true});
  await editor.fill("Review  first");
  for (let i = 0; i < 6; i++) await editor.press("ArrowLeft");
  await editor.pressSequentially("@#42");
  const sources = page.getByRole("group", { name: "Context sources" });
  await expect(sources.getByRole("button", { pressed: true })).toHaveText("Pull requests");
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
