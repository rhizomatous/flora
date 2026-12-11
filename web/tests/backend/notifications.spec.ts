import { publicChatID, openSettings, assertFitsPhone, logIn, pageErrors,  } from "../helpers.ts";

import assert from "node:assert/strict";

import { test, expect } from "../fixtures.ts";

import { chatSchema, detailSchema } from "../../src/chat-schemas";

test.use({ scenario: "notifications" });

test("completion notifications, reconnects, and sound preferences", async ({ page, context, browser, backend }) => {
  // Control only the browser audio boundary. All chat, event, notification and
  // settings requests use the TLS Go server and its saved runtime fixture.
  await context.addInitScript(() => {
    window.audioDenied = true;
    // Tones are counted in sessionStorage so the count survives page reloads.
    class FakeAudioContext {
      state: AudioContextState = "suspended";
      currentTime = 0;
      destination = {};
      resume() {
        if (window.audioDenied) {
          return Promise.reject(new DOMException("Autoplay blocked", "NotAllowedError"));
        }
        this.state = "running";
        return Promise.resolve();
      }
      close() {
        this.state = "closed";
        return Promise.resolve();
      }
      createOscillator() {
        return {
          frequency: {},
          connect() {},
          disconnect() {},
          addEventListener() {},
          start() {
            const count = Number(sessionStorage.getItem("tones") ?? 0);
            sessionStorage.setItem("tones", String(count + 1));
          },
          stop() {},
        };
      }
      createGain() {
        return {
          gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect() {},
          disconnect() {},
        };
      }
    }
    // The fake implements only the members the app's completion sound uses.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Intentional partial fake of a DOM class.
    window.AudioContext = FakeAudioContext as unknown as typeof AudioContext;
  });
  const errors = pageErrors(page);
  const requests: string[] = [];
  page.on("request", (r) => {
    requests.push(new URL(r.url()).pathname);
  });
  const tones = () => page.evaluate(() => Number(sessionStorage.getItem("tones") ?? 0));
  const chatToasts = page.locator("[data-sonner-toast]");
  await logIn(page, "enter");
  await openSettings(page);
  await page.getByRole("link", {name:"Notifications",exact:true}).click();
  await page.getByRole("button", {name:"Preview sound",exact:true}).click();
  await expect(page.getByRole("alert")).toContainText("Allow sound");
  await page.getByRole("link", { name: "New chat", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Project: Browser project", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Message", { exact: true }).fill("Complete after I switch conversations");
  await page.getByRole("button", { name: "Start chat", exact: true }).click();
  await page.waitForURL(/#chats\/(?!new)/);
  const chatURL = page.url();
  const chatID = new URL(chatURL).hash.slice("#chats/".length);
  await page.getByRole("form", { name: "Questions", exact: true }).waitFor();
  await page.goto(`${backend.url}/#chats/${await publicChatID(page, backend.otherChatID)}`);
  await page.getByRole("heading", { name: "Other conversation", exact: true }).waitFor();
  const reply = await context.request.post(
    `${backend.url}/api/chats/${chatID}/questions/que_browser/reply`,
    {
      headers: { Origin: backend.url },
      data: { answers: [["Yes"]] },
    },
  );
  assert.equal(reply.status(), 200);
  await expect.poll(async () => detailSchema.parse(await (await page.request.get(`/api/chats/${chatID}`)).json()).chat.Status).toBe("idle");
  const sidebarChat = page.getByRole("navigation", {name:"Main",exact:true}).getByRole("link").filter({hasText:"Complete after I switch conversations"});
  await expect(sidebarChat).toContainText("Idle");
  await expect(sidebarChat.getByRole("img", {name:"Unread activity"})).toBeVisible();
  await expect(page.getByRole("heading", { name: "Other conversation", exact: true })).toBeVisible();
  assert.equal(await tones(), 0);
  await expect(chatToasts).toHaveCount(0);
  await sidebarChat.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "Complete after I switch conversations", exact: true }).waitFor();
  assert.equal(page.url(), chatURL);
  assert.equal(await page.locator("h1").evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press("Tab");
  assert.equal(await page.locator("main").evaluate((el) => el.contains(document.activeElement)), true);
  await page.evaluate(() => {
    window.audioDenied = false;
  });
  await page.getByLabel("Follow-up", {exact:true}).focus();
  await page.keyboard.press("Shift");
  assert.equal(await tones(), 0, "enabling sound must not replay blocked notifications");

  await page.getByLabel("Follow-up", { exact: true }).fill("Second quick turn");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await openSettings(page);
  await context.setOffline(true);
  await expect(page.getByRole("status", { name: "Connection status" })).toContainText("Live updates unavailable");
  await context.setOffline(false);
  await expect.poll(tones).toBe(1);
  await context.setOffline(true);
  await expect(page.getByRole("status", { name: "Connection status" })).toContainText("Live updates unavailable");
  await context.setOffline(false);
  await page.waitForTimeout(2200);
  assert.equal(await tones(), 1, "reconnect replayed audio");
  await expect(chatToasts).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", {name:"Settings",exact:true,level:1})).toBeVisible();
  await page.waitForTimeout(1200);
  await expect(chatToasts).toHaveCount(0);
  assert.equal(await tones(), 1);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Notifications", exact: true }).click();
  await page
    .getByRole("switch", { name: "Notification sound", exact: true })
    .setChecked(false);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await page.mouse.move(0, 0);
  await expect(chatToasts).toHaveCount(0);

  await page.goto(chatURL);
  const before = detailSchema.parse(await (await page.request.get(`/api/chats/${chatID}`)).json()).chat.ActivityRevision ?? 0;
  await page.getByLabel("Follow-up", { exact: true }).fill("Silent completion");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect.poll(async () => {
    const chat = detailSchema.parse(await (await page.request.get(`/api/chats/${chatID}`)).json()).chat;
    return chat.Status === "idle" && (chat.ActivityRevision ?? 0) > before;
  }).toBe(true);
  await page.waitForTimeout(1200);
  assert.equal(await tones(), 1, "sound ignored saved preference");
  await expect(chatToasts).toHaveCount(0);
  await page.getByLabel("Follow-up", { exact: true }).fill("interrupt control work");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await page.getByRole("button", { name: "Interrupt", exact: true }).click();
  await page
    .getByText("Current work interrupted; send a new message to continue with saved context", {
      exact: false,
    })
    .waitFor();
  await page.waitForTimeout(1200);
  await expect(chatToasts).toHaveCount(0);
  assert.equal(requests.includes("/api/chats"), false, "chat list has a duplicate poll");
  await assertFitsPhone(page);
  assert.deepEqual(errors, []);
  const realAudio = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: backend.url });
  const realPage = await realAudio.newPage();
  await logIn(realPage, "enter");
  await openSettings(realPage);
  await realPage.getByRole("link", { name: "Notifications", exact: true }).click();
  await realPage
    .getByRole("switch", { name: "Notification sound", exact: true })
    .setChecked(true);
  await realPage.getByRole("button", { name: "Save", exact: true }).click();
  await expect(realPage.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await realPage.mouse.move(0, 0);
  await expect(realPage.locator("[data-sonner-toast]")).toHaveCount(0);
  await realPage.getByRole("button", {name:"Preview sound",exact:true}).click();
  await expect(realPage.getByRole("alert")).toHaveCount(0);
  await realAudio.close();
});

