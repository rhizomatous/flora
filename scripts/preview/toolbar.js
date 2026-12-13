import { createElement } from "react";
import { createRoot } from "react-dom/client";

import { PreviewControls } from "../../web/src/preview-controls";

import "./toolbar.css";

const container = document.createElement("div");
container.id = "flora-preview-controls";
document.body.prepend(container);
if (!window.location.hash) {
  const script = document.querySelector("script[data-default-chat]");
  if (script instanceof HTMLScriptElement) {
    window.location.hash = `chats/${script.dataset.defaultChat}`;
  }
}
const root = createRoot(container);
root.render(
  createElement(PreviewControls, {
    onHide() {
      root.unmount();
      container.remove();
      const content = document.querySelector("#main-content");
      if (content instanceof HTMLElement) content.focus();
    },
  }),
);
