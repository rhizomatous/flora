import { test, expect, publicChatID } from "./fixtures.ts";

for (const { state, label, issue, action } of [
  { state: "stopped", label: "Asleep", issue: "", action: "Wake machine" },
  {
    state: "failed",
    label: "Asleep",
    issue: "The machine ran out of memory.",
    action: "Wake machine",
  },
  { state: "starting", label: "Waking", issue: "", action: "Stop machine" },
  { state: "missing", label: "Unavailable", issue: "The saved machine is missing.", action: "" },
  {
    state: "unknown",
    label: "Unavailable",
    issue: "Could not verify the machine state.",
    action: "Refresh",
  },
]) {
  test(`machine details for ${state} show ${label} and the available actions`, async ({ page }) => {
    await page.route("**/api/chats/*/runtime", (route) =>
      route.fulfill({
        json: {
          state,
          oomKilled: state === "failed",
          observedAt: new Date().toISOString(),
          cpuLimit: null,
          memoryLimit: null,
          usage: null,
          collectionError: "",
        },
      }),
    );
    await page.goto(`/#chats/${await publicChatID(page, "completed")}`);
    const trigger = page.getByRole("button", { name: "Machine", exact: true });
    const details = page.getByRole("dialog", { name: "Machine", exact: true });
    await expect(trigger).toHaveText(label);
    await expect(trigger).toHaveAccessibleDescription(issue ? `${label}. ${issue}` : label);
    for (const width of [1440, 375]) {
      await page.setViewportSize({ width, height: 750 });
      await page.evaluate(
        (dark) => document.documentElement.classList.toggle("dark", dark),
        width === 375,
      );
      await trigger.press("Enter");
      await expect(details.getByText(label, { exact: true })).toBeVisible();
      if (issue) await expect(details.getByRole("status")).toHaveText(issue);
      if (action) await expect(details.getByRole("button", { name: action })).toBeEnabled();
      if (action !== "Wake machine") {
        await expect(details.getByRole("button", { name: "Wake machine" })).toHaveCount(0);
      }
      await expect(details).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    }
  });
}
