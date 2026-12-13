import type { Node } from "prosemirror-model";
import { Plugin } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

import type { MarkdownRange } from "./composer-markdown";

export const composerFormatting: Plugin<DecorationSet> = new Plugin<DecorationSet>({
  state: {
    init: () => DecorationSet.empty,
    apply(transaction, previous) {
      const result: unknown = transaction.getMeta(composerFormatting);
      if (result instanceof DecorationSet) return result;
      // oxlint-disable-next-line unicorn/no-array-callback-reference, unicorn/no-array-method-this-argument -- DecorationSet maps existing ranges through edits while parsing.
      return previous.map(transaction.mapping, transaction.doc);
    },
  },
  props: {
    decorations: (state) => composerFormatting.getState(state),
  },
  view(view) {
    const worker = new Worker(new URL("composer-markdown.worker.ts", import.meta.url), {
      type: "module",
    });
    let pending: Node | undefined;

    // Keep at most one parse in flight. A paste can take longer to parse
    // than the interval between keystrokes.
    function request() {
      const { doc } = view.state;
      if (pending || view.composing || doc.content.size === 0) return;
      pending = doc;
      // Each reference takes one position, irrespective of its displayed label.
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Messages go to a dedicated worker.
      worker.postMessage(doc.textBetween(0, doc.content.size, "", "\uFFFC"));
    }

    worker.addEventListener("message", ({ data }: MessageEvent<MarkdownRange[]>) => {
      const current = pending === view.state.doc;
      pending = undefined;
      if (!current || view.composing) {
        request();
        return;
      }
      const decorations = data.map(({ from, to, style }) =>
        Decoration.inline(from, to, { class: `composer-md-${style}` }),
      );
      const next = DecorationSet.create(view.state.doc, decorations);
      view.dispatch(view.state.tr.setMeta(composerFormatting, next));
    });

    request();
    view.dom.addEventListener("compositionend", request);
    return {
      update(current, previous) {
        if (current.state.doc !== previous.doc) request();
      },
      destroy() {
        view.dom.removeEventListener("compositionend", request);
        worker.terminate();
      },
    };
  },
});
