import { test, expect } from "../fixtures.ts";
import { assertFitsPhone, logIn, pageErrors } from "../helpers.ts";

test.use({ scenario: "models" });

test("model choices persist with accepted turns and reasoning follows the model", async ({ page }) => {
  const errors = pageErrors(page);
  await logIn(page);
  await page.goto("/#chats/new");
  await page.getByLabel("Message", { exact: true }).fill("Review keyboard navigation");
  await page.getByRole("button", { name: /^Model:/ }).click();
  const search = page.getByRole("searchbox", { name: "Search models", exact: true });
  await search.fill("missing model");
  await expect(page.getByText("No models found.", { exact: true })).toBeVisible();
  await search.fill("sonnet");
  await expect(page.getByRole("menuitem")).toHaveCount(1);
  await search.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Default", exact: true })).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowUp");
  const high = page.getByRole("menuitem", { name: "High", exact: true });
  await expect(high).toBeFocused();
  await high.press("Enter");
  await page.reload();
  await expect(page.getByLabel("Message", { exact: true })).toHaveText("Review keyboard navigation");
  await expect(page.getByRole("button", { name: "Model: Claude Sonnet 4.6 · High", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Start chat", exact: true }).click();
  await page.waitForURL(/#chats\/(?!new)/);
  await expect(page.getByRole("button", { name: "Model: Claude Sonnet 4.6 · High", exact: true })).toBeDisabled();
  await page.getByText("Saved response 1", { exact: true }).waitFor();
  await expect(page.getByRole("button", { name: "Model: Claude Sonnet 4.6 · High", exact: true })).toBeEnabled();
  const readDetail = () => page.evaluate(async () => {
    const id = window.location.hash.slice("#chats/".length);
    const response = await fetch(`/api/chats/${id}`);
    return await response.json() as { chat: { Execution: { model: string; variant: string } }; messages: { Role: string; Model: string; Payload: { execution?: { model: string; variant: string } } }[] };
  });
  const detail = await readDetail();
  expect(detail.chat.Execution).toMatchObject({ model: "claude-sonnet-4-6", variant: "high" });
  expect(detail.messages[0]?.Payload.execution).toMatchObject({ model: "claude-sonnet-4-6", variant: "high" });
  expect(detail.messages[1]?.Model).toBe("claude-sonnet-4-6");
  await page.getByRole("button", { name: /^Model:/ }).click();
  await page.getByRole("menuitem", { name: "Claude Haiku 4.5", exact: true }).click();
  await expect(page.getByRole("button", { name: "Model: Claude Haiku 4.5", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: /^Model:/ }).click();
  await page.getByRole("menuitem", { name: "Claude Sonnet 4.6" }).click();
  await page.getByRole("menuitem", { name: "Low", exact: true }).click();
  await expect(page.getByRole("button", { name: "Model: Claude Sonnet 4.6 · Low" })).toBeEnabled();
  await page.getByLabel("Follow-up", { exact: true }).fill("Summarize the findings");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await page.getByText("Saved response 2", { exact: true }).waitFor();
  const followUp = (await readDetail()).messages.findLast((message) => message.Role === "user");
  expect(followUp?.Payload.execution).toMatchObject({ model: "claude-sonnet-4-6", variant: "low" });
  await assertFitsPhone(page);
  await page.getByRole("button", { name: /^Model:/ }).click();
  await expect(page.getByRole("searchbox", { name: "Search models", exact: true })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search models", exact: true }).press("Escape");
  await expect(page.getByRole("searchbox", { name: "Search models", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Model:/ })).toBeFocused();
  expect(errors).toEqual([]);
});

test("discovery failure leaves the default usable and keeps the draft", async ({ page }) => {
  await page.route("**/api/models", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ default: { provider: "anthropic", model: "model", variant: "" }, models: [{ provider: "anthropic", id: "model", name: "Installation default", variants: [], image: false, pdf: false }], error: "Model discovery is unavailable. You can use the installation default or retry." }) });
  });
  await logIn(page);
  await page.goto("/#chats/new");
  await page.getByLabel("Message", { exact: true }).fill("Keep my draft");
  await page.getByRole("button", { name: /^Model:/ }).click();
  await expect(page.getByRole("menuitem", { name: "Models unavailable" })).toBeDisabled();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.getByRole("menuitem", { name: "Models unavailable" })).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "Models unavailable", exact: true })).toHaveAccessibleDescription("Model discovery is unavailable. You can use the installation default or retry.");
  await page.getByRole("menuitem", { name: "Retry discovery", exact: true }).click();
  await expect(page.getByLabel("Message", { exact: true })).toHaveText("Keep my draft");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Start chat", exact: true }).click();
  await page.getByText("Saved response 1", { exact: true }).waitFor();
});

