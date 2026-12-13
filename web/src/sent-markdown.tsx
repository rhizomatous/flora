import { createContext, useContext, useMemo, type ComponentProps } from "react";
import remarkBreaks from "remark-breaks";
import { defaultRemarkPlugins, type ExtraProps } from "streamdown";

import { Markdown } from "@flora/florets/ai";

import { SentReference } from "./context-reference";
import { mentionText, type ContextReference, type splitMessage } from "./context-schema";
import { remarkSentMessage } from "./remark-sent-message";
import { ReplyLink } from "./reply-markdown";

type Mentions = Record<number, ContextReference>;

const SentContext = createContext<{
  text: string;
  mentions: Mentions;
  references: ContextReference[];
}>({
  text: "",
  mentions: {},
  references: [],
});

function Mention({ node, ...props }: ComponentProps<"span"> & ExtraProps) {
  const { mentions, references } = useContext(SentContext);
  const offset = node?.position?.start.offset;
  const reference = offset === undefined ? undefined : mentions[offset];
  if (!reference) return <span {...props} />;
  return (
    <span aria-label="Sent context">
      <SentReference reference={reference} references={references} />
    </span>
  );
}

// Show pasted image syntax without requesting the remote image.
function SentImage({ node, alt }: ComponentProps<"img"> & ExtraProps) {
  const { text } = useContext(SentContext);
  const position = node?.position;
  return position ? text.slice(position.start.offset, position.end.offset) : alt;
}

const components = {
  a: ReplyLink,
  span: Mention,
  img: SentImage,
};

export function SentMarkdown({
  children,
  parts,
  references,
}: {
  children: string;
  parts: ReturnType<typeof splitMessage>["parts"];
  references: ContextReference[];
}) {
  const { context, lengths: mentionLengths } = useMemo(() => {
    const mentions: Mentions = {};
    const lengths: Record<number, number> = {};
    for (const part of parts) {
      if (typeof part === "string") continue;
      mentions[part.offset] = part.reference;
      lengths[part.offset] = mentionText(part.reference).length;
    }
    return { context: { text: children, mentions, references }, lengths };
  }, [children, parts, references]);
  // Streamdown memoizes by source text. A placement change needs a fresh parse
  // even if the visible text is identical.
  return (
    <SentContext.Provider value={context}>
      <Markdown
        key={JSON.stringify(mentionLengths)}
        mode="static"
        components={components}
        remarkPlugins={[
          ...Object.values(defaultRemarkPlugins),
          remarkBreaks,
          [remarkSentMessage, mentionLengths],
        ]}
        className="space-y-2.5 [&_code:not(pre_code)]:bg-surface-canvas"
      >
        {children}
      </Markdown>
    </SentContext.Provider>
  );
}
