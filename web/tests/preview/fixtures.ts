// oxlint-disable react-hooks/rules-of-hooks -- Playwright fixture callbacks are not React hooks.
import { fileURLToPath } from "node:url";

import { test as base, expect, type Page } from "@playwright/test";
import { createServer } from "vite";

import { detailSchema } from "../../src/chat-schemas.ts";

// oxlint-disable-next-line typescript/ban-types, typescript/no-empty-object-type -- Only worker-scoped fixtures are added.
export const test = base.extend<{}, { previewServer: string }>({
  baseURL: async ({ previewServer }, use) => {
    await use(previewServer);
  },
  previewServer: [
    // oxlint-disable-next-line no-empty-pattern -- Playwright requires a destructured fixture dependency list.
    async ({}, use, workerInfo) => {
      if (process.env.FLORA_PREVIEW_URL !== undefined) {
        await use(process.env.FLORA_PREVIEW_URL);
        return;
      }
      const server = await createServer({
        root: fileURLToPath(new URL("../../", import.meta.url)),
        configFile: fileURLToPath(new URL("../../vite.config.ts", import.meta.url)),
        mode: "chat-preview",
        // Concurrent Vite servers must not replace each other's optimized dependencies.
        cacheDir: `node_modules/.vite-preview-${workerInfo.parallelIndex}`,
        server: { host: "127.0.0.1", port: 0 },
      });
      try {
        await server.listen();
        const url = server.resolvedUrls?.local[0];
        if (url === undefined) throw new Error("Missing preview server URL");
        await use(url);
      } finally {
        await server.close();
      }
    },
    { scope: "worker" },
  ],
});

export { expect } from "@playwright/test";

/** Resolve the fixture's internal key through the API before checking canonical navigation. */
export async function publicChatID(page: Page, id: string) {
  const response = await page.request.get(`/api/chats/${encodeURIComponent(id)}`);
  await expect(response).toBeOK();
  const { chat } = detailSchema.parse(await response.json());
  expect(chat.ID).toBe(id);
  return chat.PublicID;
}