test.describe("quiet chat updates", () => {
  test.use({ scenario: "branches" });

  test("completed chats stay unread without toast cards or lost composer focus", async ({ page }) => {
    const errors = pageErrors(page);
    await logIn(page);
    const composer = page.getByLabel("Message", { exact: true });
    await composer.fill("Keep this draft and its focus");
    const projects = (await (await page.request.get("/api/projects")).json()) as { id: string }[];
    // Finish each turn before starting another because the fixture shares a runtime session.
    for (const title of ["Describe this repo", "Review the release checklist", "Check the implementation"]) {
      const response = await page.request.post(`/api/projects/${projects[0]!.id}/chats`, {
        headers: { Origin: new URL(page.url()).origin },
        data: { title, requestID: title, text: "Plan the release" },
      });
      expect(response.status()).toBe(202);
      const chat = chatSchema.parse(await response.json());
      const row = page.getByRole("navigation", {name:"Main",exact:true}).getByRole("link").filter({hasText:title});
      await expect(row).toContainText("Idle");
      await expect(row.getByRole("img", {name:"Unread activity"})).toBeVisible();
      await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
      await expect(composer).toBeFocused();
      await expect(composer).toHaveValue("Keep this draft and its focus");
      const detail = detailSchema.parse(await (await page.request.get(`/api/chats/${chat.ID}`)).json());
      expect(detail.chat.LastViewedRevision ?? 0).toBe(0);
      expect(detail.chat.ActivityRevision).toBeGreaterThan(0);
    }
    expect(errors).toEqual([]);
  });
});
