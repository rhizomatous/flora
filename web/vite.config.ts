import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { fileIcons } from "../florets/file-icons-plugin.ts";

export default defineConfig(async ({ mode, command }) => {
  const preview =
    mode === "chat-preview" && command === "serve"
      ? await import("../scripts/preview/server.ts")
      : undefined;
  return {
    // The Markdown parser also runs in a worker, where the browser decoder
    // cannot create a DOM element to decode HTML entities.
    resolve: {
      alias: {
        "decode-named-character-reference": fileURLToPath(
          import.meta.resolve("decode-named-character-reference"),
        ),
      },
    },
    optimizeDeps: { include: ["micromark", "micromark-extension-gfm"] },
    publicDir: "../florets/src/assets",
    plugins: [react(), tailwindcss(), fileIcons(), ...(preview ? [preview.chatPreview()] : [])],
    build: {
      outDir: "../backend/internal/webassets/dist",
      emptyOutDir: true,
    },
    server: {
      proxy: mode === "chat-preview" ? {} : { "/api": "http://127.0.0.1:8080" },
    },
  };
});
