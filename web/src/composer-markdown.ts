import { parse, postprocess, preprocess } from "micromark";
import { gfm } from "micromark-extension-gfm";

const extensions = [gfm(), { disable: { null: ["htmlFlow", "htmlText"] } }];

const styles: Record<string, string> = {
  atxHeadingSequence: "marker",
  atxHeadingText: "heading",
  setextHeadingLine: "marker",
  setextHeadingText: "heading",
  strongSequence: "marker",
  strongText: "strong",
  emphasisSequence: "marker",
  emphasisText: "emphasis",
  strikethroughSequence: "marker",
  strikethroughText: "strike",
  codeTextSequence: "marker",
  codeTextData: "code",
  codeFencedFence: "marker",
  codeFenced: "code-block",
  codeIndented: "code-block",
  labelMarker: "marker",
  labelText: "link",
  resource: "marker",
  reference: "marker",
  autolinkMarker: "marker",
  autolinkProtocol: "link",
  autolinkEmail: "link",
  literalAutolink: "link",
  listItemPrefix: "marker",
  taskListCheck: "marker",
  blockQuotePrefix: "marker",
  thematicBreak: "marker",
  tableCellDivider: "marker",
  tableDelimiterFiller: "marker",
};

export type MarkdownRange = { from: number; to: number; style: string };

// Use the parser's source ranges, including the delimiters that disappear when
// rendering Markdown. A leading byte order mark is skipped by micromark.
export function markdownRanges(text: string) {
  const offset = text.startsWith("\uFEFF") ? 1 : 0;
  const chunks = preprocess()(text, undefined, true);
  const events = postprocess(parse({ extensions }).document().write(chunks));
  const ranges: MarkdownRange[] = [];
  let imageDepth = 0;
  for (const [event, token] of events) {
    // Sent messages show image syntax literally.
    if (token.type === "image") imageDepth += event === "enter" ? 1 : -1;
    if (imageDepth > 0 || event !== "enter") continue;
    const style = styles[token.type];
    if (style === undefined) continue;
    ranges.push({ from: token.start.offset + offset, to: token.end.offset + offset, style });
  }
  return ranges;
}
