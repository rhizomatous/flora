import { isValidElement, type ReactNode } from "react";
import { expect, it } from "vitest";

import { codePalette } from "./code-palette";
import { highlightCode, loadHighlighter } from "./highlighter";

type Color = keyof ReturnType<typeof codePalette>["ansi"];

function expectColor(line: ReactNode[] | undefined, text: string, color: Color) {
  for (const token of line ?? []) {
    if (!isValidElement<{ children: string; style: Record<string, string> }>(token)) continue;
    if (token.props.children !== text) continue;
    for (const mode of ["light", "dark"] as const) {
      const actual = token.props.style[`--shiki-${mode}`];
      expect(actual?.toLowerCase(), `${text} in ${mode} mode`).toBe(codePalette(mode).ansi[color]);
    }
    return;
  }
  throw new Error(`Missing highlighted token: ${text}`);
}

it("uses the Flora palette for source code in both modes", async () => {
  const lines = await highlightCode('function greet(name: string) { return "Hello"; }', "ts");
  const line = lines?.[0];
  expectColor(line, "function", "magenta");
  expectColor(line, "greet", "green");
  expectColor(line, "name", "cyan");
  expectColor(line, "string", "blue");
  expectColor(line, '"Hello"', "yellow");
});

it("matches shell command and flag colors in fenced Bash examples", async () => {
  const lines = await highlightCode("git status --short", "bash");
  expectColor(lines?.[0], "git", "green");
  expectColor(lines?.[0], "--short", "cyan");
});

it("uses the terminal palette for ordinary and bright ANSI colors", async () => {
  const lines = await highlightCode("\u001B[31mremoved\u001B[0m\n\u001B[92madded\u001B[0m", "ansi");
  expectColor(lines?.[0], "removed", "red");
  expectColor(lines?.[1], "added", "brightGreen");
});

it("keeps a comment highlighted across streamed chunks", async () => {
  const highlighter = await loadHighlighter("ts");
  const start = highlighter?.highlight("/* Begin");
  const end = highlighter?.highlight("end */", start?.state);
  expectColor(end?.lines[0], "end */", "brightBlack");
});
