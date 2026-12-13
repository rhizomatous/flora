import { markdownRanges } from "./composer-markdown";

self.addEventListener("message", (event: MessageEvent<string>) => {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- A dedicated worker only replies to its creator.
  self.postMessage(markdownRanges(event.data));
});
