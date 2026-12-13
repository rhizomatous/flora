/// <reference types="remark-parse" />
import type { Processor } from "unified";

/* oxlint-disable typescript/consistent-type-definitions -- Markdown extends its token and node types by interface merging. */
declare module "micromark-util-types" {
  interface TokenTypeMap {
    sentReference: "sentReference";
  }
}

declare module "mdast" {
  interface RootContentMap {
    sentReference: Node & { type: "sentReference" };
  }
}

/* oxlint-enable typescript/consistent-type-definitions */

const atSign = 64;

// Consume the entire selected path before Markdown can interpret underscores,
// brackets or other punctuation in it. Code spans and fences bypass text parsing.
export function remarkSentMessage(this: Processor, lengths: Record<number, number>) {
  // oxlint-disable-next-line oxc/no-this-in-exported-function -- Unified binds each plugin to its processor.
  const data = this.data();
  (data.micromarkExtensions ??= []).push({
    disable: { null: ["htmlFlow", "htmlText"] },
    text: {
      [atSign]: {
        tokenize(effects, ok, nok) {
          const length = lengths[this.now().offset];
          if (length === undefined) return nok;
          let remaining = length;
          effects.enter("sentReference");
          return function consume(code) {
            if (code === null || code < 0) return nok(code);
            effects.consume(code);
            remaining -= 1;
            if (remaining > 0) return consume;
            effects.exit("sentReference");
            return ok;
          };
        },
      },
    },
  });
  (data.fromMarkdownExtensions ??= []).push({
    enter: {
      sentReference(token) {
        // A link label cannot contain another interactive control.
        if (this.stack.some((node) => node.type === "link" || node.type === "linkReference")) {
          this.enter({ type: "text", value: this.sliceSerialize(token) }, token);
        } else {
          this.enter({ type: "sentReference", data: { hName: "span" } }, token);
        }
      },
    },
    exit: {
      sentReference(token) {
        this.exit(token);
      },
    },
  });
}
