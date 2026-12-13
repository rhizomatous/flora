import {
  createHighlighterCore,
  type GrammarState,
  type HighlighterCore,
  type ThemeRegistration,
} from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

import { codePalette } from "./code-palette";

// Add the languages you need. Each one loads the first time it is used.
const languages = {
  nix: () => import("shiki/langs/nix.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  dockerfile: () => import("shiki/langs/dockerfile.mjs"),
  makefile: () => import("shiki/langs/makefile.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  bash: () => import("shiki/langs/shellscript.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  typescript: () => import("shiki/langs/typescript.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
};

const aliases: Record<string, keyof typeof languages> = {
  rs: "rust",
  mjs: "javascript",
  cjs: "javascript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  md: "markdown",
  py: "python",
  sh: "bash",
  shell: "bash",
  shellscript: "bash",
  ts: "typescript",
  yml: "yaml",
  zsh: "bash",
};

function rule(foreground: string, ...scope: string[]) {
  return { scope, settings: { foreground } };
}

function floraTheme(mode: "light" | "dark"): ThemeRegistration {
  const { foreground, background, ansi } = codePalette(mode);
  const colors = Object.fromEntries(
    Object.entries(ansi).map(([name, value]) => [
      `terminal.ansi${name.charAt(0).toUpperCase()}${name.slice(1)}`,
      value,
    ]),
  );
  return {
    name: `flora-${mode}`,
    type: mode,
    fg: foreground,
    bg: background,
    colors,
    tokenColors: [
      rule(ansi.brightBlack, "comment", "punctuation.definition.comment", "string.comment"),
      rule(ansi.magenta, "keyword", "storage", "punctuation.definition.template-expression"),
      rule(ansi.yellow, "string", "punctuation.definition.string", "markup.inline.raw"),
      rule(
        ansi.blue,
        "constant",
        "support",
        "entity.name.type",
        "entity.name.class",
        "variable.other.constant",
        "variable.language",
        "markup.heading",
        "meta.diff.header",
      ),
      rule(
        ansi.cyan,
        "variable.parameter",
        "variable.other.enummember",
        "variable.other.normal.shell",
        "constant.other.option",
        "entity.other.attribute-name",
        "meta.property-name",
        "string variable",
        "meta.diff.range",
      ),
      rule(
        ansi.green,
        "entity.name.function",
        "support.function",
        "meta.function-call.generic.python",
        "entity.name.tag",
        "markup.inserted",
        "punctuation.definition.inserted",
      ),
      rule(
        ansi.red,
        "invalid",
        "message.error",
        "markup.deleted",
        "punctuation.definition.deleted",
      ),
      rule(
        foreground,
        "keyword.operator.accessor",
        "string.unquoted.argument.shell",
        "meta.template.expression",
        "markup.fenced_code meta.embedded.block",
      ),
    ],
  };
}

let highlighterPromise: Promise<HighlighterCore> | undefined;

function getHighlighter() {
  highlighterPromise ??= createHighlighterCore({
    themes: [floraTheme("light"), floraTheme("dark")],
    langs: [],
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  });

  return highlighterPromise;
}

function isLanguage(name: string): name is keyof typeof languages {
  return Object.hasOwn(languages, name);
}

function getLanguage(language: string): keyof typeof languages | "ansi" | null {
  const name = language.toLowerCase();

  if (name === "ansi") {
    return name;
  }

  if (isLanguage(name)) {
    return name;
  }

  return Object.hasOwn(aliases, name) ? (aliases[name] ?? null) : null;
}

// Loads a language and returns a highlighter for it, or null for a language
// that is not listed.
export async function loadHighlighter(language: string) {
  const lang = getLanguage(language);

  if (!lang) {
    return null;
  }

  const shiki = await getHighlighter();

  if (lang !== "ansi" && !shiki.getLoadedLanguages().includes(lang)) {
    await shiki.loadLanguage(languages[lang]);
  }

  return {
    // Returns one React node per line, and the grammar state after the last
    // line. Pass that state back to continue where the code left off.
    highlight(code: string, state?: GrammarState) {
      const tokenize = (text: string) =>
        shiki.codeToTokens(text, {
          lang,
          themes: { light: "flora-light", dark: "flora-dark" },
          defaultColor: false,
          ...(state === undefined ? {} : { grammarState: state }),
        }).tokens;

      // ANSI has no grammar state, so each line is tokenized on its own and
      // gets the same colors whether it arrives in one piece or streams.
      const tokens =
        lang === "ansi" ? code.split("\n").flatMap((line) => tokenize(line)) : tokenize(code);

      return {
        lines: tokens.map((line) =>
          line.map((token, index) => (
            <span
              // oxlint-disable-next-line react/no-array-index-key -- ANSI tokens can share an offset; their positions within a line are unique.
              key={index}
              style={token.htmlStyle}
              className="text-(--shiki-light) dark:text-(--shiki-dark)"
            >
              {token.content}
            </span>
          )),
        ),
        state: shiki.getLastGrammarState(tokens),
      };
    },
  };
}

// Returns one React node per line, or null for a language that is not listed.
export async function highlightCode(code: string, language: string) {
  const highlighter = await loadHighlighter(language);

  return highlighter ? highlighter.highlight(code).lines : null;
}
