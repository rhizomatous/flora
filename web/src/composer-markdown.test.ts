import { expect, test } from "vitest";

import { markdownRanges } from "./composer-markdown";

function styled(text: string, style: string) {
  return markdownRanges(text)
    .filter((range) => range.style === style)
    .map(({ from, to }) => text.slice(from, to));
}

test("decorates the original source, including nested and multi-character delimiters", () => {
  const text = "\uFEFF## 🌿 Review\n- **keep *this*** and ~~that~~";
  expect(styled(text, "heading")).toEqual(["🌿 Review"]);
  expect(styled(text, "strong")).toEqual(["keep *this*"]);
  expect(styled(text, "emphasis")).toEqual(["this"]);
  expect(styled(text, "strike")).toEqual(["that"]);
  expect(styled(text, "marker")).toEqual(["##", "- ", "**", "*", "*", "**", "~~", "~~"]);
});

test("link labels and bare URLs use the same style while destinations stay visible", () => {
  const text = "[guide](https://example.org/a_(b)) and https://example.org. ![x](photo.png)";
  expect(styled(text, "link")).toEqual(["guide", "https://example.org"]);
  expect(styled(text, "marker")).toEqual(["[", "]", "(https://example.org/a_(b))"]);
});

test("inline and fenced code keep Markdown literal, including an open fence", () => {
  const text = ["``**a** ` b``", "```ts", "const u = 'https://example.org'", "**text**"].join("\n");
  expect(styled(text, "code")).toEqual(["**a** ` b"]);
  expect(styled(text, "code-block")).toEqual([text.slice(text.indexOf("```"))]);
  expect(styled(text, "strong")).toEqual([]);
  expect(styled(text, "link")).toEqual([]);
});

test("escaped and unfinished markup stays plain", () => {
  expect(markdownRanges(String.raw`\*plain\* and **unfinished`)).toEqual([]);
});
