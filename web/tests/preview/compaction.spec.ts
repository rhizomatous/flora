import { detailSchema, type Message } from "../../src/chat-schemas";
import { test, expect } from "./fixtures.ts";

const message = (ID: string, Role: string, text: string): Message => ({
  ID,
  Role,
  Text: text,
  Provider: "",
  Model: "",
  Payload: { parts: [{ type: "text", text }] },
});

test("compaction replaces the busy indicator and keeps its summary collapsed on reopen", async ({
  page,
}, testInfo) => {
  await page.request.post("/__preview/control?action=restart");
  await page.request.post("/__preview/control?action=pause");
  const response = await page.request.get("/api/chats/working");
  const detail = detailSchema.parse(await response.json());
  const summary = "## Work State\n\nSet the test clock to noon UTC.";
  const answer = "The date picker test passed.";
  let completed = false;
  await page.route("**/api/chats/working", (route) => {
    const checkpoint = message("checkpoint", "assistant", completed ? summary : "");
    checkpoint.Payload = {
      ...checkpoint.Payload,
      type: "compaction",
      status: completed ? "completed" : "running",
    };
    const messages = [message("request", "user", "Run the failing test again."), checkpoint];
    if (completed) messages.push(message("answer", "assistant", answer));
    return route.fulfill({
      json: {
        ...detail,
        chat: { ...detail.chat, Status: completed ? "idle" : "working" },
        messages,
      },
    });
  });
  await page.goto(`/#chats/${detail.chat.PublicID}`);
  await page.getByRole("button", { name: "Hide controls", exact: true }).click();
  const chat = page.getByRole("region", { name: "Chat messages", exact: true });
  const marker = chat.locator('[data-slot="marker"]');
  await expect(marker).toHaveText("Compacting context");
  await expect(chat.locator('[data-slot="loading-indicator"]')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("compacting.png") });
  completed = true;
  await page.request.post("/__preview/control?action=play");
  const trigger = chat.getByRole("button", { name: "Context compacted" });
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(marker).toHaveCount(1);
  await expect(chat.getByText(answer)).toBeVisible();
  const heading = chat.getByRole("heading", { name: "Work State" });
  await expect(chat.getByText(/noon UTC/)).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath("compacted.png") });
  await trigger.press("Enter");
  await expect(trigger).toBeFocused();
  await expect(heading).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => {
    document.documentElement.classList.remove("dark");
  });
  await expect(heading).toBeVisible();
  await expect.poll(() => chat.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("summary.png") });
  await page.reload();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(chat.getByText(answer)).toBeVisible();
  await expect(heading).toBeHidden();
});