test("search matches model IDs and providers in an always-grouped picker", async ({ page }) => {
  await logIn(page);
  await page.goto("/#chats/new");
  await page.getByRole("button", { name: /^Model:/ }).click();
  const search = page.getByRole("searchbox", { name: "Search models", exact: true });
  await expect(search).toBeFocused();
  await expect(page.getByText("Anthropic", { exact: true })).toBeVisible();
  await search.fill("anthropic");
  await expect(page.getByRole("menuitem")).toHaveCount(3);
  await search.fill("anthropic sonnet");
  await expect(page.getByRole("menuitem")).toHaveCount(1);
  await search.fill("claude-sonnet-4-6");
  const sonnet = page.getByRole("menuitem", { name: "Claude Sonnet 4.6", exact: true });
  await expect(page.getByRole("menuitem")).toHaveCount(1);
  await expect(sonnet).toContainText("$3 / $15");
  await expect(sonnet).toHaveAttribute("aria-description", "Input $3, output $15 per million tokens, USD.");
  await expect(page.getByText("Input / output, USD per 1M tokens", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Group models by provider", exact: true })).toHaveCount(0);
  await expect(page.getByText("Anthropic", { exact: true })).toBeVisible();
  await search.press("Escape");
  await expect(search).toHaveCount(0);
  await page.getByRole("button", { name: /^Model:/ }).click();
  await expect(page.getByText("Anthropic", { exact: true })).toBeVisible();
  await expect(search).toHaveValue("");
  await search.fill("missing model");
  await expect(page.getByText("No models found.", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(async () => await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("provider sections search across groups", async ({ page }) => {
  await page.route("**/api/models", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      default: { provider: "anthropic", model: "claude-sonnet-4-6", variant: "" },
      models: [
        { provider: "anthropic", id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", variants: ["high"], image: true, pdf: true, inputPrice: 3, outputPrice: 15 },
        { provider: "openai", id: "gpt-5", name: "GPT-5", variants: ["low", "high"], image: true, pdf: true, inputPrice: 1.25, outputPrice: 10 },
      ], error: "",
    }) });
  });
  await logIn(page);
  await page.goto("/#chats/new");
  await page.getByRole("button", { name: /^Model:/ }).click();
  await expect(page.getByText("Anthropic", { exact: true })).toBeVisible();
  await expect(page.getByText("OpenAI", { exact: true })).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search models", exact: true });
  await search.fill("openai");
  await expect(page.getByRole("menuitem")).toHaveCount(1);
  await expect(page.getByRole("menuitem", { name: "GPT-5", exact: true })).toBeVisible();
  await expect(page.getByText("Anthropic", { exact: true })).toBeHidden();
  await search.fill("sonnet");
  await expect(page.getByRole("menuitem", { name: "Claude Sonnet 4.6", exact: true })).toBeVisible();
  await expect(page.getByText("OpenAI", { exact: true })).toBeHidden();
});

for (const width of [1280, 375]) {
  test.describe(`model menu at ${width}px`, () => {
    test.use({ hasTouch: true, viewport: { width, height: 812 } });

    test("touch and keyboard keep the filter and draft when backing out", async ({ page }) => {
      await logIn(page);
      await page.goto("/#chats/new");
      const draft = page.getByLabel("Message", { exact: true });
      await draft.fill("Keep this draft");
      const trigger = page.getByRole("button", { name: /^Model:/ });
      const search = page.getByRole("searchbox", { name: "Search models" });
      const sonnet = page.getByRole("menuitem", { name: "Claude Sonnet 4.6" });
      const high = page.getByRole("menuitem", { name: "High", exact: true });
      await trigger.tap();
      await search.fill("missing");
      await expect(page.getByText("No models found.")).toBeVisible();
      await search.fill("sonnet");
      await sonnet.tap();
      await expect(high).toBeInViewport({ ratio: 1 });
      await search.tap();
      await expect(high).toBeHidden();
      await expect(search).toHaveValue("sonnet");
      await sonnet.tap();
      await high.tap();
      await expect(trigger).toHaveAccessibleName("Model: Claude Sonnet 4.6 · High");
      await trigger.click();
      await search.fill("sonnet");
      await expect(sonnet).toHaveAttribute("data-checked", "true");
      await search.press("Enter");
      await expect(high).toHaveAttribute("data-checked", "true");
      await expect(page.getByRole("menuitem", { name: "Default", exact: true })).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(page.getByRole("menuitem", { name: "Low", exact: true })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(search).toBeFocused();
      await expect(search).toHaveValue("sonnet");
      await search.press("Escape");
      await expect(trigger).toBeFocused();
      await expect(trigger).toHaveAccessibleName("Model: Claude Sonnet 4.6 · High");
      await expect(draft).toHaveText("Keep this draft");
    });
  });
}
